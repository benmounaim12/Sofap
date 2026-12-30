// Lot 6 : équipes (SOFAP et prestataires) — fiche, présence sur les chantiers, matériel, suivi par chantier et paiements
import { Router } from 'express';
import { q, tx } from '../db.js';
import { wrap, bad, notFound, forbidden, str, isUuid, isDate, money } from '../util.js';
import { publier } from '../fil.js';
import { need, can, chantierAccessible, voitChantier } from '../perms.js';
import { journaliser, dhs } from '../audit.js';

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
    WHERE e.fournisseur_id = $1 AND ($2::uuid IS NULL OR e.chantier_id = $2) AND e.statut = 'a_venir' AND e.objet_type IS DISTINCT FROM 'acompte' ORDER BY e.date_echeance LIMIT 20`, [fournisseurId, chantierId])).rows;
  return { ...f, ...e, factures, echeances };
}

// Achats faits par SOFAP pour une équipe sous-traitante : factures (TTC), sorties du dépôt (au coût moyen), bons de gasoil (TTC).
// Ceux qui ne sont pas encore retenus s'imputent sur une prochaine échéance du sous-traitant.
async function achatsEquipe(equipeId, chantierId = null) {
  return (await q(`
    SELECT 'facture' AS type, f.id, COALESCE(f.date_facture, f.cree_le::date) AS jour, c.nom AS chantier_nom,
      'Facture ' || COALESCE(f.numero, '') || ' · ' || COALESCE(fo.nom, f.fournisseur_nom, 'fournisseur') AS libelle, f.montant_ttc::float AS montant, f.retenue_id
      FROM factures f JOIN chantiers c ON c.id = f.chantier_id LEFT JOIN fournisseurs fo ON fo.id = f.fournisseur_id
      WHERE f.equipe_id = $1 AND f.statut = 'validee' AND ($2::uuid IS NULL OR f.chantier_id = $2)
    UNION ALL
    SELECT 'depot', m.demande_id, max(m.jour), max(c.nom), 'Dépôt : ' || string_agg(a.designation || ' × ' || trim(to_char(-m.quantite, 'FM999990.###')) || ' ' || a.unite, ', '),
      round(sum(-m.quantite * m.cout_unitaire), 2)::float, (array_agg(m.retenue_id))[1]
      FROM mouvements_depot m JOIN articles a ON a.id = m.article_id JOIN chantiers c ON c.id = m.chantier_id
      WHERE m.equipe_id = $1 AND m.type = 'sortie' AND ($2::uuid IS NULL OR m.chantier_id = $2) GROUP BY m.demande_id
    UNION ALL
    SELECT 'gasoil', b.id, b.jour, c.nom, 'Gasoil · ' || b.engin || ' (' || trim(to_char(b.litres, 'FM99990.#')) || ' L)', b.montant::float, b.retenue_id
      FROM bons_gasoil b JOIN chantiers c ON c.id = b.chantier_id
      WHERE b.equipe_id = $1 AND b.annule_le IS NULL AND b.montant > 0 AND ($2::uuid IS NULL OR b.chantier_id = $2)
    UNION ALL
    SELECT 'acompte', a.id, ec.reglee_le, c.nom, 'Acompte versé' || COALESCE(' · ' || a.motif, ''), ec.montant::float, a.retenue_id
      FROM acomptes_equipe a JOIN echeances ec ON ec.id = a.echeance_id AND ec.statut = 'reglee' JOIN chantiers c ON c.id = a.chantier_id
      WHERE a.equipe_id = $1 AND a.statut = 'accorde' AND ($2::uuid IS NULL OR a.chantier_id = $2)
    ORDER BY 3 DESC LIMIT 200`, [equipeId, chantierId])).rows;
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
  let achats, retenues;
  if (voitPaiements(req.ctx) && !e.interne) {
    achats = await achatsEquipe(e.id);
    retenues = (await q(`SELECT r.*, ec.libelle AS echeance_libelle, ec.date_echeance, ec.statut AS echeance_statut, u.nom AS auteur_nom FROM retenues_equipe r
      LEFT JOIN echeances ec ON ec.id = r.echeance_id LEFT JOIN utilisateurs u ON u.id = r.auteur_id WHERE r.equipe_id = $1 AND r.annulee_le IS NULL ORDER BY r.cree_le DESC`, [e.id])).rows;
  }
  const acomptes = (req.ctx.equipeRestreinte === e.id || voitPaiements(req.ctx)) && !e.interne ? await acomptesEquipe(e.id) : undefined;
  res.json({ ...e, chantiers, materiels, comptes, achats, retenues, acomptes,
    peut_demander_acompte: !e.interne && e.actif && peutDemanderAcompte(req.ctx, e.id), peut_decider_acompte: !e.interne && peutDeciderAcompte(req.ctx), a_retenir: achats ? Math.round(achats.filter((a) => !a.retenue_id).reduce((t, a) => t + a.montant, 0) * 100) / 100 : undefined,
    paiements: voitPaiements(req.ctx) ? await paiements(e.fournisseur_id) : undefined,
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
equipesRouter.get('/chantiers/:id/equipes', wrap(async (req, res) => {
  const c = await chantierAccessible(req.ctx, req.params.id);
  res.json((await q(`SELECT e.id, e.nom, e.interne, e.couleur FROM chantier_equipes ce JOIN equipes e ON e.id = ce.equipe_id
    WHERE ce.chantier_id = $1 AND e.actif AND ($2::uuid IS NULL OR e.id = $2) ORDER BY e.interne DESC, e.nom`, [c.id, req.ctx.equipeRestreinte])).rows);
}));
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
    achats: voitPaiements(req.ctx) && !e.interne ? await achatsEquipe(e.id, c.id) : undefined,
  });
}));

// ---------------------------------------------------------------- Retenues sur le sous-traitant
// Le total des achats pas encore retenus est déduit d'une échéance à venir du sous-traitant (situation à payer).
equipesRouter.post('/equipes/:id/retenues', need('echeances', 'ajouter'), wrap(async (req, res) => {
  const e = await lireEquipe(req.params.id);
  if (e.interne || !voitPaiements(req.ctx) || !can(req.ctx, 'echeances', 'montants')) throw forbidden();
  const echId = req.body?.echeance_id;
  if (!isUuid(echId)) throw bad('Choisissez l\'échéance sur laquelle retenir les achats.');
  const r = await tx(async (cl) => {
    const ech = (await cl.query('SELECT * FROM echeances WHERE id = $1 FOR UPDATE', [echId])).rows[0];
    if (!ech || ech.fournisseur_id !== e.fournisseur_id || ech.statut !== 'a_venir' || ech.sens !== 'payer' || ech.objet_type === 'acompte') throw bad('Choisissez une échéance à venir de ce sous-traitant.');
    const achats = (await achatsEquipe(e.id)).filter((a) => !a.retenue_id);
    const total = Math.round(achats.reduce((t, a) => t + a.montant, 0) * 100) / 100;
    if (!(total > 0)) throw bad('Aucun achat à retenir.');
    if (total > Number(ech.montant) + 0.005) throw bad(`Les achats à retenir (${dhs(total)}) dépassent cette échéance (${dhs(ech.montant)}) : choisissez une échéance plus importante.`);
    const ret = (await cl.query('INSERT INTO retenues_equipe (equipe_id, echeance_id, montant, auteur_id) VALUES ($1,$2,$3,$4) RETURNING *', [e.id, ech.id, total, req.ctx.id])).rows[0];
    const ids = (t) => achats.filter((a) => a.type === t).map((a) => a.id);
    if (ids('facture').length) await cl.query('UPDATE factures SET retenue_id = $2 WHERE id = ANY($1)', [ids('facture'), ret.id]);
    if (ids('depot').length) await cl.query('UPDATE mouvements_depot SET retenue_id = $2 WHERE demande_id = ANY($1) AND equipe_id = $3 AND retenue_id IS NULL', [ids('depot'), ret.id, e.id]);
    if (ids('gasoil').length) await cl.query('UPDATE bons_gasoil SET retenue_id = $2 WHERE id = ANY($1)', [ids('gasoil'), ret.id]);
    if (ids('acompte').length) await cl.query('UPDATE acomptes_equipe SET retenue_id = $2 WHERE id = ANY($1)', [ids('acompte'), ret.id]);
    await cl.query('UPDATE echeances SET montant = montant - $2 WHERE id = $1', [ech.id, total]);
    return { ...ret, echeance: ech, nb: achats.length };
  });
  await journaliser(req.ctx, { action: 'modification', entite: 'equipe', entiteId: e.id,
    libelle: `Retenue de ${dhs(r.montant)} (${r.nb} achat(s)) sur l'échéance « ${r.echeance.libelle} » de ${e.nom} : ${dhs(r.echeance.montant)} → ${dhs(Number(r.echeance.montant) - r.montant)}` });
  res.status(201).json({ id: r.id, montant: r.montant });
}));
equipesRouter.delete('/retenues/:id', need('echeances', 'ajouter'), wrap(async (req, res) => {
  if (!isUuid(req.params.id)) throw notFound();
  const ret = (await q('SELECT * FROM retenues_equipe WHERE id = $1 AND annulee_le IS NULL', [req.params.id])).rows[0];
  if (!ret || !voitPaiements(req.ctx)) throw notFound();
  await tx(async (cl) => {
    const ech = ret.echeance_id ? (await cl.query('SELECT * FROM echeances WHERE id = $1 FOR UPDATE', [ret.echeance_id])).rows[0] : null;
    if (ech && ech.statut === 'reglee') throw bad('L\'échéance est déjà réglée : la retenue ne peut plus être annulée.');
    if (ech && ech.statut === 'a_venir') await cl.query('UPDATE echeances SET montant = montant + $2 WHERE id = $1', [ech.id, ret.montant]);
    for (const t of ['factures', 'mouvements_depot', 'bons_gasoil', 'acomptes_equipe']) await cl.query(`UPDATE ${t} SET retenue_id = NULL WHERE retenue_id = $1`, [ret.id]);
    await cl.query('UPDATE retenues_equipe SET annulee_le = now() WHERE id = $1', [ret.id]);
  });
  await journaliser(req.ctx, { action: 'modification', entite: 'equipe', entiteId: ret.equipe_id, libelle: `Retenue de ${dhs(ret.montant)} annulée` });
  res.json({ ok: true });
}));

