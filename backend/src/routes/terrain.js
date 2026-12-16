// Lot 2 : ouvriers, pointage, paie, gasoil, échéances
import { Router } from 'express';
import { q, tx } from '../db.js';
import { wrap, bad, notFound, forbidden, str, isUuid, isDate, money, round2 } from '../util.js';
import { need, can, chantierAccessible, filtreChantiers, voitChantier, equipeDemandee, equipeInterneId } from '../perms.js';
import { upload, supprimerFichiers } from '../uploads.js';
import { publier, majResume } from '../fil.js';
import { journaliser, dhs, jj } from '../audit.js';

export const terrainRouter = Router();
const aujourdhui = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const avecFichiers = (champ, n) => (req, res, next) => upload.array(champ, n)(req, res, (e) => {
  if (e?.code === 'LIMIT_FILE_SIZE') return next(bad('Fichier trop volumineux.'));
  if (e?.code === 'LIMIT_FILE_COUNT') return next(bad(`${n} fichiers au maximum.`));
  next(e);
});
const ajoutJours = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

// ============================ Ouvriers ============================
function vueOuvrier(ctx, o) {
  if (can(ctx, 'pointage', 'montants')) return o;
  const { tarif_jour, tarif_heure, ...reste } = o; return reste;   // eslint-disable-line no-unused-vars
}

terrainRouter.get('/chantiers/:id/ouvriers', need('pointage', 'voir'), wrap(async (req, res) => {
  const c = await chantierAccessible(req.ctx, req.params.id);
  const equipe = req.ctx.equipeRestreinte || (req.query.equipe ? await equipeDemandee(req.ctx, req.query.equipe, c.id) : null);
  const rows = (await q(`SELECT o.*, e.nom AS equipe_nom,
      (SELECT count(*)::int FROM pointage_lignes pl WHERE pl.ouvrier_id = o.id) AS nb_pointages FROM ouvriers o JOIN equipes e ON e.id = o.equipe_id
    WHERE o.chantier_id = $1 AND (o.actif OR $2) AND ($3::uuid IS NULL OR o.equipe_id = $3) ORDER BY o.actif DESC, e.interne DESC, o.metier NULLS LAST, o.nom`, [c.id, req.query.tous === '1', equipe])).rows;
  res.json(rows.map((o) => vueOuvrier(req.ctx, o)));
}));

