// Lot 6 : PV de réunion de chantier et tâches suivies en photos (avancement, reprise des tâches ouvertes, PDF)
import { Router } from 'express';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { q, tx } from '../db.js';
import { wrap, bad, notFound, forbidden, str, isUuid, isDate } from '../util.js';
import { need, can, chantierAccessible, voitChantier } from '../perms.js';
import { upload, supprimerFichiers } from '../uploads.js';
import { publier } from '../fil.js';
import { journaliser, jj } from '../audit.js';
import { lireMessages } from './chantiers.js';

export const pvRouter = Router();
const OUVERTES = ['a_faire', 'en_cours'];
export const STATUTS_TACHE = { a_faire: 'À faire', en_cours: 'En cours', terminee: 'Terminée', annulee: 'Annulée' };
const avecFichiers = (champ, n) => (req, res, next) => upload.array(champ, n)(req, res, (e) => {
  if (e?.code === 'LIMIT_FILE_SIZE') return next(bad('Fichier trop volumineux.'));
  if (e?.code === 'LIMIT_FILE_COUNT') return next(bad(`${n} fichiers au maximum.`));
  next(e);
});
const date = (v, msg = 'Date invalide.') => { if (v === '' || v == null) return null; if (!isDate(v)) throw bad(msg); return v; };

// ---------------------------------------------------------------- Accès
async function reunionAccessible(ctx, id) {
  if (!isUuid(id)) throw notFound('PV introuvable.');
  const r = (await q('SELECT r.*, u.nom AS auteur_nom FROM reunions r LEFT JOIN utilisateurs u ON u.id = r.auteur_id WHERE r.id = $1', [id])).rows[0];
  if (!r || !voitChantier(ctx, r.chantier_id) || !can(ctx, 'pv', 'voir')) throw notFound('PV introuvable.');
  if (ctx.equipeRestreinte && r.statut !== 'diffuse') throw notFound('PV introuvable.');   // un prestataire ne voit que les PV diffusés
  return r;
}
// Rédiger : le personnel SOFAP avec « PV : ajouter » tant que le PV est un brouillon ; « PV : valider » à tout moment
const peutRediger = (ctx, r) => !ctx.equipeRestreinte && ((r.statut === 'brouillon' && can(ctx, 'pv', 'ajouter')) || can(ctx, 'pv', 'valider'));
async function tacheAccessible(ctx, id) {
  if (!isUuid(id)) throw notFound('Tâche introuvable.');
  const t = (await q(`SELECT t.*, e.nom AS equipe_nom, e.couleur AS equipe_couleur, r.numero AS pv_numero, r.statut AS pv_statut
    FROM taches t LEFT JOIN equipes e ON e.id = t.equipe_id LEFT JOIN reunions r ON r.id = t.reunion_id WHERE t.id = $1`, [id])).rows[0];
  if (!t || !voitChantier(ctx, t.chantier_id) || !can(ctx, 'pv', 'voir')) throw notFound('Tâche introuvable.');
  if (ctx.equipeRestreinte && (t.equipe_id !== ctx.equipeRestreinte || t.pv_statut === 'brouillon')) throw notFound('Tâche introuvable.');
  return t;
}
async function equipeDuChantier(chantierId, equipeId) {
  if (equipeId == null || equipeId === '') return null;
  if (!isUuid(equipeId) || !(await q('SELECT 1 FROM chantier_equipes WHERE chantier_id = $1 AND equipe_id = $2', [chantierId, equipeId])).rowCount)
    throw bad('Cette équipe ne travaille pas sur ce chantier : ajoutez-la d\'abord au chantier.');
  return equipeId;
}

// ---------------------------------------------------------------- PV
pvRouter.get('/chantiers/:id/reunions', need('pv', 'voir'), wrap(async (req, res) => {
  const c = await chantierAccessible(req.ctx, req.params.id);
  const rows = (await q(`SELECT r.id, r.numero, r.date_reunion, r.heure, r.lieu, r.objet, r.statut, r.diffuse_le, r.prochaine_reunion, u.nom AS auteur_nom,
      (SELECT count(*) FROM taches t WHERE t.reunion_id = r.id)::int AS nb_taches,
      (SELECT count(*) FROM reunion_reprises x WHERE x.reunion_id = r.id)::int AS nb_reprises,
      (SELECT count(*) FROM reunion_participants p WHERE p.reunion_id = r.id AND p.present)::int AS nb_presents
    FROM reunions r LEFT JOIN utilisateurs u ON u.id = r.auteur_id WHERE r.chantier_id = $1 AND ($2 OR r.statut = 'diffuse') ORDER BY r.numero DESC`,
  [c.id, !req.ctx.equipeRestreinte])).rows;
  const ouvertes = (await q(`SELECT count(*)::int AS n, count(*) FILTER (WHERE echeance < current_date)::int AS retard FROM taches
    WHERE chantier_id = $1 AND statut = ANY($2) AND ($3::uuid IS NULL OR equipe_id = $3)`, [c.id, OUVERTES, req.ctx.equipeRestreinte])).rows[0];
  res.json({ reunions: rows, taches_ouvertes: ouvertes.n, taches_retard: ouvertes.retard,
    peut_creer: !req.ctx.equipeRestreinte && can(req.ctx, 'pv', 'ajouter') });
}));

