// Lot 6 : équipes (SOFAP et prestataires) — fiche, présence sur les chantiers, matériel, suivi par chantier et paiements
import { Router } from 'express';
import { q, tx } from '../db.js';
import { wrap, bad, notFound, forbidden, str, isUuid } from '../util.js';
import { need, can, chantierAccessible, voitChantier } from '../perms.js';
import { journaliser } from '../audit.js';

export const equipesRouter = Router();

// Un compte d'équipe ne voit que la sienne ; le personnel SOFAP, avec « équipes : voir »
const voitEquipe = (ctx, id) => (ctx.equipeRestreinte ? ctx.equipeRestreinte === id : can(ctx, 'equipes', 'voir'));
const voitPaiements = (ctx) => !ctx.equipeRestreinte && (can(ctx, 'factures', 'montants') || can(ctx, 'echeances', 'montants'));
const COULEUR = /^#[0-9A-Fa-f]{6}$/;

async function lireEquipe(id) {
  if (!isUuid(id)) throw notFound('Équipe introuvable.');
  const e = (await q('SELECT e.*, f.nom AS fournisseur_nom FROM equipes e LEFT JOIN fournisseurs f ON f.id = e.fournisseur_id WHERE e.id = $1', [id])).rows[0];
  if (!e) throw notFound('Équipe introuvable.');
  return e;
}

// Paiements d'une équipe prestataire (via sa fiche fournisseur) : factures validées, réglé, reste à payer
async function paiements(fournisseurId, chantierId = null) {
  if (!fournisseurId) return null;
  const f = (await q(`SELECT COALESCE(sum(montant_ttc), 0)::float AS facture_ttc, count(*)::int AS nb FROM factures
    WHERE fournisseur_id = $1 AND statut = 'validee' AND ($2::uuid IS NULL OR chantier_id = $2)`, [fournisseurId, chantierId])).rows[0];
  const e = (await q(`SELECT COALESCE(sum(montant) FILTER (WHERE statut = 'reglee'), 0)::float AS regle,
      COALESCE(sum(montant) FILTER (WHERE statut = 'a_venir'), 0)::float AS a_payer,
      COALESCE(sum(montant) FILTER (WHERE statut = 'a_venir' AND date_echeance < current_date), 0)::float AS en_retard
    FROM echeances WHERE fournisseur_id = $1 AND ($2::uuid IS NULL OR chantier_id = $2)`, [fournisseurId, chantierId])).rows[0];
  const factures = (await q(`SELECT f.id, f.numero, f.date_facture, f.montant_ttc, f.statut, c.nom AS chantier_nom FROM factures f JOIN chantiers c ON c.id = f.chantier_id
    WHERE f.fournisseur_id = $1 AND ($2::uuid IS NULL OR f.chantier_id = $2) AND f.statut <> 'rejetee' ORDER BY COALESCE(f.date_facture, f.cree_le::date) DESC LIMIT 20`, [fournisseurId, chantierId])).rows;
  const echeances = (await q(`SELECT e.id, e.libelle, e.montant, e.date_echeance, e.statut, e.mode, c.nom AS chantier_nom FROM echeances e JOIN chantiers c ON c.id = e.chantier_id
    WHERE e.fournisseur_id = $1 AND ($2::uuid IS NULL OR e.chantier_id = $2) AND e.statut = 'a_venir' ORDER BY e.date_echeance LIMIT 20`, [fournisseurId, chantierId])).rows;
  return { ...f, ...e, factures, echeances };
}

// ---------------------------------------------------------------- Liste et fiche
equipesRouter.get('/equipes', wrap(async (req, res) => {
  if (!req.ctx.equipeRestreinte && !can(req.ctx, 'equipes', 'voir')) throw forbidden();
  const rows = (await q(`SELECT e.*, f.nom AS fournisseur_nom,
      (SELECT count(*) FROM chantier_equipes ce JOIN chantiers c ON c.id = ce.chantier_id WHERE ce.equipe_id = e.id AND c.statut <> 'termine')::int AS nb_chantiers,
      (SELECT count(*) FROM ouvriers o WHERE o.equipe_id = e.id AND o.actif)::int AS nb_ouvriers,
      (SELECT count(*) FROM utilisateurs u WHERE u.equipe_id = e.id AND u.actif)::int AS nb_comptes,
      (SELECT count(*) FROM taches t WHERE t.equipe_id = e.id AND t.statut IN ('a_faire', 'en_cours'))::int AS taches_ouvertes,
      (SELECT count(*) FROM taches t WHERE t.equipe_id = e.id AND t.statut IN ('a_faire', 'en_cours') AND t.echeance < current_date)::int AS taches_retard
    FROM equipes e LEFT JOIN fournisseurs f ON f.id = e.fournisseur_id WHERE ($1::uuid IS NULL OR e.id = $1) ORDER BY e.interne DESC, e.actif DESC, e.nom`, [req.ctx.equipeRestreinte])).rows;
  res.json(rows);
}));