function lireOuvrier(ctx, b, avant = {}) {
  const nom = str(b.nom, 120) ?? avant.nom;
  if (!nom) throw bad('Indiquez le nom de l\'ouvrier.');
  const o = { nom, telephone: b.telephone !== undefined ? str(b.telephone, 40) : avant.telephone ?? null, metier: b.metier !== undefined ? str(b.metier, 60) : avant.metier ?? null,
    tarif_jour: avant.tarif_jour ?? 0, tarif_heure: avant.tarif_heure ?? 0, actif: b.actif === undefined ? (avant.actif ?? true) : !!b.actif };
  if (can(ctx, 'pointage', 'montants')) {
    for (const k of ['tarif_jour', 'tarif_heure']) if (b[k] !== undefined && b[k] !== '') {
      const n = money(b[k]); if (!Number.isFinite(n) || n < 0) throw bad('Tarif invalide.'); o[k] = n;
    }
  }
  return o;
}
terrainRouter.post('/chantiers/:id/ouvriers', need('pointage', 'ajouter'), wrap(async (req, res) => {
  const c = await chantierAccessible(req.ctx, req.params.id);
  const o = lireOuvrier(req.ctx, req.body || {});
  const equipe = await equipeDemandee(req.ctx, req.body?.equipe_id, c.id);
  const r = (await q(`INSERT INTO ouvriers (nom, telephone, metier, chantier_id, tarif_jour, tarif_heure, equipe_id) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [o.nom, o.telephone, o.metier, c.id, o.tarif_jour, o.tarif_heure, equipe])).rows[0];
  await journaliser(req.ctx, { action: 'creation', entite: 'ouvrier', entiteId: r.id, libelle: `Ouvrier ${o.nom} ajouté au chantier ${c.nom}` });
  res.status(201).json(vueOuvrier(req.ctx, r));
}));
terrainRouter.put('/ouvriers/:id', need('pointage', 'ajouter'), wrap(async (req, res) => {
  if (!isUuid(req.params.id)) throw notFound();
  const avant = (await q('SELECT * FROM ouvriers WHERE id = $1', [req.params.id])).rows[0];
  if (!avant || !voitChantier(req.ctx, avant.chantier_id) || (req.ctx.equipeRestreinte && avant.equipe_id !== req.ctx.equipeRestreinte)) throw notFound();
  const o = lireOuvrier(req.ctx, req.body || {}, avant);
  let chantierId = avant.chantier_id;
  if (req.body?.chantier_id && req.body.chantier_id !== avant.chantier_id) { await chantierAccessible(req.ctx, req.body.chantier_id); chantierId = req.body.chantier_id; }
  await q('UPDATE ouvriers SET nom=$2, telephone=$3, metier=$4, tarif_jour=$5, tarif_heure=$6, actif=$7, chantier_id=$8 WHERE id=$1',
    [avant.id, o.nom, o.telephone, o.metier, o.tarif_jour, o.tarif_heure, o.actif, chantierId]);
  if (Number(avant.tarif_jour) !== o.tarif_jour || Number(avant.tarif_heure) !== o.tarif_heure)
    await journaliser(req.ctx, { action: 'modification', entite: 'ouvrier', entiteId: avant.id, libelle: `Tarif de ${o.nom} : ${dhs(avant.tarif_jour)} → ${dhs(o.tarif_jour)} par jour` });
  if (avant.actif !== o.actif)
    await journaliser(req.ctx, { action: 'modification', entite: 'ouvrier', entiteId: avant.id, libelle: `Ouvrier ${o.nom} ${o.actif ? 'réactivé' : 'retiré du chantier'}` });
  res.json({ ok: true });
}));
// Suppression définitive : seulement pour un ouvrier jamais pointé (saisie en double, erreur de nom…).
// Un ouvrier déjà pointé est « retiré » (actif = false) : son historique de pointage et de paie reste intact.
terrainRouter.delete('/ouvriers/:id', need('pointage', 'ajouter'), wrap(async (req, res) => {
  if (!isUuid(req.params.id)) throw notFound();
  const avant = (await q('SELECT * FROM ouvriers WHERE id = $1', [req.params.id])).rows[0];
  if (!avant || !voitChantier(req.ctx, avant.chantier_id) || (req.ctx.equipeRestreinte && avant.equipe_id !== req.ctx.equipeRestreinte)) throw notFound();
  const n = (await q(`SELECT (SELECT count(*) FROM pointage_lignes WHERE ouvrier_id = $1) + (SELECT count(*) FROM paie_lignes WHERE ouvrier_id = $1) AS n`, [avant.id])).rows[0].n;
  if (Number(n) > 0) throw bad(`${avant.nom} a déjà été pointé : retirez-le du chantier plutôt que de le supprimer, pour garder son historique.`);
  await q('DELETE FROM ouvriers WHERE id = $1', [avant.id]);
  await journaliser(req.ctx, { action: 'suppression', entite: 'ouvrier', entiteId: avant.id, libelle: `Ouvrier ${avant.nom} supprimé` });
  res.json({ ok: true });
}));

// ============================ Pointage ============================
// Suppression du pointage d'un jour (jour pointé par erreur) : impossible une fois compris dans une paie.
terrainRouter.delete('/chantiers/:id/pointage/:jour', need('pointage', 'ajouter'), wrap(async (req, res) => {
  const c = await chantierAccessible(req.ctx, req.params.id);
  if (!isDate(req.params.jour)) throw bad('Date invalide.');
  const equipe = req.ctx.equipeRestreinte || await equipeDemandee(req.ctx, req.query.equipe, c.id);
  const p = (await q('SELECT * FROM pointages WHERE chantier_id = $1 AND jour = $2 AND equipe_id = $3', [c.id, req.params.jour, equipe])).rows[0];
  if (!p) throw notFound();
  if (p.paie_id) throw bad('Ce jour est compris dans une paie : annulez d\'abord la paie.');
  if (p.valide_le && !can(req.ctx, 'pointage', 'valider')) throw forbidden('Ce pointage est validé : seule la direction peut le supprimer.');
  await tx(async (cl) => {
    if (p.message_id) await cl.query(`UPDATE messages SET resume = resume || '{"annule": true}'::jsonb WHERE id = $1`, [p.message_id]);
    await cl.query('DELETE FROM pointages WHERE id = $1', [p.id]);
  });
  await journaliser(req.ctx, { action: 'suppression', entite: 'pointage', entiteId: p.id, libelle: `Pointage du ${jj(p.jour)} supprimé (${c.nom})` });
  res.json({ ok: true });
}));

async function lirePointage(ctx, chantier, jour, equipe) {
  const p = (await q('SELECT p.*, u.nom AS auteur_nom, v.nom AS valideur_nom FROM pointages p LEFT JOIN utilisateurs u ON u.id = p.auteur_id LEFT JOIN utilisateurs v ON v.id = p.valide_par WHERE p.chantier_id = $1 AND p.jour = $2 AND p.equipe_id = $3', [chantier.id, jour, equipe])).rows[0];
  const lignes = p ? (await q('SELECT l.*, o.nom, o.metier FROM pointage_lignes l JOIN ouvriers o ON o.id = l.ouvrier_id WHERE l.pointage_id = $1 ORDER BY o.metier NULLS LAST, o.nom', [p.id])).rows : [];
  const montants = can(ctx, 'pointage', 'montants');
  if (!montants) for (const l of lignes) { delete l.tarif; delete l.montant; }
  return p ? { ...p, lignes, total: montants ? round2(lignes.reduce((s, l) => s + Number(l.montant || 0), 0)) : undefined } : null;
}
function resumePointage(p, lignes, ouvriers) {
  const n = (e) => lignes.filter((l) => l.etat === e).length;
  const parMetier = {};
  for (const l of lignes) if (l.etat !== 'absent') { const m = ouvriers.get(l.ouvrier_id)?.metier || 'Autres'; parMetier[m] = (parMetier[m] || 0) + (l.etat === 'demi' ? 0.5 : 1); }
  return { jour: p.jour, presents: n('present'), demis: n('demi'), absents: n('absent'), montant: round2(lignes.reduce((s, l) => s + l.montant, 0)), par_metier: parMetier, valide: !!p.valide_le };
}

terrainRouter.get('/chantiers/:id/pointage', need('pointage', 'voir'), wrap(async (req, res) => {
  const c = await chantierAccessible(req.ctx, req.params.id);
  const jour = req.query.jour || aujourdhui();
  if (!isDate(jour)) throw bad('Date invalide.');
  const equipe = await equipeDemandee(req.ctx, req.query.equipe, c.id);
  const ouvriers = (await q('SELECT * FROM ouvriers WHERE chantier_id = $1 AND equipe_id = $2 AND actif ORDER BY metier NULLS LAST, nom', [c.id, equipe])).rows.map((o) => vueOuvrier(req.ctx, o));
  const recents = (await q(`SELECT jour, (SELECT count(*) FROM pointage_lignes l WHERE l.pointage_id = p.id AND l.etat <> 'absent')::int AS presents, valide_le IS NOT NULL AS valide, paie_id IS NOT NULL AS paye
    FROM pointages p WHERE chantier_id = $1 AND equipe_id = $2 ORDER BY jour DESC LIMIT 14`, [c.id, equipe])).rows;
  // Équipes pointables sur ce chantier (un compte d'équipe ne voit que la sienne) ; la paie ne concerne que l'équipe SOFAP
  const equipes = (await q(`SELECT e.id, e.nom, e.interne, e.couleur FROM chantier_equipes ce JOIN equipes e ON e.id = ce.equipe_id
    WHERE ce.chantier_id = $1 AND ($2::uuid IS NULL OR e.id = $2) ORDER BY e.interne DESC, e.nom`, [c.id, req.ctx.equipeRestreinte])).rows;
  const interne = equipes.find((e) => e.id === equipe)?.interne ?? false;
  res.json({ jour, regle: c.regle_pointage, periodicite_paie: c.periodicite_paie, equipe, equipe_interne: interne, equipes,
    pointage: await lirePointage(req.ctx, c, jour, equipe), ouvriers, recents });
}));

terrainRouter.put('/chantiers/:id/pointage/:jour', need('pointage', 'ajouter'), wrap(async (req, res) => {
  const c = await chantierAccessible(req.ctx, req.params.id);
  const jour = req.params.jour;
  if (!isDate(jour)) throw bad('Date invalide.');
  if (jour > aujourdhui()) throw bad('On ne pointe pas un jour à venir.');
  const ecart = (new Date(aujourdhui()) - new Date(jour)) / 86400000;
  if (ecart > 7 && !can(req.ctx, 'pointage', 'valider')) throw forbidden('Un pointage de plus de 7 jours ne peut être saisi que par la direction.');
  const lignesIn = req.body?.lignes;
  if (!Array.isArray(lignesIn) || !lignesIn.length) throw bad('Pointez au moins un ouvrier.');
  const equipe = await equipeDemandee(req.ctx, req.body?.equipe_id || req.query.equipe, c.id);
  const eq = (await q('SELECT id, nom, interne FROM equipes WHERE id = $1', [equipe])).rows[0];
  const ouvriers = new Map((await q('SELECT * FROM ouvriers WHERE chantier_id = $1 AND equipe_id = $2', [c.id, equipe])).rows.map((o) => [o.id, o]));
  const vus = new Set();
  const lignes = lignesIn.map((l) => {
    const o = ouvriers.get(l.ouvrier_id);
    if (!o) throw bad(`Ouvrier inconnu dans l'équipe ${eq.nom} sur ce chantier.`);
    if (vus.has(o.id)) throw bad(`${o.nom} est pointé deux fois.`); vus.add(o.id);
    if (!['present', 'demi', 'absent'].includes(l.etat)) throw bad('État de présence invalide.');
    let heures = null, tarif = 0, montant = 0;
    if (c.regle_pointage === 'journee') { tarif = Number(o.tarif_jour); montant = l.etat === 'present' ? tarif : l.etat === 'demi' ? tarif / 2 : 0; }
    else if (c.regle_pointage === 'heure') {
      heures = l.etat === 'absent' ? 0 : Number(l.heures ?? (l.etat === 'demi' ? 4 : 8));
      if (!Number.isFinite(heures) || heures < 0 || heures > 16) throw bad(`Heures invalides pour ${o.nom}.`);
      tarif = Number(o.tarif_heure); montant = heures * tarif;
    } else {   // à la tâche : montant saisi par qui voit les montants
      montant = l.etat === 'absent' ? 0 : (can(req.ctx, 'pointage', 'montants') ? money(l.montant ?? 0) : 0);
      if (!Number.isFinite(montant) || montant < 0) throw bad(`Montant invalide pour ${o.nom}.`);
    }
    return { ouvrier_id: o.id, etat: l.etat, heures, tarif, montant: round2(montant), note: str(l.note, 200) };
  });
  const r = await tx(async (cl) => {
    let p = (await cl.query('SELECT * FROM pointages WHERE chantier_id = $1 AND jour = $2 AND equipe_id = $3 FOR UPDATE', [c.id, jour, equipe])).rows[0];
    if (p?.paie_id) throw bad('Ce jour est déjà compris dans une paie : il ne peut plus être modifié.');
    if (p?.valide_le && !can(req.ctx, 'pointage', 'valider')) throw forbidden('Ce pointage est validé : seule la direction peut le modifier.');
    const nouveau = !p;
    if (!p) p = (await cl.query('INSERT INTO pointages (chantier_id, jour, regle, auteur_id, equipe_id) VALUES ($1,$2,$3,$4,$5) RETURNING *', [c.id, jour, c.regle_pointage, req.ctx.id, equipe])).rows[0];
    else { await cl.query('DELETE FROM pointage_lignes WHERE pointage_id = $1', [p.id]); await cl.query('UPDATE pointages SET modifie_le = now(), regle = $2 WHERE id = $1', [p.id, c.regle_pointage]); }
    for (const l of lignes)
      await cl.query('INSERT INTO pointage_lignes (pointage_id, ouvrier_id, etat, heures, tarif, montant, note) VALUES ($1,$2,$3,$4,$5,$6,$7)', [p.id, l.ouvrier_id, l.etat, l.heures, l.tarif, l.montant, l.note]);
    const resume = { ...resumePointage(p, lignes, ouvriers), equipe: eq.nom };
    if (!eq.interne) delete resume.montant;   // une équipe prestataire n'est pas payée sur le pointage
    const texte = jour === aujourdhui() ? null : `Pointage du ${jj(jour)}`;
    if (nouveau || !p.message_id) {
      const mid = await publier(cl, { chantierId: c.id, salon: 'pointage', auteurId: req.ctx.id, texte, objetType: 'pointage', objetId: p.id, resume, equipeId: eq.id });
      await cl.query('UPDATE pointages SET message_id = $2 WHERE id = $1', [p.id, mid]);
    } else await majResume(cl, p.message_id, { ...resume, modifie: true });
    return { id: p.id, nouveau, resume };
  });
  if (!r.nouveau) await journaliser(req.ctx, { action: 'modification', entite: 'pointage', entiteId: r.id, libelle: `Pointage du ${jj(jour)} modifié (${c.nom})` });
  res.json({ ok: true, id: r.id, resume: { ...r.resume, montant: can(req.ctx, 'pointage', 'montants') ? r.resume.montant : undefined } });
}));