// ---------------------------------------------------------------- Acomptes
// L'équipe (ou le personnel SOFAP pour elle) demande un acompte ; la personne habilitée l'accorde → échéance de versement
// dans l'échéancier. Une fois versé (échéance « réglée »), l'acompte s'ajoute aux achats à retenir sur une prochaine situation.
const peutDemanderAcompte = (ctx, equipeId) => ctx.equipeRestreinte === equipeId || (!ctx.equipeRestreinte && (can(ctx, 'equipes', 'modifier') || can(ctx, 'echeances', 'ajouter')));
const peutDeciderAcompte = (ctx) => !ctx.equipeRestreinte && can(ctx, 'echeances', 'ajouter') && can(ctx, 'echeances', 'montants');
async function acomptesEquipe(equipeId) {
  return (await q(`SELECT a.id, a.montant::float, a.motif, a.statut, a.demande_le, a.decide_le, a.motif_refus, a.retenue_id, a.chantier_id, c.nom AS chantier_nom,
      d.nom AS demande_par_nom, x.nom AS decide_par_nom, ec.statut AS echeance_statut, ec.date_echeance, ec.reglee_le, ec.montant::float AS montant_verse,
      CASE WHEN a.statut = 'accorde' AND ec.statut = 'reglee' THEN 'verse' WHEN a.statut = 'accorde' THEN 'a_verser' ELSE a.statut END AS etat
    FROM acomptes_equipe a JOIN chantiers c ON c.id = a.chantier_id LEFT JOIN utilisateurs d ON d.id = a.demande_par LEFT JOIN utilisateurs x ON x.id = a.decide_par
      LEFT JOIN echeances ec ON ec.id = a.echeance_id
    WHERE a.equipe_id = $1 ORDER BY (a.statut = 'demande') DESC, a.demande_le DESC LIMIT 100`, [equipeId])).rows;
}
async function lireAcompte(id) {
  if (!isUuid(id)) throw notFound();
  const a = (await q('SELECT a.*, e.nom AS equipe_nom, e.fournisseur_id, f.nom AS fournisseur_nom FROM acomptes_equipe a JOIN equipes e ON e.id = a.equipe_id LEFT JOIN fournisseurs f ON f.id = e.fournisseur_id WHERE a.id = $1', [id])).rows[0];
  if (!a) throw notFound('Acompte introuvable.');
  return a;
}
// Demandes en attente (pour la personne qui décide)
equipesRouter.get('/acomptes', wrap(async (req, res) => {
  if (!peutDeciderAcompte(req.ctx)) throw forbidden();
  const rows = (await q(`SELECT a.id, a.montant::float, a.motif, a.demande_le, a.equipe_id, e.nom AS equipe_nom, e.couleur AS equipe_couleur, a.chantier_id, c.nom AS chantier_nom, u.nom AS demande_par_nom
    FROM acomptes_equipe a JOIN equipes e ON e.id = a.equipe_id JOIN chantiers c ON c.id = a.chantier_id LEFT JOIN utilisateurs u ON u.id = a.demande_par
    WHERE a.statut = 'demande' ORDER BY a.demande_le`)).rows.filter((r) => voitChantier(req.ctx, r.chantier_id));
  res.json(rows);
}));
equipesRouter.post('/equipes/:id/acomptes', wrap(async (req, res) => {
  const e = await lireEquipe(req.params.id);
  if (!voitEquipe(req.ctx, e.id) || !peutDemanderAcompte(req.ctx, e.id)) throw forbidden();
  if (e.interne) throw bad('Les acomptes concernent les équipes sous-traitantes : pour le personnel SOFAP, passez par les avances sur paie.');
  if (!e.actif) throw bad('Cette équipe est désactivée.');
  const b = req.body || {};
  const montant = money(b.montant);
  if (!(montant > 0)) throw bad('Indiquez le montant de l\'acompte.');
  if (!isUuid(b.chantier_id) || !voitChantier(req.ctx, b.chantier_id)) throw bad('Choisissez le chantier.');
  if (!(await q('SELECT 1 FROM chantier_equipes WHERE chantier_id = $1 AND equipe_id = $2', [b.chantier_id, e.id])).rowCount) throw bad('Cette équipe ne travaille pas sur ce chantier.');
  const motif = str(b.motif, 300);
  const a = await tx(async (cl) => {
    const a = (await cl.query('INSERT INTO acomptes_equipe (equipe_id, chantier_id, montant, motif, demande_par) VALUES ($1,$2,$3,$4,$5) RETURNING *', [e.id, b.chantier_id, montant, motif, req.ctx.id])).rows[0];
    await publier(cl, { chantierId: b.chantier_id, salon: 'echeances', auteurId: req.ctx.id, texte: `Demande d'acompte de l'équipe ${e.nom}${motif ? ' : ' + motif : ''} (à traiter dans la fiche de l'équipe)` });
    return a;
  });
  await journaliser(req.ctx, { action: 'creation', entite: 'equipe', entiteId: e.id, libelle: `Demande d'acompte de ${dhs(montant)} — équipe ${e.nom}` });
  res.status(201).json({ id: a.id });
}));
equipesRouter.post('/acomptes/:id/accorder', wrap(async (req, res) => {
  if (!peutDeciderAcompte(req.ctx)) throw forbidden();
  const a = await lireAcompte(req.params.id);
  if (!voitChantier(req.ctx, a.chantier_id)) throw notFound('Acompte introuvable.');
  if (a.statut !== 'demande') throw bad('Cette demande est déjà traitée.');
  if (!a.fournisseur_id) throw bad('Cette équipe n\'a pas de fiche fournisseur : impossible de prévoir le versement.');
  const b = req.body || {};
  const montant = b.montant != null && b.montant !== '' ? money(b.montant) : Number(a.montant);
  if (!(montant > 0)) throw bad('Montant invalide.');
  const date = isDate(b.date_versement) ? b.date_versement : new Date().toISOString().slice(0, 10);
  const mode = str(b.mode, 30) || 'especes';
  const ech = await tx(async (cl) => {
    const r = (await cl.query(`UPDATE acomptes_equipe SET statut = 'accorde', montant = $2, decide_par = $3, decide_le = now() WHERE id = $1 AND statut = 'demande' RETURNING id`, [a.id, montant, req.ctx.id])).rows[0];
    if (!r) throw bad('Cette demande est déjà traitée.');
    const e = (await cl.query(`INSERT INTO echeances (chantier_id, type, sens, libelle, beneficiaire, montant, date_echeance, mode, objet_type, objet_id, auteur_id, fournisseur_id)
      VALUES ($1,'fournisseur','payer',$2,$3,$4,$5,$6,'acompte',$7,$8,$9) RETURNING id`,
      [a.chantier_id, `Acompte équipe ${a.equipe_nom}${a.motif ? ' — ' + a.motif : ''}`.slice(0, 200), a.fournisseur_nom || a.equipe_nom, montant, date, mode, a.id, req.ctx.id, a.fournisseur_id])).rows[0];
    await cl.query('UPDATE acomptes_equipe SET echeance_id = $2 WHERE id = $1', [a.id, e.id]);
    await publier(cl, { chantierId: a.chantier_id, salon: 'echeances', auteurId: req.ctx.id, texte: `Acompte accordé à l'équipe ${a.equipe_nom} : versement prévu le ${date.split('-').reverse().join('/')} dans l'échéancier. Il sera retenu sur une prochaine situation.` });
    return e;
  });
  await journaliser(req.ctx, { action: 'validation', entite: 'equipe', entiteId: a.equipe_id, libelle: `Acompte de ${dhs(montant)} accordé à l'équipe ${a.equipe_nom} (échéance de versement créée)` });
  res.json({ ok: true, echeance_id: ech.id });
}));
equipesRouter.post('/acomptes/:id/refuser', wrap(async (req, res) => {
  const a = await lireAcompte(req.params.id);
  if (!voitChantier(req.ctx, a.chantier_id)) throw notFound('Acompte introuvable.');
  if (a.statut !== 'demande') throw bad('Cette demande est déjà traitée.');
  // Refus par la personne qui décide ; annulation par l'équipe (ou l'auteur) tant que la demande est en attente
  const annulation = !peutDeciderAcompte(req.ctx);
  if (annulation && a.demande_par !== req.ctx.id && req.ctx.equipeRestreinte !== a.equipe_id) throw forbidden();
  const motif = str(req.body?.motif, 300);
  await tx(async (cl) => {
    await cl.query('UPDATE acomptes_equipe SET statut = $2, motif_refus = $3, decide_par = $4, decide_le = now() WHERE id = $1', [a.id, annulation ? 'annule' : 'refuse', motif, req.ctx.id]);
    await publier(cl, { chantierId: a.chantier_id, salon: 'echeances', auteurId: req.ctx.id,
      texte: `Demande d'acompte de l'équipe ${a.equipe_nom} ${annulation ? 'annulée' : 'refusée'}${motif ? ' : ' + motif : ''}` });
  });
  await journaliser(req.ctx, { action: 'modification', entite: 'equipe', entiteId: a.equipe_id, libelle: `Demande d'acompte de ${dhs(a.montant)} ${annulation ? 'annulée' : 'refusée'} — équipe ${a.equipe_nom}` });
  res.json({ ok: true });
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