equipesRouter.get('/equipes/:id', wrap(async (req, res) => {
  const e = await lireEquipe(req.params.id);
  if (!voitEquipe(req.ctx, e.id)) throw notFound('Équipe introuvable.');
  const chantiers = (await q(`SELECT c.id, c.code, c.nom, c.statut, c.ville, ce.depuis,
      (SELECT count(*) FROM ouvriers o WHERE o.equipe_id = $1 AND o.chantier_id = c.id AND o.actif)::int AS ouvriers,
      (SELECT count(*) FROM taches t WHERE t.equipe_id = $1 AND t.chantier_id = c.id AND t.statut IN ('a_faire', 'en_cours'))::int AS taches_ouvertes
    FROM chantier_equipes ce JOIN chantiers c ON c.id = ce.chantier_id WHERE ce.equipe_id = $1 ORDER BY (c.statut = 'termine'), c.nom`, [e.id])).rows
    .filter((c) => voitChantier(req.ctx, c.id));
  const materiels = (await q(`SELECT m.*, c.nom AS chantier_nom FROM materiels m LEFT JOIN chantiers c ON c.id = m.chantier_id WHERE m.equipe_id = $1 ORDER BY m.actif DESC, m.designation`, [e.id])).rows;
  const comptes = can(req.ctx, 'utilisateurs', 'voir') ? (await q(`SELECT u.id, u.nom, u.email, u.telephone, u.actif, r.libelle AS role FROM utilisateurs u JOIN roles r ON r.id = u.role_id
    WHERE u.equipe_id = $1 ORDER BY u.actif DESC, u.nom`, [e.id])).rows : undefined;
  res.json({ ...e, chantiers, materiels, comptes, paiements: voitPaiements(req.ctx) ? await paiements(e.fournisseur_id) : undefined,
    peut_modifier: can(req.ctx, 'equipes', 'modifier'), peut_materiel: peutMateriel(req.ctx, e.id) });
}));

function lireFiche(b, avant = {}) {
  const v = (k, max) => (Object.prototype.hasOwnProperty.call(b, k) ? str(b[k], max) : avant[k] ?? null);
  const e = { nom: v('nom', 120), responsable: v('responsable', 120), telephone: v('telephone', 40), ice: v('ice', 20),
    couleur: v('couleur', 7) || avant.couleur || '#64748B', actif: b.actif === undefined ? (avant.actif ?? true) : !!b.actif };
  if (!e.nom) throw bad('Indiquez le nom de l\'équipe.');
  if (!COULEUR.test(e.couleur)) throw bad('Couleur invalide.');
  return e;
}

equipesRouter.post('/equipes', need('equipes', 'ajouter'), wrap(async (req, res) => {
  const e = lireFiche(req.body || {});
  if ((await q('SELECT 1 FROM equipes WHERE lower(nom) = lower($1)', [e.nom])).rowCount) throw bad('Une équipe porte déjà ce nom.');
  const id = await tx(async (cl) => {
    // Chaque prestataire a sa fiche fournisseur : ses situations et factures, échéances et règlements passent par elle
    let f = (await cl.query('SELECT id FROM fournisseurs WHERE lower(nom) = lower($1) OR ($2::text IS NOT NULL AND ice = $2) LIMIT 1', [e.nom, e.ice])).rows[0];
    if (!f) f = (await cl.query('INSERT INTO fournisseurs (nom, ice, telephone) VALUES ($1,$2,$3) RETURNING id', [e.nom, e.ice, e.telephone])).rows[0];
    return (await cl.query('INSERT INTO equipes (nom, responsable, telephone, ice, couleur, fournisseur_id) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id',
      [e.nom, e.responsable, e.telephone, e.ice, e.couleur, f.id])).rows[0].id;
  });
  await journaliser(req.ctx, { action: 'creation', entite: 'equipe', entiteId: id, libelle: `Équipe ${e.nom} créée` });
  res.status(201).json({ id });
}));