terrainRouter.post('/pointages/:id/valider', need('pointage', 'valider'), wrap(async (req, res) => {
  if (!isUuid(req.params.id)) throw notFound();
  const p = (await q('SELECT * FROM pointages WHERE id = $1', [req.params.id])).rows[0];
  if (!p || !voitChantier(req.ctx, p.chantier_id) || (req.ctx.equipeRestreinte && p.equipe_id !== req.ctx.equipeRestreinte)) throw notFound();
  await tx(async (cl) => {
    await cl.query('UPDATE pointages SET valide_par = $2, valide_le = now() WHERE id = $1', [p.id, req.ctx.id]);
    if (p.message_id) await cl.query(`UPDATE messages SET resume = resume || '{"valide": true}'::jsonb WHERE id = $1`, [p.message_id]);
  });
  res.json({ ok: true });
}));

// ============================ Paie ============================
// La paie concerne les ouvriers de l'équipe SOFAP ; les équipes prestataires sont payées sur leurs situations et factures.
async function calculPaie(chantierId, debut, fin) {
  const interne = await equipeInterneId();
  const rows = (await q(`SELECT o.id AS ouvrier_id, o.nom, o.metier,
      sum(CASE l.etat WHEN 'present' THEN 1 WHEN 'demi' THEN 0.5 ELSE 0 END)::float AS jours,
      COALESCE(sum(l.heures), 0)::float AS heures, sum(l.montant)::float AS montant,
      count(*) FILTER (WHERE p.paie_id IS NOT NULL)::int AS deja_payes
    FROM pointages p JOIN pointage_lignes l ON l.pointage_id = p.id JOIN ouvriers o ON o.id = l.ouvrier_id
    WHERE p.chantier_id = $1 AND p.jour BETWEEN $2 AND $3 AND p.equipe_id = $4 GROUP BY o.id ORDER BY o.metier NULLS LAST, o.nom`, [chantierId, debut, fin, interne])).rows;
  const jours = (await q(`SELECT count(*)::int AS n, count(*) FILTER (WHERE paie_id IS NOT NULL)::int AS payes, count(*) FILTER (WHERE valide_le IS NULL)::int AS non_valides
    FROM pointages WHERE chantier_id = $1 AND jour BETWEEN $2 AND $3 AND equipe_id = $4`, [chantierId, debut, fin, interne])).rows[0];
  return { lignes: rows, jours_pointes: jours.n, jours_deja_payes: jours.payes, jours_non_valides: jours.non_valides, total: round2(rows.reduce((s, r) => s + r.montant, 0)) };
}
terrainRouter.get('/chantiers/:id/paie', need('pointage', 'montants'), wrap(async (req, res) => {
  const c = await chantierAccessible(req.ctx, req.params.id);
  const { debut, fin } = req.query;
  if (!isDate(debut) || !isDate(fin) || fin < debut) throw bad('Période invalide.');
  const paies = (await q('SELECT p.*, u.nom AS auteur_nom FROM paies p LEFT JOIN utilisateurs u ON u.id = p.auteur_id WHERE chantier_id = $1 ORDER BY debut DESC LIMIT 12', [c.id])).rows;
  res.json({ ...(await calculPaie(c.id, debut, fin)), paies });
}));