pvRouter.post('/chantiers/:id/reunions', need('pv', 'ajouter'), wrap(async (req, res) => {
  if (req.ctx.equipeRestreinte) throw forbidden('Seule l\'équipe SOFAP rédige les PV.');
  const c = await chantierAccessible(req.ctx, req.params.id);
  const b = req.body || {};
  const jour = date(b.date_reunion) || new Date().toISOString().slice(0, 10);
  const id = await tx(async (cl) => {
    await cl.query('SELECT id FROM chantiers WHERE id = $1 FOR UPDATE', [c.id]);
    const n = (await cl.query('SELECT COALESCE(max(numero), 0) + 1 AS n FROM reunions WHERE chantier_id = $1', [c.id])).rows[0].n;
    const prec = (await cl.query('SELECT * FROM reunions WHERE chantier_id = $1 ORDER BY numero DESC LIMIT 1', [c.id])).rows[0];
    const r = (await cl.query(`INSERT INTO reunions (chantier_id, numero, date_reunion, heure, lieu, objet, ordre_du_jour, auteur_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [c.id, n, jour, str(b.heure, 10) ?? prec?.heure ?? null, str(b.lieu, 200) ?? prec?.lieu ?? 'Sur chantier', str(b.objet, 200) ?? prec?.objet ?? 'Réunion de chantier hebdomadaire',
        str(b.ordre_du_jour, 4000) ?? prec?.ordre_du_jour ?? null, req.ctx.id])).rows[0];
    // Participants : ceux du PV précédent, sinon le chef de chantier et les responsables des équipes présentes
    if (prec) await cl.query(`INSERT INTO reunion_participants (reunion_id, nom, qualite, equipe_id, present, ordre)
      SELECT $1, nom, qualite, equipe_id, true, ordre FROM reunion_participants WHERE reunion_id = $2`, [r.id, prec.id]);
    else {
      let ordre = 0;
      if (c.chef_id) await cl.query(`INSERT INTO reunion_participants (reunion_id, nom, qualite, ordre, equipe_id) SELECT $1, u.nom, 'Chef de chantier', 0, (SELECT id FROM equipes WHERE interne) FROM utilisateurs u WHERE u.id = $2`, [r.id, c.chef_id]);
      if (c.maitre_ouvrage) await cl.query(`INSERT INTO reunion_participants (reunion_id, nom, qualite, ordre) VALUES ($1, $2, 'Maître d''ouvrage', 1)`, [r.id, c.maitre_ouvrage]);
      for (const e of (await cl.query(`SELECT e.id, e.nom, e.responsable FROM chantier_equipes ce JOIN equipes e ON e.id = ce.equipe_id WHERE ce.chantier_id = $1 AND NOT e.interne ORDER BY e.nom`, [c.id])).rows)
        await cl.query('INSERT INTO reunion_participants (reunion_id, nom, qualite, equipe_id, ordre) VALUES ($1,$2,$3,$4,$5)', [r.id, e.responsable || e.nom, e.nom, e.id, 2 + ordre++]);
    }
    // Reprise : toutes les tâches encore ouvertes du chantier
    await cl.query(`INSERT INTO reunion_reprises (reunion_id, tache_id) SELECT $1, id FROM taches WHERE chantier_id = $2 AND statut = ANY($3)`, [r.id, c.id, OUVERTES]);
    return r.id;
  });
  await journaliser(req.ctx, { action: 'creation', entite: 'reunion', entiteId: id, libelle: `PV de réunion du ${jj(jour)} commencé (${c.nom})` });
  res.status(201).json({ id });
}));

async function lireReunion(ctx, r) {
  const c = (await q('SELECT id, code, nom, ville, maitre_ouvrage, adresse FROM chantiers WHERE id = $1', [r.chantier_id])).rows[0];
  const participants = (await q(`SELECT p.*, e.nom AS equipe_nom FROM reunion_participants p LEFT JOIN equipes e ON e.id = p.equipe_id WHERE reunion_id = $1 ORDER BY ordre, nom`, [r.id])).rows;
  const COLS = `t.id, t.numero, t.titre, t.description, t.equipe_id, t.echeance, t.statut, t.avancement::float, t.terminee_le, t.maj_le,
    e.nom AS equipe_nom, e.couleur AS equipe_couleur, t.statut = ANY('{a_faire,en_cours}') AND t.echeance < current_date AS en_retard,
    (SELECT count(*) FROM tache_suivis s WHERE s.tache_id = t.id)::int AS nb_suivis,
    (SELECT s.commentaire FROM tache_suivis s WHERE s.tache_id = t.id AND s.commentaire IS NOT NULL ORDER BY s.cree_le DESC LIMIT 1) AS dernier_commentaire,
    (SELECT pr.numero FROM reunions pr WHERE pr.id = t.reunion_id) AS pv_numero`;
  const taches = (await q(`SELECT ${COLS} FROM taches t LEFT JOIN equipes e ON e.id = t.equipe_id WHERE t.reunion_id = $1 ORDER BY t.numero`, [r.id])).rows;
  const reprises = (await q(`SELECT ${COLS}, x.avancement::float AS avancement_pv, x.statut AS statut_pv, x.commentaire AS commentaire_pv
    FROM reunion_reprises x JOIN taches t ON t.id = x.tache_id LEFT JOIN equipes e ON e.id = t.equipe_id WHERE x.reunion_id = $1 ORDER BY t.numero`, [r.id])).rows
    // État au moment du PV une fois diffusé ; état courant tant qu'il est en rédaction
    .map((t) => (r.statut === 'diffuse' && t.statut_pv ? { ...t, avancement: t.avancement_pv, statut: t.statut_pv, dernier_commentaire: t.commentaire_pv } : t));
  return { ...r, chantier: c, participants, taches, reprises, peut_rediger: peutRediger(ctx, r), peut_diffuser: !ctx.equipeRestreinte && r.statut === 'brouillon' && can(ctx, 'pv', 'valider'),
    peut_supprimer: !ctx.equipeRestreinte && r.statut === 'brouillon' && (can(ctx, 'pv', 'supprimer') || r.auteur_id === ctx.id) };
}

pvRouter.get('/reunions/:id', wrap(async (req, res) => {
  const r = await reunionAccessible(req.ctx, req.params.id);
  res.json(await lireReunion(req.ctx, r));
}));

pvRouter.put('/reunions/:id', wrap(async (req, res) => {
  const r = await reunionAccessible(req.ctx, req.params.id);
  if (!peutRediger(req.ctx, r)) throw forbidden('Ce PV ne peut plus être modifié.');
  const b = req.body || {};
  const v = (k, max) => (Object.prototype.hasOwnProperty.call(b, k) ? str(b[k], max) : r[k]);
  const d = (k) => (Object.prototype.hasOwnProperty.call(b, k) ? date(b[k]) : r[k]);
  const jour = d('date_reunion'); if (!jour) throw bad('Indiquez la date de la réunion.');
  let participants = null;
  if (b.participants !== undefined) {
    if (!Array.isArray(b.participants) || b.participants.length > 60) throw bad('Liste de participants invalide.');
    participants = b.participants.map((p, i) => {
      const nom = str(p.nom, 120); if (!nom) throw bad('Chaque participant doit avoir un nom.');
      if (p.equipe_id && !isUuid(p.equipe_id)) throw bad('Équipe invalide.');
      return { nom, qualite: str(p.qualite, 120), equipe_id: p.equipe_id || null, present: p.present !== false, ordre: i };
    });
  }
  await tx(async (cl) => {
    await cl.query(`UPDATE reunions SET date_reunion=$2, heure=$3, lieu=$4, objet=$5, ordre_du_jour=$6, observations=$7, prochaine_reunion=$8 WHERE id=$1`,
      [r.id, jour, v('heure', 10), v('lieu', 200), v('objet', 200), v('ordre_du_jour', 4000), v('observations', 6000), d('prochaine_reunion')]);
    if (participants) {
      await cl.query('DELETE FROM reunion_participants WHERE reunion_id = $1', [r.id]);
      for (const p of participants)
        await cl.query('INSERT INTO reunion_participants (reunion_id, nom, qualite, equipe_id, present, ordre) VALUES ($1,$2,$3,$4,$5,$6)', [r.id, p.nom, p.qualite, p.equipe_id, p.present, p.ordre]);
    }
  });
  if (r.statut === 'diffuse') await journaliser(req.ctx, { action: 'modification', entite: 'reunion', entiteId: r.id, libelle: `PV n° ${r.numero} modifié après diffusion` });
  res.json({ ok: true });
}));

pvRouter.delete('/reunions/:id', wrap(async (req, res) => {
  const r = await reunionAccessible(req.ctx, req.params.id);
  if (r.statut !== 'brouillon') throw bad('Un PV diffusé ne peut pas être supprimé.');
  if (req.ctx.equipeRestreinte || !(can(req.ctx, 'pv', 'supprimer') || r.auteur_id === req.ctx.id)) throw forbidden();
  if ((await q('SELECT 1 FROM tache_suivis s JOIN taches t ON t.id = s.tache_id WHERE t.reunion_id = $1 LIMIT 1', [r.id])).rowCount)
    throw bad('Des tâches de ce PV ont déjà un suivi : il ne peut plus être supprimé.');
  await tx(async (cl) => {
    await cl.query('DELETE FROM taches WHERE reunion_id = $1', [r.id]);
    await cl.query('DELETE FROM reunions WHERE id = $1', [r.id]);
  });
  await journaliser(req.ctx, { action: 'suppression', entite: 'reunion', entiteId: r.id, libelle: `Brouillon du PV n° ${r.numero} supprimé` });
  res.json({ ok: true });
}));

// Retirer une tâche reprise du PV (brouillon) — elle reste ouverte et sera reprise au PV suivant
pvRouter.delete('/reunions/:id/reprises/:tid', wrap(async (req, res) => {
  const r = await reunionAccessible(req.ctx, req.params.id);
  if (!peutRediger(req.ctx, r) || r.statut !== 'brouillon') throw forbidden();
  await q('DELETE FROM reunion_reprises WHERE reunion_id = $1 AND tache_id = $2', [r.id, req.params.tid]);
  res.json({ ok: true });
}));

pvRouter.post('/reunions/:id/diffuser', need('pv', 'valider'), wrap(async (req, res) => {
  const r = await reunionAccessible(req.ctx, req.params.id);
  if (req.ctx.equipeRestreinte) throw forbidden();
  if (r.statut !== 'brouillon') throw bad('Ce PV est déjà diffusé.');
  const out = await tx(async (cl) => {
    await cl.query('SELECT id FROM reunions WHERE id = $1 FOR UPDATE', [r.id]);
    // Tâches ouvertes apparues depuis le début de la rédaction (hors celles décidées dans ce PV)
    await cl.query(`INSERT INTO reunion_reprises (reunion_id, tache_id) SELECT $1, id FROM taches
      WHERE chantier_id = $2 AND statut = ANY($3) AND reunion_id IS DISTINCT FROM $1 ON CONFLICT DO NOTHING`, [r.id, r.chantier_id, OUVERTES]);
    // État des tâches reprises figé au moment de la diffusion
    await cl.query(`UPDATE reunion_reprises x SET avancement = t.avancement, statut = t.statut,
        commentaire = (SELECT s.commentaire FROM tache_suivis s WHERE s.tache_id = t.id AND s.commentaire IS NOT NULL ORDER BY s.cree_le DESC LIMIT 1)
      FROM taches t WHERE t.id = x.tache_id AND x.reunion_id = $1`, [r.id]);
    await cl.query(`UPDATE reunions SET statut = 'diffuse', diffuse_le = now() WHERE id = $1`, [r.id]);
    const n = (await cl.query(`SELECT (SELECT count(*) FROM taches WHERE reunion_id = $1)::int AS taches, (SELECT count(*) FROM reunion_reprises WHERE reunion_id = $1)::int AS reprises,
      (SELECT count(*) FROM reunion_participants WHERE reunion_id = $1 AND present)::int AS presents`, [r.id])).rows[0];
    const resume = { numero: r.numero, date: r.date_reunion, objet: r.objet, ...n };
    const mid = await publier(cl, { chantierId: r.chantier_id, salon: 'pv', auteurId: req.ctx.id, texte: `PV n° ${r.numero} — réunion du ${jj(r.date_reunion)}`,
      objetType: 'reunion', objetId: r.id, resume });
    await cl.query('UPDATE reunions SET message_id = $2 WHERE id = $1', [r.id, mid]);
    return resume;
  });
  await journaliser(req.ctx, { action: 'validation', entite: 'reunion', entiteId: r.id, libelle: `PV n° ${r.numero} diffusé (${out.taches} tâche(s) nouvelle(s), ${out.reprises} reprise(s))` });
  res.json({ ok: true });
}));

// ---------------------------------------------------------------- Tâches
function lireTache(b, avant = {}) {
  const has = (k) => Object.prototype.hasOwnProperty.call(b, k);
  const titre = has('titre') ? str(b.titre, 200) : avant.titre;
  if (!titre) throw bad('Indiquez la tâche à réaliser.');
  const statut = has('statut') ? String(b.statut) : (avant.statut || 'a_faire');
  if (!STATUTS_TACHE[statut]) throw bad('Statut invalide.');
  return { titre, description: has('description') ? str(b.description, 2000) : avant.description ?? null,
    echeance: has('echeance') ? date(b.echeance, 'Échéance invalide.') : avant.echeance ?? null, equipe_id: has('equipe_id') ? (b.equipe_id || null) : avant.equipe_id ?? null, statut };
}

pvRouter.post('/reunions/:id/taches', wrap(async (req, res) => {
  const r = await reunionAccessible(req.ctx, req.params.id);
  if (!peutRediger(req.ctx, r)) throw forbidden('Ce PV ne peut plus être modifié.');
  const t = lireTache(req.body || {});
  t.equipe_id = await equipeDuChantier(r.chantier_id, t.equipe_id);
  const id = await tx(async (cl) => {
    await cl.query('SELECT id FROM chantiers WHERE id = $1 FOR UPDATE', [r.chantier_id]);
    const n = (await cl.query('SELECT COALESCE(max(numero), 0) + 1 AS n FROM taches WHERE chantier_id = $1', [r.chantier_id])).rows[0].n;
    return (await cl.query(`INSERT INTO taches (chantier_id, reunion_id, numero, titre, description, equipe_id, echeance, auteur_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [r.chantier_id, r.id, n, t.titre, t.description, t.equipe_id, t.echeance, req.ctx.id])).rows[0].id;
  });
  res.status(201).json({ id });
}));

pvRouter.put('/taches/:id', wrap(async (req, res) => {
  const avant = await tacheAccessible(req.ctx, req.params.id);
  if (req.ctx.equipeRestreinte || !can(req.ctx, 'pv', 'ajouter')) throw forbidden('Seule l\'équipe SOFAP modifie une tâche ; ajoutez plutôt un suivi.');
  const t = lireTache(req.body || {}, avant);
  t.equipe_id = await equipeDuChantier(avant.chantier_id, t.equipe_id);
  await q(`UPDATE taches SET titre=$2, description=$3, equipe_id=$4, echeance=$5, statut=$6, maj_le=now(),
      terminee_le = CASE WHEN $6 = 'terminee' THEN COALESCE(terminee_le, current_date) ELSE NULL END WHERE id=$1`,
  [avant.id, t.titre, t.description, t.equipe_id, t.echeance, t.statut]);
  if (avant.statut !== t.statut) await journaliser(req.ctx, { action: 'modification', entite: 'tache', entiteId: avant.id, libelle: `Tâche T${avant.numero} : ${STATUTS_TACHE[avant.statut]} → ${STATUTS_TACHE[t.statut]}` });
  res.json({ ok: true });
}));

pvRouter.delete('/taches/:id', wrap(async (req, res) => {
  const t = await tacheAccessible(req.ctx, req.params.id);
  if (req.ctx.equipeRestreinte || !can(req.ctx, 'pv', 'ajouter')) throw forbidden();
  if (t.pv_statut !== 'brouillon') throw bad('Cette tâche figure dans un PV diffusé : passez-la plutôt en « Annulée ».');
  if ((await q('SELECT 1 FROM tache_suivis WHERE tache_id = $1', [t.id])).rowCount) throw bad('Cette tâche a déjà un suivi : passez-la plutôt en « Annulée ».');
  await q('DELETE FROM taches WHERE id = $1', [t.id]);
  res.json({ ok: true });
}));

pvRouter.get('/chantiers/:id/taches', need('pv', 'voir'), wrap(async (req, res) => {
  const c = await chantierAccessible(req.ctx, req.params.id);
  const equipe = req.ctx.equipeRestreinte || (isUuid(req.query.equipe) ? req.query.equipe : null);
  const toutes = req.query.filtre === 'toutes';
  const rows = (await q(`SELECT t.id, t.numero, t.titre, t.description, t.equipe_id, t.echeance, t.statut, t.avancement::float, t.terminee_le, t.maj_le,
      e.nom AS equipe_nom, e.couleur AS equipe_couleur, r.numero AS pv_numero, t.statut = ANY($3) AND t.echeance < current_date AS en_retard,
      (SELECT count(*) FROM tache_suivis s WHERE s.tache_id = t.id)::int AS nb_suivis,
      (SELECT count(*) FROM tache_suivis s JOIN pieces_jointes pj ON pj.message_id = s.message_id WHERE s.tache_id = t.id)::int AS nb_photos
    FROM taches t LEFT JOIN equipes e ON e.id = t.equipe_id LEFT JOIN reunions r ON r.id = t.reunion_id
    WHERE t.chantier_id = $1 AND ($2::uuid IS NULL OR t.equipe_id = $2) AND ($4 OR t.statut = ANY($3)) AND (r.statut IS DISTINCT FROM 'brouillon' OR $5)
    ORDER BY (t.statut = ANY($3)) DESC, t.echeance NULLS LAST, t.numero`, [c.id, equipe, OUVERTES, toutes, !req.ctx.equipeRestreinte])).rows;
  res.json(rows);
}));

pvRouter.get('/taches/:id', wrap(async (req, res) => {
  const t = await tacheAccessible(req.ctx, req.params.id);
  const suivis = (await q(`SELECT s.*, u.nom AS auteur_nom FROM tache_suivis s LEFT JOIN utilisateurs u ON u.id = s.auteur_id WHERE s.tache_id = $1 ORDER BY s.cree_le DESC`, [t.id])).rows;
  const ids = suivis.map((s) => s.message_id).filter(Boolean);
  const msgs = ids.length ? await lireMessages(req.ctx, 'm.id = ANY($1)', [ids], 200) : [];
  const parId = new Map(msgs.map((m) => [m.id, m.fichiers]));
  res.json({ ...t, avancement: Number(t.avancement), suivis: suivis.map((s) => ({ ...s, avancement: Number(s.avancement), fichiers: parId.get(s.message_id) || [] })),
    peut_suivre: can(req.ctx, 'pv', 'ajouter') && t.statut !== 'annulee' && t.pv_statut !== 'brouillon' && (!req.ctx.equipeRestreinte || t.equipe_id === req.ctx.equipeRestreinte),
    peut_modifier: !req.ctx.equipeRestreinte && can(req.ctx, 'pv', 'ajouter') });
}));

// Suivi : avancement, commentaire et photos ; publié dans le salon PV (et visible par l'équipe concernée)
pvRouter.post('/taches/:id/suivis', need('pv', 'ajouter'), avecFichiers('fichiers', 8), wrap(async (req, res) => {
  const files = req.files || [];
  try {
    const t = await tacheAccessible(req.ctx, req.params.id);
    if (req.ctx.equipeRestreinte && t.equipe_id !== req.ctx.equipeRestreinte) throw forbidden('Cette tâche n\'est pas confiée à votre équipe.');
    if (t.statut === 'annulee') throw bad('Cette tâche est annulée.');
    if (t.pv_statut === 'brouillon') throw bad('Le PV de cette tâche n\'est pas encore diffusé.');
    const b = req.body || {};
    const avancement = b.avancement === undefined || b.avancement === '' ? Number(t.avancement) : Number(b.avancement);
    if (!Number.isFinite(avancement) || avancement < 0 || avancement > 100) throw bad('L\'avancement doit être entre 0 et 100 %.');
    let statut = b.statut ? String(b.statut) : (avancement >= 100 ? 'terminee' : avancement > 0 ? 'en_cours' : t.statut);
    if (!['a_faire', 'en_cours', 'terminee'].includes(statut)) throw bad('Statut invalide.');
    if (statut === 'terminee' && avancement < 100 && b.statut !== 'terminee') statut = 'en_cours';
    const fin = statut === 'terminee' ? 100 : avancement;
    const commentaire = str(b.commentaire, 2000);
    if (!commentaire && !files.length && fin === Number(t.avancement) && statut === t.statut) throw bad('Indiquez l\'avancement, un commentaire ou une photo.');
    const id = await tx(async (cl) => {
      const resume = { numero: t.numero, titre: t.titre, avancement: fin, avant: Number(t.avancement), statut, equipe: t.equipe_nom, echeance: t.echeance };
      const mid = await publier(cl, { chantierId: t.chantier_id, salon: 'pv', auteurId: req.ctx.id, texte: commentaire, objetType: 'tache', objetId: t.id, resume, fichiers: files, equipeId: t.equipe_id });
      const s = (await cl.query('INSERT INTO tache_suivis (tache_id, avancement, statut, commentaire, message_id, auteur_id) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id',
        [t.id, fin, statut, commentaire, mid, req.ctx.id])).rows[0];
      await cl.query(`UPDATE taches SET avancement = $2, statut = $3, maj_le = now(), terminee_le = CASE WHEN $3 = 'terminee' THEN COALESCE(terminee_le, current_date) ELSE NULL END WHERE id = $1`,
        [t.id, fin, statut]);
      return s.id;
    });
    res.status(201).json({ id });
  } catch (e) { supprimerFichiers(files); throw e; }
}));

// Suppression d'un suivi (mauvaise photo, mauvais avancement) : par son auteur dans les 24 h, sinon par la direction (pv · supprimer).
// L'avancement et le statut de la tâche reviennent au suivi précédent ; le message et ses photos sont retirés du salon.
pvRouter.delete('/suivis/:id', need('pv', 'voir'), wrap(async (req, res) => {
  if (!isUuid(req.params.id)) throw notFound();
  const sv = (await q('SELECT * FROM tache_suivis WHERE id = $1', [req.params.id])).rows[0]; if (!sv) throw notFound();
  const t = await tacheAccessible(req.ctx, sv.tache_id);
  if (req.ctx.equipeRestreinte && t.equipe_id !== req.ctx.equipeRestreinte) throw notFound();
  const recent = sv.auteur_id === req.ctx.id && Date.now() - new Date(sv.cree_le) < 24 * 3600_000;
  if (!recent && !can(req.ctx, 'pv', 'supprimer')) throw forbidden('Seule la direction peut supprimer ce suivi.');
  const pj = sv.message_id ? (await q('SELECT fichier FROM pieces_jointes WHERE message_id = $1', [sv.message_id])).rows : [];
  await tx(async (cl) => {
    await cl.query('DELETE FROM tache_suivis WHERE id = $1', [sv.id]);
    if (sv.message_id) {
      await cl.query('UPDATE messages SET supprime_le = now() WHERE id = $1', [sv.message_id]);
      await cl.query('DELETE FROM pieces_jointes WHERE message_id = $1', [sv.message_id]);
    }
    const prec = (await cl.query('SELECT avancement, statut FROM tache_suivis WHERE tache_id = $1 ORDER BY cree_le DESC LIMIT 1', [t.id])).rows[0];
    const avancement = prec ? prec.avancement : 0, statut = prec ? prec.statut : 'a_faire';
    if (t.statut !== 'annulee')
      await cl.query(`UPDATE taches SET avancement = $2, statut = $3, maj_le = now(), terminee_le = CASE WHEN $3 = 'terminee' THEN terminee_le ELSE NULL END WHERE id = $1`, [t.id, avancement, statut]);
  });
  supprimerFichiers(pj);
  await journaliser(req.ctx, { action: 'suppression', entite: 'tache', entiteId: t.id, libelle: `Suivi supprimé sur la tâche « ${t.titre} »` });
  res.json({ ok: true });
}));

// ---------------------------------------------------------------- PDF du PV
const require = createRequire(import.meta.url);
const PdfPrinter = require('pdfmake');
const vfs = require('pdfmake/build/vfs_fonts');
const police = (n) => Buffer.from((vfs.pdfMake ? vfs.pdfMake.vfs : vfs)[n], 'base64');
const printer = new PdfPrinter({ Roboto: { normal: police('Roboto-Regular.ttf'), bold: police('Roboto-Medium.ttf'), italics: police('Roboto-Italic.ttf'), bolditalics: police('Roboto-MediumItalic.ttf') } });
const LOGO = 'data:image/png;base64,' + fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'assets', 'sofap-logo-h.png')).toString('base64');
const OR = '#B67638', NOIR = '#111111', GRIS = '#5F5C57', TRAIT = '#E4E1DA';
function enPdf(def) {
  return new Promise((resolve, reject) => {
    const doc = printer.createPdfKitDocument(def); const parts = [];
    doc.on('data', (c) => parts.push(c)); doc.on('end', () => resolve(Buffer.concat(parts))); doc.on('error', reject); doc.end();
  });
}