equipesRouter.put('/equipes/:id', need('equipes', 'modifier'), wrap(async (req, res) => {
  const avant = await lireEquipe(req.params.id);
  const e = lireFiche(req.body || {}, avant);
  if (avant.interne && !e.actif) throw bad('L\'équipe SOFAP ne peut pas être désactivée.');
  if ((await q('SELECT 1 FROM equipes WHERE lower(nom) = lower($1) AND id <> $2', [e.nom, avant.id])).rowCount) throw bad('Une équipe porte déjà ce nom.');
  await q('UPDATE equipes SET nom=$2, responsable=$3, telephone=$4, ice=$5, couleur=$6, actif=$7 WHERE id=$1', [avant.id, e.nom, e.responsable, e.telephone, e.ice, e.couleur, e.actif]);
  await journaliser(req.ctx, { action: 'modification', entite: 'equipe', entiteId: avant.id, libelle: `Équipe ${e.nom} modifiée` });
  res.json({ ok: true });
}));

// ---------------------------------------------------------------- Équipes d'un chantier
equipesRouter.put('/chantiers/:id/equipes', need('chantiers', 'modifier'), wrap(async (req, res) => {
  const c = await chantierAccessible(req.ctx, req.params.id);
  const ids = req.body?.equipes;
  if (!Array.isArray(ids) || ids.some((x) => !isUuid(x))) throw bad('Liste d\'équipes invalide.');
  await tx(async (cl) => {
    await cl.query('DELETE FROM chantier_equipes WHERE chantier_id = $1 AND equipe_id <> ALL($2) AND equipe_id NOT IN (SELECT id FROM equipes WHERE interne)', [c.id, ids]);
    await cl.query(`INSERT INTO chantier_equipes (chantier_id, equipe_id) SELECT $1, id FROM equipes WHERE (id = ANY($2) AND actif) OR interne ON CONFLICT DO NOTHING`, [c.id, ids]);
  });
  const noms = (await q('SELECT string_agg(e.nom, \', \' ORDER BY e.interne DESC, e.nom) AS n FROM chantier_equipes ce JOIN equipes e ON e.id = ce.equipe_id WHERE ce.chantier_id = $1', [c.id])).rows[0].n;
  await journaliser(req.ctx, { action: 'modification', entite: 'chantier', entiteId: c.id, libelle: `Équipes du chantier ${c.nom} : ${noms}` });
  res.json({ ok: true });
}));