terrainRouter.post('/chantiers/:id/paies', need('pointage', 'valider'), wrap(async (req, res) => {
  const c = await chantierAccessible(req.ctx, req.params.id);
  const { debut, fin } = req.body || {};
  if (!isDate(debut) || !isDate(fin) || fin < debut) throw bad('Période invalide.');
  const avances = req.body.avances || {};
  const r = await tx(async (cl) => {
    const interne = await equipeInterneId();
    await cl.query('SELECT id FROM pointages WHERE chantier_id = $1 AND jour BETWEEN $2 AND $3 AND equipe_id = $4 FOR UPDATE', [c.id, debut, fin, interne]);
    const calc = await calculPaie(c.id, debut, fin);
    if (!calc.jours_pointes) throw bad('Aucun pointage sur cette période.');
    if (calc.jours_deja_payes) throw bad('Une partie de cette période est déjà payée : choisissez une période qui commence après la dernière paie.');
    let total = 0;
    const p = (await cl.query('INSERT INTO paies (chantier_id, debut, fin, auteur_id) VALUES ($1,$2,$3,$4) RETURNING id', [c.id, debut, fin, req.ctx.id])).rows[0];
    for (const l of calc.lignes) {
      const avance = money(avances[l.ouvrier_id] || 0);
      if (!Number.isFinite(avance) || avance < 0 || avance > l.montant) throw bad(`Avance invalide pour ${l.nom}.`);
      const net = round2(l.montant - avance); total += net;
      await cl.query('INSERT INTO paie_lignes (paie_id, ouvrier_id, jours, heures, montant, avance, net) VALUES ($1,$2,$3,$4,$5,$6,$7)', [p.id, l.ouvrier_id, l.jours, l.heures, l.montant, avance, net]);
    }
    total = round2(total);
    await cl.query('UPDATE paies SET total = $2 WHERE id = $1', [p.id, total]);
    await cl.query('UPDATE pointages SET paie_id = $1, valide_le = COALESCE(valide_le, now()), valide_par = COALESCE(valide_par, $5) WHERE chantier_id = $2 AND jour BETWEEN $3 AND $4 AND equipe_id = $6', [p.id, c.id, debut, fin, req.ctx.id, interne]);
    const resume = { debut, fin, ouvriers: calc.lignes.length, montant: total };
    await publier(cl, { chantierId: c.id, salon: 'pointage', auteurId: req.ctx.id, objetType: 'paie', objetId: p.id, resume });
    const e = (await cl.query(`INSERT INTO echeances (chantier_id, type, sens, libelle, beneficiaire, montant, date_echeance, objet_type, objet_id, auteur_id)
      VALUES ($1,'paie','payer',$2,'Ouvriers',$3,$4,'paie',$5,$6) RETURNING id`, [c.id, `Paie du ${jj(debut)} au ${jj(fin)}`, total, ajoutJours(fin, 1) > aujourdhui() ? ajoutJours(fin, 1) : aujourdhui(), p.id, req.ctx.id])).rows[0];
    return { id: p.id, echeance: e.id, total };
  });
  await journaliser(req.ctx, { action: 'creation', entite: 'paie', entiteId: r.id, libelle: `Paie ${c.nom} du ${jj(debut)} au ${jj(fin)} : ${dhs(r.total)}` });
  res.status(201).json(r);
}));