pvRouter.get('/reunions/:id/pdf', wrap(async (req, res) => {
  const r = await lireReunion(req.ctx, await reunionAccessible(req.ctx, req.params.id));
  const soc = (await q('SELECT * FROM parametres_societe WHERE id = 1')).rows[0] || {};
  const h = (t, align = 'left') => ({ text: t, bold: true, color: '#FFFFFF', fillColor: NOIR, fontSize: 7.5, alignment: align });
  const lay = { hLineWidth: (i) => (i === 0 ? 0 : 0.5), vLineWidth: () => 0, hLineColor: () => TRAIT, paddingTop: () => 4, paddingBottom: () => 4 };
  const titre = (t) => ({ text: t.toUpperCase(), bold: true, color: OR, fontSize: 9.5, margin: [0, 14, 0, 6] });
  const etat = (t) => (t.statut === 'terminee' ? 'Terminée' : t.statut === 'annulee' ? 'Annulée' : `${Math.round(t.avancement)} %${t.en_retard ? ' · en retard' : ''}`);
  const presents = r.participants.filter((p) => p.present), absents = r.participants.filter((p) => !p.present);
  const tableParticipants = { table: { headerRows: 1, widths: ['*', '*', 60], body: [[h('Nom'), h('Qualité / organisme'), h('Présence', 'center')],
    ...r.participants.map((p) => [p.nom, p.qualite || p.equipe_nom || '', { text: p.present ? 'Présent' : 'Absent', alignment: 'center', color: p.present ? NOIR : GRIS }])] }, layout: lay };
  const tableReprises = r.reprises.length ? { table: { headerRows: 1, widths: [28, '*', 90, 52, 62], body: [[h('N°'), h('Tâche et observations'), h('Équipe'), h('Échéance'), h('État', 'right')],
    ...r.reprises.map((t) => [`T${t.numero}`, { stack: [{ text: t.titre, bold: true }, t.dernier_commentaire ? { text: t.dernier_commentaire, color: GRIS, fontSize: 8 } : ''] },
      t.equipe_nom || '—', t.echeance ? jj(t.echeance) : '—', { text: etat(t), alignment: 'right', bold: true, color: t.en_retard ? '#B42318' : NOIR }])] }, layout: lay }
    : { text: 'Aucune tâche en cours à reprendre.', color: GRIS, italics: true };
  const tableTaches = r.taches.length ? { table: { headerRows: 1, widths: [28, '*', 90, 52], body: [[h('N°'), h('Décision / tâche à réaliser'), h('Équipe chargée'), h('Échéance')],
    ...r.taches.map((t) => [`T${t.numero}`, { stack: [{ text: t.titre, bold: true }, t.description ? { text: t.description, color: GRIS, fontSize: 8 } : ''] }, t.equipe_nom || '—', t.echeance ? jj(t.echeance) : '—'])] }, layout: lay }
    : { text: 'Aucune nouvelle tâche.', color: GRIS, italics: true };
  const def = {
    pageSize: 'A4', pageMargins: [40, 40, 40, 50], defaultStyle: { font: 'Roboto', fontSize: 9, color: NOIR },
    footer: (page, pages) => ({ margin: [40, 12, 40, 0], columns: [
      { text: [soc.raison_sociale, soc.rc && 'RC ' + soc.rc, soc.ice && 'ICE ' + soc.ice, soc.telephone && 'Tél. ' + soc.telephone].filter(Boolean).join(' · '), fontSize: 7, color: GRIS },
      { text: `PV n° ${r.numero} — page ${page} / ${pages}`, alignment: 'right', fontSize: 7, color: GRIS, width: 120 }] }),
    content: [
      { columns: [{ image: LOGO, width: 150 }, { width: '*', alignment: 'right', stack: [
        { text: 'PROCÈS-VERBAL DE RÉUNION', fontSize: 15, bold: true },
        { text: `N° ${r.numero} — ${jj(r.date_reunion)}${r.heure ? ' à ' + r.heure : ''}`, color: OR, bold: true, fontSize: 11 },
        { text: r.statut === 'brouillon' ? 'Projet de PV — document de travail' : `Diffusé le ${jj(new Date(r.diffuse_le).toISOString().slice(0, 10))}`, color: GRIS, italics: r.statut === 'brouillon' },
      ] }] },
      { canvas: [{ type: 'rect', x: 0, y: 6, w: 515, h: 2, color: OR }], margin: [0, 0, 0, 10] },
      { columns: [
        { stack: [{ text: 'CHANTIER', fontSize: 7, color: GRIS, bold: true }, { text: `${r.chantier.nom} (${r.chantier.code})`, bold: true, fontSize: 10 }, r.chantier.ville ? { text: r.chantier.ville, color: GRIS } : ''] },
        { stack: [{ text: 'MAÎTRE D\'OUVRAGE', fontSize: 7, color: GRIS, bold: true }, { text: r.chantier.maitre_ouvrage || '—', bold: true, fontSize: 10 }] },
        { stack: [{ text: 'LIEU', fontSize: 7, color: GRIS, bold: true }, { text: r.lieu || '—', bold: true, fontSize: 10 }] },
      ] },
      r.objet ? { text: [{ text: 'Objet : ', bold: true }, r.objet], margin: [0, 10, 0, 0] } : '',
      titre(`Participants (${presents.length} présent${presents.length > 1 ? 's' : ''}${absents.length ? `, ${absents.length} absent${absents.length > 1 ? 's' : ''}` : ''})`), tableParticipants,
      ...(r.ordre_du_jour ? [titre('Ordre du jour'), { text: r.ordre_du_jour }] : []),
      titre('1. Suivi des tâches en cours'), tableReprises,
      titre('2. Décisions et nouvelles tâches'), tableTaches,
      ...(r.observations ? [titre('3. Observations'), { text: r.observations }] : []),
      r.prochaine_reunion ? { text: [{ text: 'Prochaine réunion : ', bold: true }, jj(r.prochaine_reunion)], margin: [0, 14, 0, 0] } : '',
      { columns: [{ text: 'Établi par SOFAP', bold: true }, { text: 'Visa du maître d\'ouvrage', bold: true, alignment: 'right' }], margin: [0, 30, 0, 50], unbreakable: true },
    ],
  };
  const pdf = await enPdf(def);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(`PV-${r.numero}-${r.chantier.nom}.pdf`)}`);
  res.send(pdf);
}));