// Suivi d'une équipe sur un chantier : effectif, pointage récent, tâches, gasoil, matériel, paiements
equipesRouter.get('/chantiers/:id/equipes/:eid/suivi', wrap(async (req, res) => {
  const c = await chantierAccessible(req.ctx, req.params.id);
  const e = await lireEquipe(req.params.eid);
  if (!voitEquipe(req.ctx, e.id) || !(await q('SELECT 1 FROM chantier_equipes WHERE chantier_id = $1 AND equipe_id = $2', [c.id, e.id])).rowCount) throw notFound('Équipe introuvable sur ce chantier.');
  const ouvriers = (await q('SELECT count(*)::int AS n FROM ouvriers WHERE chantier_id = $1 AND equipe_id = $2 AND actif', [c.id, e.id])).rows[0].n;
  const jours = (await q(`SELECT p.jour, count(*) FILTER (WHERE l.etat = 'present')::int + 0.5 * count(*) FILTER (WHERE l.etat = 'demi') AS presents
    FROM pointages p JOIN pointage_lignes l ON l.pointage_id = p.id WHERE p.chantier_id = $1 AND p.equipe_id = $2 AND p.jour > current_date - 14
    GROUP BY p.jour ORDER BY p.jour DESC`, [c.id, e.id])).rows.map((r) => ({ jour: r.jour, presents: Number(r.presents) }));
  const taches = (await q(`SELECT t.id, t.numero, t.titre, t.echeance, t.statut, t.avancement::float, t.maj_le, t.echeance < current_date AS en_retard,
      (SELECT r.numero FROM reunions r WHERE r.id = t.reunion_id) AS pv_numero
    FROM taches t WHERE t.chantier_id = $1 AND t.equipe_id = $2 AND t.statut IN ('a_faire', 'en_cours') ORDER BY t.echeance NULLS LAST, t.numero`, [c.id, e.id])).rows;
  const terminees = (await q(`SELECT count(*)::int AS n FROM taches WHERE chantier_id = $1 AND equipe_id = $2 AND statut = 'terminee'`, [c.id, e.id])).rows[0].n;
  let gasoil = null;
  if (can(req.ctx, 'gasoil', 'voir')) {
    gasoil = (await q(`SELECT COALESCE(sum(litres), 0)::float AS litres, COALESCE(sum(montant), 0)::float AS montant, count(*)::int AS bons FROM bons_gasoil
      WHERE chantier_id = $1 AND equipe_id = $2 AND annule_le IS NULL AND date_trunc('month', jour) = date_trunc('month', current_date)`, [c.id, e.id])).rows[0];
    if (!can(req.ctx, 'gasoil', 'montants')) delete gasoil.montant;
  }
  const materiels = (await q('SELECT id, designation, reference FROM materiels WHERE equipe_id = $1 AND chantier_id = $2 AND actif ORDER BY designation', [e.id, c.id])).rows;
  res.json({
    equipe: { id: e.id, nom: e.nom, couleur: e.couleur, interne: e.interne, responsable: e.responsable, telephone: e.telephone },
    ouvriers, presents_aujourdhui: jours.find((j) => String(j.jour).slice(0, 10) === new Date().toISOString().slice(0, 10))?.presents ?? null,
    jours, taches, taches_terminees: terminees, gasoil, materiels,
    paiements: voitPaiements(req.ctx) && !e.interne ? await paiements(e.fournisseur_id, c.id) : undefined,
  });
}));

// ---------------------------------------------------------------- Matériel
const peutMateriel = (ctx, equipeId) => can(ctx, 'equipes', 'modifier') || (ctx.equipeRestreinte === equipeId && can(ctx, 'gasoil', 'ajouter'));
function lireMateriel(b, avant = {}) {
  const designation = Object.prototype.hasOwnProperty.call(b, 'designation') ? str(b.designation, 120) : avant.designation;
  if (!designation) throw bad('Indiquez le matériel ou l\'engin.');
  const chantier = Object.prototype.hasOwnProperty.call(b, 'chantier_id') ? (b.chantier_id || null) : (avant.chantier_id ?? null);
  if (chantier && !isUuid(chantier)) throw bad('Chantier invalide.');
  return { designation, reference: Object.prototype.hasOwnProperty.call(b, 'reference') ? str(b.reference, 60) : avant.reference ?? null, chantier_id: chantier,
    actif: b.actif === undefined ? (avant.actif ?? true) : !!b.actif };
}
equipesRouter.post('/equipes/:id/materiels', wrap(async (req, res) => {
  const e = await lireEquipe(req.params.id);
  if (!voitEquipe(req.ctx, e.id) || !peutMateriel(req.ctx, e.id)) throw forbidden();
  const m = lireMateriel(req.body || {});
  if (m.chantier_id && !voitChantier(req.ctx, m.chantier_id)) throw notFound('Chantier introuvable.');
  const r = (await q('INSERT INTO materiels (equipe_id, chantier_id, designation, reference) VALUES ($1,$2,$3,$4) RETURNING *', [e.id, m.chantier_id, m.designation, m.reference])).rows[0];
  res.status(201).json(r);
}));
equipesRouter.put('/materiels/:id', wrap(async (req, res) => {
  if (!isUuid(req.params.id)) throw notFound();
  const avant = (await q('SELECT * FROM materiels WHERE id = $1', [req.params.id])).rows[0];
  if (!avant || !voitEquipe(req.ctx, avant.equipe_id)) throw notFound();
  if (!peutMateriel(req.ctx, avant.equipe_id)) throw forbidden();
  const m = lireMateriel(req.body || {}, avant);
  if (m.chantier_id && !voitChantier(req.ctx, m.chantier_id)) throw notFound('Chantier introuvable.');
  await q('UPDATE materiels SET designation=$2, reference=$3, chantier_id=$4, actif=$5 WHERE id=$1', [avant.id, m.designation, m.reference, m.chantier_id, m.actif]);
  res.json({ ok: true });
}));