// Annulation d'une paie clôturée par erreur (mauvaise période, avance oubliée…) : tant que son échéance n'est pas réglée,
// la paie et son échéance sont supprimées et les jours pointés redeviennent modifiables.
terrainRouter.delete('/paies/:id', need('pointage', 'valider'), wrap(async (req, res) => {
  if (!isUuid(req.params.id)) throw notFound();
  const p = (await q('SELECT * FROM paies WHERE id = $1', [req.params.id])).rows[0];
  if (!p || !voitChantier(req.ctx, p.chantier_id)) throw notFound();
  const e = (await q(`SELECT * FROM echeances WHERE objet_type = 'paie' AND objet_id = $1 AND statut <> 'annulee'`, [p.id])).rows;
  if (p.statut === 'payee' || e.some((x) => x.statut === 'reglee')) throw bad('Cette paie est déjà réglée : elle ne peut plus être annulée.');
  await tx(async (cl) => {
    await cl.query(`DELETE FROM echeances WHERE objet_type = 'paie' AND objet_id = $1`, [p.id]);
    await cl.query('UPDATE pointages SET paie_id = NULL WHERE paie_id = $1', [p.id]);
    await cl.query(`UPDATE messages SET resume = resume || '{"annule": true}'::jsonb WHERE objet_type = 'paie' AND objet_id = $1`, [p.id]);
    await cl.query('DELETE FROM paies WHERE id = $1', [p.id]);
  });
  await journaliser(req.ctx, { action: 'suppression', entite: 'paie', entiteId: p.id, libelle: `Paie du ${jj(p.debut)} au ${jj(p.fin)} annulée (${dhs(p.total)})` });
  res.json({ ok: true });
}));

terrainRouter.get('/paies/:id', need('pointage', 'montants'), wrap(async (req, res) => {
  if (!isUuid(req.params.id)) throw notFound();
  const p = (await q('SELECT p.*, c.nom AS chantier_nom FROM paies p JOIN chantiers c ON c.id = p.chantier_id WHERE p.id = $1', [req.params.id])).rows[0];
  if (!p || !voitChantier(req.ctx, p.chantier_id)) throw notFound();
  p.lignes = (await q('SELECT l.*, o.nom, o.metier FROM paie_lignes l JOIN ouvriers o ON o.id = l.ouvrier_id WHERE paie_id = $1 ORDER BY o.metier NULLS LAST, o.nom', [p.id])).rows;
  res.json(p);
}));

// ============================ Gasoil ============================
terrainRouter.get('/chantiers/:id/gasoil', need('gasoil', 'voir'), wrap(async (req, res) => {
  const c = await chantierAccessible(req.ctx, req.params.id);
  const montants = can(req.ctx, 'gasoil', 'montants');
  const equipe = req.ctx.equipeRestreinte || (req.query.equipe ? await equipeDemandee(req.ctx, req.query.equipe, c.id) : null);
  const bons = (await q(`SELECT b.*, u.nom AS auteur_nom, e.nom AS equipe_nom, e.couleur AS equipe_couleur FROM bons_gasoil b LEFT JOIN utilisateurs u ON u.id = b.auteur_id JOIN equipes e ON e.id = b.equipe_id
    WHERE chantier_id = $1 AND ($2::uuid IS NULL OR b.equipe_id = $2) ORDER BY jour DESC, b.cree_le DESC LIMIT 100`, [c.id, equipe])).rows;
  const mois = (await q(`SELECT engin, sum(litres)::float AS litres, sum(montant)::float AS montant, count(*)::int AS bons FROM bons_gasoil
     WHERE chantier_id = $1 AND ($2::uuid IS NULL OR equipe_id = $2) AND annule_le IS NULL AND date_trunc('month', jour) = date_trunc('month', current_date) GROUP BY engin ORDER BY 2 DESC`, [c.id, equipe])).rows;
  // Engins proposés : ceux déjà servis, plus le matériel des équipes présentes sur ce chantier
  const engins = (await q(`SELECT engin FROM (SELECT DISTINCT engin FROM bons_gasoil WHERE chantier_id = $1 AND ($2::uuid IS NULL OR equipe_id = $2)
      UNION SELECT designation || COALESCE(' ' || reference, '') FROM materiels WHERE actif AND chantier_id = $1 AND ($2::uuid IS NULL OR equipe_id = $2)) x ORDER BY engin`, [c.id, equipe])).rows.map((r) => r.engin);
  const equipes = (await q(`SELECT e.id, e.nom, e.interne, e.couleur FROM chantier_equipes ce JOIN equipes e ON e.id = ce.equipe_id
    WHERE ce.chantier_id = $1 AND ($2::uuid IS NULL OR e.id = $2) ORDER BY e.interne DESC, e.nom`, [c.id, req.ctx.equipeRestreinte])).rows;
  if (!montants) { for (const b of bons) { delete b.montant; delete b.prix_litre; } for (const m of mois) delete m.montant; }
  res.json({ bons, mois, engins, equipes });
}));

terrainRouter.post('/chantiers/:id/gasoil', need('gasoil', 'ajouter'), avecFichiers('fichiers', 4), wrap(async (req, res) => {
  const files = req.files || [];
  try {
    const c = await chantierAccessible(req.ctx, req.params.id);
    const b = req.body || {};
    const jour = b.jour || aujourdhui();
    if (!isDate(jour) || jour > aujourdhui()) throw bad('Date invalide.');
    const engin = str(b.engin, 80); if (!engin) throw bad('Indiquez l\'engin ou le véhicule.');
    const litres = Number(b.litres); if (!Number.isFinite(litres) || litres <= 0 || litres > 5000) throw bad('Quantité de litres invalide.');
    let prix = b.prix_litre === '' || b.prix_litre == null ? null : Number(b.prix_litre);
    let montant = b.montant === '' || b.montant == null ? null : money(b.montant);
    if (prix != null && (!Number.isFinite(prix) || prix <= 0 || prix > 50)) throw bad('Prix au litre invalide.');
    if (montant != null && (!Number.isFinite(montant) || montant < 0)) throw bad('Montant invalide.');
    if (montant == null && prix != null) montant = round2(prix * litres);
    if (prix == null && montant) prix = Math.round((montant / litres) * 1000) / 1000;
    if (montant == null) montant = 0;
    const equipe = await equipeDemandee(req.ctx, b.equipe_id, c.id);
    const eq = (await q('SELECT nom, interne FROM equipes WHERE id = $1', [equipe])).rows[0];
    const r = await tx(async (cl) => {
      const bon = (await cl.query(`INSERT INTO bons_gasoil (chantier_id, jour, engin, litres, prix_litre, montant, compteur, station, auteur_id, equipe_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
        [c.id, jour, engin, litres, prix, montant, str(b.compteur, 40), str(b.station, 80), req.ctx.id, equipe])).rows[0];
      const mid = await publier(cl, { chantierId: c.id, salon: 'gasoil', auteurId: req.ctx.id, texte: str(b.note, 500), objetType: 'gasoil', objetId: bon.id,
        resume: { jour, engin, litres, montant, compteur: bon.compteur, station: bon.station, equipe: eq.interne ? undefined : eq.nom }, fichiers: files, equipeId: equipe });
      await cl.query('UPDATE bons_gasoil SET message_id = $2 WHERE id = $1', [bon.id, mid]);
      return bon;
    });
    res.status(201).json({ id: r.id });
  } catch (e) { supprimerFichiers(files); throw e; }
}));

terrainRouter.delete('/gasoil/:id', wrap(async (req, res) => {
  if (!isUuid(req.params.id)) throw notFound();
  const b = (await q('SELECT * FROM bons_gasoil WHERE id = $1 AND annule_le IS NULL', [req.params.id])).rows[0];
  if (!b || !voitChantier(req.ctx, b.chantier_id) || !can(req.ctx, 'gasoil', 'voir') || (req.ctx.equipeRestreinte && b.equipe_id !== req.ctx.equipeRestreinte)) throw notFound();
  const recent = b.auteur_id === req.ctx.id && Date.now() - new Date(b.cree_le) < 60 * 60_000;
  if (!recent && !can(req.ctx, 'gasoil', 'supprimer')) throw forbidden('Seule la direction peut annuler ce bon.');
  await tx(async (cl) => {
    await cl.query('UPDATE bons_gasoil SET annule_le = now() WHERE id = $1', [b.id]);
    if (b.message_id) await cl.query(`UPDATE messages SET resume = resume || '{"annule": true}'::jsonb WHERE id = $1`, [b.message_id]);
  });
  await journaliser(req.ctx, { action: 'suppression', entite: 'gasoil', entiteId: b.id, libelle: `Bon de gasoil annulé : ${b.engin}, ${b.litres} L du ${jj(b.jour)}` });
  res.json({ ok: true });
}));

// ============================ Échéances ============================
const TYPES_ECH = ['fournisseur', 'paie', 'decompte', 'caution', 'impot', 'autre'];
function vueEcheance(ctx, e) {
  const retard = e.statut === 'a_venir' && e.date_echeance < aujourdhui();
  const out = { ...e, en_retard: retard };
  if (!can(ctx, 'echeances', 'montants')) delete out.montant;
  return out;
}
terrainRouter.get('/echeances', need('echeances', 'voir'), wrap(async (req, res) => {
  const [w, p] = filtreChantiers(req.ctx, 'e.chantier_id');
  const params = [...p]; let where = w;
  if (req.query.chantier) { if (!isUuid(req.query.chantier)) throw bad('Chantier invalide.'); params.push(req.query.chantier); where += ` AND e.chantier_id = $${params.length}`; }
  if (req.query.statut === 'a_venir') where += ` AND e.statut = 'a_venir'`;
  else if (req.query.statut === 'reglee') where += ` AND e.statut = 'reglee'`;
  else where += ` AND e.statut <> 'annulee'`;
  const rows = (await q(`SELECT e.*, c.nom AS chantier_nom FROM echeances e JOIN chantiers c ON c.id = e.chantier_id WHERE ${where}
    ORDER BY (e.statut = 'a_venir') DESC, CASE WHEN e.statut = 'a_venir' THEN e.date_echeance END ASC, e.reglee_le DESC NULLS LAST LIMIT 300`, params)).rows;
  res.json(rows.map((e) => vueEcheance(req.ctx, e)));
}));

function lireEcheance(b, avant = {}) {
  const e = { type: b.type ?? avant.type ?? 'fournisseur', sens: b.sens ?? avant.sens ?? 'payer', libelle: str(b.libelle, 200) ?? avant.libelle,
    beneficiaire: b.beneficiaire !== undefined ? str(b.beneficiaire, 200) : avant.beneficiaire ?? null,
    montant: b.montant !== undefined ? money(b.montant) : Number(avant.montant), date_echeance: b.date_echeance ?? avant.date_echeance,
    mode: b.mode !== undefined ? str(b.mode, 30) : avant.mode ?? null, reference: b.reference !== undefined ? str(b.reference, 60) : avant.reference ?? null,
    fournisseur_id: b.fournisseur_id !== undefined ? (b.fournisseur_id || null) : avant.fournisseur_id ?? null };
  if (e.fournisseur_id && !isUuid(e.fournisseur_id)) throw bad('Fournisseur invalide.');
  if (e.sens !== 'payer') e.fournisseur_id = null;
  if (!TYPES_ECH.includes(e.type)) throw bad('Type d\'échéance invalide.');
  if (!['payer', 'encaisser'].includes(e.sens)) throw bad('Sens invalide.');
  if (!e.libelle) throw bad('Indiquez l\'objet de l\'échéance.');
  if (!Number.isFinite(e.montant) || e.montant < 0) throw bad('Montant invalide.');
  if (!isDate(e.date_echeance)) throw bad('Date d\'échéance invalide.');
  return e;
}
terrainRouter.post('/chantiers/:id/echeances', need('echeances', 'ajouter'), wrap(async (req, res) => {
  const c = await chantierAccessible(req.ctx, req.params.id);
  if (!can(req.ctx, 'echeances', 'montants')) throw forbidden('Il faut voir les montants pour créer une échéance.');
  const e = lireEcheance(req.body || {});
  const id = await tx(async (cl) => {
    if (e.fournisseur_id && !e.beneficiaire) e.beneficiaire = (await cl.query('SELECT nom FROM fournisseurs WHERE id = $1', [e.fournisseur_id])).rows[0]?.nom ?? null;
    const r = (await cl.query(`INSERT INTO echeances (chantier_id, type, sens, libelle, beneficiaire, montant, date_echeance, mode, reference, auteur_id, fournisseur_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`, [c.id, e.type, e.sens, e.libelle, e.beneficiaire, e.montant, e.date_echeance, e.mode, e.reference, req.ctx.id, e.fournisseur_id])).rows[0];
    const mid = await publier(cl, { chantierId: c.id, salon: 'echeances', auteurId: req.ctx.id, objetType: 'echeance', objetId: r.id,
      resume: { libelle: e.libelle, beneficiaire: e.beneficiaire, montant: e.montant, date_echeance: e.date_echeance, sens: e.sens, mode: e.mode } });
    await cl.query('UPDATE echeances SET message_id = $2 WHERE id = $1', [r.id, mid]);
    return r.id;
  });
  await journaliser(req.ctx, { action: 'creation', entite: 'echeance', entiteId: id, libelle: `Échéance « ${e.libelle} » ${dhs(e.montant)} au ${jj(e.date_echeance)} (${c.nom})` });
  res.status(201).json({ id });
}));

async function echeanceAccessible(ctx, id) {
  if (!isUuid(id)) throw notFound();
  const e = (await q('SELECT * FROM echeances WHERE id = $1', [id])).rows[0];
  if (!e || !voitChantier(ctx, e.chantier_id)) throw notFound();
  return e;
}
terrainRouter.put('/echeances/:id', need('echeances', 'ajouter'), wrap(async (req, res) => {
  const avant = await echeanceAccessible(req.ctx, req.params.id);
  if (avant.statut !== 'a_venir') throw bad('Cette échéance est déjà réglée ou annulée.');
  if (!can(req.ctx, 'echeances', 'montants')) throw forbidden('Il faut voir les montants pour modifier une échéance.');
  const e = lireEcheance(req.body || {}, avant);
  await tx(async (cl) => {
    await cl.query('UPDATE echeances SET type=$2, sens=$3, libelle=$4, beneficiaire=$5, montant=$6, date_echeance=$7, mode=$8, reference=$9, fournisseur_id=$10 WHERE id=$1',
      [avant.id, e.type, e.sens, e.libelle, e.beneficiaire, e.montant, e.date_echeance, e.mode, e.reference, e.fournisseur_id]);
    if (avant.message_id) await majResume(cl, avant.message_id, { libelle: e.libelle, beneficiaire: e.beneficiaire, montant: e.montant, date_echeance: e.date_echeance, sens: e.sens, mode: e.mode, modifie: true });
  });
  if (Number(avant.montant) !== e.montant || avant.date_echeance !== e.date_echeance)
    await journaliser(req.ctx, { action: 'modification', entite: 'echeance', entiteId: avant.id, libelle: `Échéance « ${e.libelle} » : ${dhs(avant.montant)} au ${jj(avant.date_echeance)} → ${dhs(e.montant)} au ${jj(e.date_echeance)}` });
  res.json({ ok: true });
}));
terrainRouter.post('/echeances/:id/regler', need('echeances', 'valider'), wrap(async (req, res) => {
  const e = await echeanceAccessible(req.ctx, req.params.id);
  if (e.statut !== 'a_venir') throw bad('Cette échéance est déjà réglée ou annulée.');
  const date = req.body?.date || aujourdhui();
  if (!isDate(date)) throw bad('Date invalide.');
  const compteId = req.body?.compte_id || null;
  if (compteId && !isUuid(compteId)) throw bad('Compte invalide.');
  await tx(async (cl) => {
    await cl.query('UPDATE echeances SET statut = $2, reglee_le = $3, mode = COALESCE($4, mode), reference = COALESCE($5, reference), compte_id = $6 WHERE id = $1',
      [e.id, 'reglee', date, str(req.body?.mode, 30), str(req.body?.reference, 60), compteId]);
    // Opération sur le compte bancaire (ou la caisse) choisi : apparaît dans la banque, à rapprocher avec le relevé
    if (compteId && Number(e.montant) > 0) {
      const cpt = (await cl.query('SELECT id FROM comptes_bancaires WHERE id = $1 AND actif', [compteId])).rows[0];
      if (!cpt) throw bad('Compte bancaire introuvable.');
      const maj = (await cl.query('SELECT * FROM echeances WHERE id = $1', [e.id])).rows[0];
      const clientId = e.sens === 'encaisser' ? (await cl.query('SELECT p.client_id FROM chantiers c JOIN projets p ON p.id = c.projet_id WHERE c.id = $1', [e.chantier_id])).rows[0]?.client_id ?? null : null;
      const nature = e.sens === 'encaisser' ? 'encaissement_client' : ({ fournisseur: 'reglement_fournisseur', paie: 'paie', impot: 'impots', caution: 'caution' }[e.type] || 'autre_sortie');
      await cl.query(`INSERT INTO operations_bancaires (compte_id, date_operation, sens, montant, nature, libelle, mode, reference, tiers, client_id, fournisseur_id, chantier_id, echeance_id, auteur_id)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
        [compteId, date, e.sens === 'encaisser' ? 'credit' : 'debit', e.montant, nature, e.libelle, maj.mode, maj.reference, e.beneficiaire, clientId, e.fournisseur_id, e.chantier_id, e.id, req.ctx.id]);
    }
    if (e.message_id) await cl.query(`UPDATE messages SET resume = resume || jsonb_build_object('reglee_le', $2::text) WHERE id = $1`, [e.message_id, date]);
    if (e.objet_type === 'paie') await cl.query(`UPDATE paies SET statut = 'payee', payee_le = $2 WHERE id = $1`, [e.objet_id, date]);
    if (e.objet_type === 'decompte') {
      const d = (await cl.query(`UPDATE decomptes SET statut = 'paye', paye_le = $2 WHERE id = $1 RETURNING message_id`, [e.objet_id, date])).rows[0];
      if (d?.message_id) await cl.query(`UPDATE messages SET resume = resume || '{"statut": "paye"}'::jsonb WHERE id = $1`, [d.message_id]);
    }
  });
  await journaliser(req.ctx, { action: 'validation', entite: 'echeance', entiteId: e.id, libelle: `Échéance réglée : « ${e.libelle} » ${dhs(e.montant)} le ${jj(date)}` });
  res.json({ ok: true });
}));
terrainRouter.delete('/echeances/:id', need('echeances', 'supprimer'), wrap(async (req, res) => {
  const e = await echeanceAccessible(req.ctx, req.params.id);
  if (e.statut !== 'a_venir') throw bad('Une échéance réglée ne peut pas être annulée.');
  await tx(async (cl) => {
    await cl.query(`UPDATE echeances SET statut = 'annulee' WHERE id = $1`, [e.id]);
    if (e.message_id) await cl.query(`UPDATE messages SET resume = resume || '{"annule": true}'::jsonb WHERE id = $1`, [e.message_id]);
  });
  await journaliser(req.ctx, { action: 'suppression', entite: 'echeance', entiteId: e.id, libelle: `Échéance annulée : « ${e.libelle} » ${dhs(e.montant)}` });
  res.json({ ok: true });
}));
