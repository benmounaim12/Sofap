// Lot 2 : ouvriers, pointage, paie, gasoil, échéances
import { Router } from 'express';
import { q, tx } from '../db.js';
import { wrap, bad, notFound, forbidden, str, isUuid, isDate, money, round2 } from '../util.js';
import { need, can, chantierAccessible, filtreChantiers, voitChantier, equipeDemandee, equipeInterneId } from '../perms.js';
import { upload, supprimerFichiers, nomFichier } from '../uploads.js';
import { publier, majResume } from '../fil.js';
import { journaliser, dhs, jj } from '../audit.js';
import { posteDuChantier } from './achats.js';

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
  const { tarif_jour, tarif_heure, salaire_mensuel, forfait, ...reste } = o; return reste;   // eslint-disable-line no-unused-vars
}

terrainRouter.get('/chantiers/:id/ouvriers', need('pointage', 'voir'), wrap(async (req, res) => {
  const c = await chantierAccessible(req.ctx, req.params.id);
  const equipe = req.ctx.equipeRestreinte || (req.query.equipe ? await equipeDemandee(req.ctx, req.query.equipe, c.id) : null);
  const rows = (await q(`SELECT o.*, e.nom AS equipe_nom, tp.libelle AS type_paie_libelle, tp.base AS type_paie_base,
      (SELECT count(*)::int FROM avances a WHERE a.ouvrier_id = o.id AND a.paie_id IS NULL) AS nb_avances,
      (SELECT count(*)::int FROM pointage_lignes pl WHERE pl.ouvrier_id = o.id) AS nb_pointages FROM ouvriers o JOIN equipes e ON e.id = o.equipe_id LEFT JOIN types_paie tp ON tp.id = o.type_paie_id
    WHERE o.chantier_id = $1 AND (o.actif OR $2) AND ($3::uuid IS NULL OR o.equipe_id = $3) ORDER BY o.actif DESC, e.interne DESC, o.metier NULLS LAST, o.nom`, [c.id, req.query.tous === '1', equipe])).rows;
  res.json(rows.map((o) => vueOuvrier(req.ctx, o)));
}));

async function lireOuvrier(ctx, b, avant = {}) {
  const nom = str(b.nom, 120) ?? avant.nom;
  if (!nom) throw bad('Indiquez le nom de l\'ouvrier.');
  const garde = (k, n) => (b[k] !== undefined ? str(b[k], n) : avant[k] ?? null);
  const cin = b.cin !== undefined ? (str(b.cin, 20) || '').toUpperCase().replace(/\s+/g, '') || null : avant.cin ?? null;
  if (cin && !/^[A-Z]{1,2}\d{3,8}$/.test(cin)) throw bad('N° de CIN invalide (ex. AB123456).');
  const o = { nom, prenom: garde('prenom', 80), cin, telephone: garde('telephone', 40), metier: garde('metier', 60),
    type_paie_id: avant.type_paie_id ?? null, tarif_jour: avant.tarif_jour ?? 0, tarif_heure: avant.tarif_heure ?? 0,
    salaire_mensuel: avant.salaire_mensuel ?? 0, forfait: avant.forfait ?? 0, actif: b.actif === undefined ? (avant.actif ?? true) : !!b.actif };
  if (b.type_paie_id !== undefined && b.type_paie_id !== '' && b.type_paie_id !== o.type_paie_id) {
    if (!isUuid(b.type_paie_id) || !(await q('SELECT 1 FROM types_paie WHERE id = $1 AND actif', [b.type_paie_id])).rowCount) throw bad('Type de paie inconnu.');
    o.type_paie_id = b.type_paie_id;
  }
  if (!o.type_paie_id) o.type_paie_id = (await q(`SELECT id FROM types_paie WHERE base = 'jour' AND actif ORDER BY ordre LIMIT 1`)).rows[0]?.id ?? null;
  if (can(ctx, 'pointage', 'montants')) {
    for (const k of ['tarif_jour', 'tarif_heure', 'salaire_mensuel', 'forfait']) if (b[k] !== undefined && b[k] !== '') {
      const n = money(b[k]); if (!Number.isFinite(n) || n < 0) throw bad('Montant invalide.'); o[k] = n;
    }
  }
  return o;
}
terrainRouter.post('/chantiers/:id/ouvriers', need('pointage', 'ajouter'), wrap(async (req, res) => {
  const c = await chantierAccessible(req.ctx, req.params.id);
  const b = { ...(req.body || {}) };
  if (!b.type_paie_id && c.regle_pointage === 'heure') b.type_paie_id = (await q(`SELECT id FROM types_paie WHERE base = 'heure' AND actif ORDER BY ordre LIMIT 1`)).rows[0]?.id;
  const o = await lireOuvrier(req.ctx, b);
  const equipe = await equipeDemandee(req.ctx, req.body?.equipe_id, c.id);
  const r = (await q(`INSERT INTO ouvriers (nom, prenom, cin, telephone, metier, chantier_id, tarif_jour, tarif_heure, equipe_id, type_paie_id, salaire_mensuel, forfait)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
    [o.nom, o.prenom, o.cin, o.telephone, o.metier, c.id, o.tarif_jour, o.tarif_heure, equipe, o.type_paie_id, o.salaire_mensuel, o.forfait])).rows[0];
  await journaliser(req.ctx, { action: 'creation', entite: 'ouvrier', entiteId: r.id, libelle: `Ouvrier ${o.nom} ajouté au chantier ${c.nom}` });
  res.status(201).json(vueOuvrier(req.ctx, r));
}));
terrainRouter.put('/ouvriers/:id', need('pointage', 'ajouter'), wrap(async (req, res) => {
  if (!isUuid(req.params.id)) throw notFound();
  const avant = (await q('SELECT * FROM ouvriers WHERE id = $1', [req.params.id])).rows[0];
  if (!avant || !voitChantier(req.ctx, avant.chantier_id) || (req.ctx.equipeRestreinte && avant.equipe_id !== req.ctx.equipeRestreinte)) throw notFound();
  const o = await lireOuvrier(req.ctx, req.body || {}, avant);
  let chantierId = avant.chantier_id;
  if (req.body?.chantier_id && req.body.chantier_id !== avant.chantier_id) { await chantierAccessible(req.ctx, req.body.chantier_id); chantierId = req.body.chantier_id; }
  await q(`UPDATE ouvriers SET nom=$2, telephone=$3, metier=$4, tarif_jour=$5, tarif_heure=$6, actif=$7, chantier_id=$8,
      prenom=$9, cin=$10, type_paie_id=$11, salaire_mensuel=$12, forfait=$13 WHERE id=$1`,
    [avant.id, o.nom, o.telephone, o.metier, o.tarif_jour, o.tarif_heure, o.actif, chantierId, o.prenom, o.cin, o.type_paie_id, o.salaire_mensuel, o.forfait]);
  if (chantierId !== avant.chantier_id) await q('UPDATE pieces_jointes SET chantier_id = $2 WHERE ouvrier_id = $1', [avant.id, chantierId]);
  if (o.type_paie_id !== avant.type_paie_id || Number(avant.salaire_mensuel) !== o.salaire_mensuel || Number(avant.forfait) !== o.forfait)
    await journaliser(req.ctx, { action: 'modification', entite: 'ouvrier', entiteId: avant.id, libelle: `Paie de ${o.nom} modifiée (type, salaire ou forfait)` });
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
  const n = (await q(`SELECT (SELECT count(*) FROM pointage_lignes WHERE ouvrier_id = $1) + (SELECT count(*) FROM paie_lignes WHERE ouvrier_id = $1)
    + (SELECT count(*) FROM avances WHERE ouvrier_id = $1) + (SELECT count(*) FROM rh_bulletins WHERE ouvrier_id = $1) AS n`, [avant.id])).rows[0].n;
  if (Number(n) > 0) throw bad(`${avant.nom} a déjà été pointé ou a reçu une avance : retirez-le du chantier plutôt que de le supprimer, pour garder son historique.`);
  const docs = (await q('SELECT fichier FROM pieces_jointes WHERE ouvrier_id = $1', [avant.id])).rows;
  await q('DELETE FROM ouvriers WHERE id = $1', [avant.id]);
  supprimerFichiers(docs);
  await journaliser(req.ctx, { action: 'suppression', entite: 'ouvrier', entiteId: avant.id, libelle: `Ouvrier ${avant.nom} supprimé` });
  res.json({ ok: true });
}));

// ============================ Fiche ouvrier ============================
async function ouvrierAccessible(ctx, id) {
  if (!isUuid(id)) throw notFound();
  const o = (await q('SELECT * FROM ouvriers WHERE id = $1', [id])).rows[0];
  if (!o || !voitChantier(ctx, o.chantier_id) || (ctx.equipeRestreinte && o.equipe_id !== ctx.equipeRestreinte)) throw notFound();
  return o;
}
// Fiche : identité, CIN et sa copie, type de paie, avances, historique de présence et de paie
terrainRouter.get('/ouvriers/:id', need('pointage', 'voir'), wrap(async (req, res) => {
  const o = await ouvrierAccessible(req.ctx, req.params.id);
  const montants = can(req.ctx, 'pointage', 'montants');
  const fiche = (await q(`SELECT o.*, e.nom AS equipe_nom, e.interne AS equipe_interne, c.nom AS chantier_nom, tp.libelle AS type_paie_libelle, tp.base AS type_paie_base
    FROM ouvriers o JOIN equipes e ON e.id = o.equipe_id JOIN chantiers c ON c.id = o.chantier_id LEFT JOIN types_paie tp ON tp.id = o.type_paie_id WHERE o.id = $1`, [o.id])).rows[0];
  fiche.documents = (await q('SELECT id, nom, type_mime, taille, cree_le FROM pieces_jointes WHERE ouvrier_id = $1 ORDER BY cree_le', [o.id])).rows;
  fiche.presence = (await q(`SELECT count(*) FILTER (WHERE l.etat = 'present')::int AS presents, count(*) FILTER (WHERE l.etat = 'demi')::int AS demis,
      count(*) FILTER (WHERE l.etat = 'absent')::int AS absents, max(p.jour) FILTER (WHERE l.etat <> 'absent') AS dernier_jour
    FROM pointage_lignes l JOIN pointages p ON p.id = l.pointage_id WHERE l.ouvrier_id = $1`, [o.id])).rows[0];
  if (montants) {
    fiche.avances = (await q(`SELECT a.*, u.nom AS auteur_nom, pa.debut AS paie_debut, pa.fin AS paie_fin FROM avances a
      LEFT JOIN utilisateurs u ON u.id = a.auteur_id LEFT JOIN paies pa ON pa.id = a.paie_id WHERE a.ouvrier_id = $1 ORDER BY a.date_avance DESC, a.cree_le DESC LIMIT 100`, [o.id])).rows;
    fiche.avances_a_deduire = round2(fiche.avances.filter((a) => !a.paie_id).reduce((t, a) => t + Number(a.montant), 0));
    fiche.paies = (await q(`SELECT pa.id, pa.debut, pa.fin, pa.statut, l.jours, l.heures, l.montant, l.forfait, l.avance, l.net, l.type_paie
      FROM paie_lignes l JOIN paies pa ON pa.id = l.paie_id WHERE l.ouvrier_id = $1 ORDER BY pa.debut DESC LIMIT 24`, [o.id])).rows;
  }
  res.json(vueOuvrier(req.ctx, fiche));
}));
// Copie de la CIN (recto/verso) ou autre pièce d'identité : photos ou PDF
terrainRouter.post('/ouvriers/:id/documents', need('pointage', 'ajouter'), avecFichiers('fichiers', 4), wrap(async (req, res) => {
  const files = req.files || [];
  try {
    const o = await ouvrierAccessible(req.ctx, req.params.id);
    if (!files.length) throw bad('Choisissez une photo ou un PDF de la CIN.');
    if (files.some((f) => !/^image\/|application\/pdf/.test(f.mimetype))) throw bad('La copie de la CIN doit être une photo ou un PDF.');
    const n = (await q('SELECT count(*)::int AS n FROM pieces_jointes WHERE ouvrier_id = $1', [o.id])).rows[0].n;
    if (n + files.length > 6) throw bad('6 documents au maximum par ouvrier : supprimez-en un d\'abord.');
    for (const f of files)
      await q('INSERT INTO pieces_jointes (chantier_id, ouvrier_id, nom, type_mime, taille, fichier) VALUES ($1,$2,$3,$4,$5,$6)', [o.chantier_id, o.id, nomFichier(f), f.mimetype, f.size, f.filename]);
    await journaliser(req.ctx, { action: 'modification', entite: 'ouvrier', entiteId: o.id, libelle: `Copie de pièce d'identité ajoutée pour ${o.nom}` });
    res.status(201).json({ ok: true });
  } catch (e) { supprimerFichiers(files); throw e; }
}));
terrainRouter.delete('/ouvriers/:id/documents/:doc', need('pointage', 'ajouter'), wrap(async (req, res) => {
  const o = await ouvrierAccessible(req.ctx, req.params.id);
  if (!isUuid(req.params.doc)) throw notFound();
  const f = (await q('DELETE FROM pieces_jointes WHERE id = $1 AND ouvrier_id = $2 RETURNING fichier', [req.params.doc, o.id])).rows[0];
  if (!f) throw notFound();
  supprimerFichiers([f]);
  await journaliser(req.ctx, { action: 'suppression', entite: 'ouvrier', entiteId: o.id, libelle: `Copie de pièce d'identité supprimée pour ${o.nom}` });
  res.json({ ok: true });
}));

// ---------------- Avances : versées à tout moment, déduites automatiquement à la paie suivante ----------------
terrainRouter.post('/ouvriers/:id/avances', need('pointage', 'montants'), wrap(async (req, res) => {
  const o = await ouvrierAccessible(req.ctx, req.params.id);
  if (!can(req.ctx, 'pointage', 'ajouter')) throw forbidden();
  const b = req.body || {};
  const montant = money(b.montant);
  if (!(montant > 0)) throw bad('Indiquez le montant de l\'avance.');
  const date = b.date_avance || aujourdhui();
  if (!isDate(date) || date > aujourdhui()) throw bad('Date de l\'avance invalide.');
  const r = (await q('INSERT INTO avances (ouvrier_id, chantier_id, date_avance, montant, note, auteur_id) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *',
    [o.id, o.chantier_id, date, montant, str(b.note, 200), req.ctx.id])).rows[0];
  await journaliser(req.ctx, { action: 'creation', entite: 'avance', entiteId: r.id, libelle: `Avance de ${dhs(montant)} à ${o.nom}` });
  res.status(201).json(r);
}));
terrainRouter.delete('/avances/:id', need('pointage', 'montants'), wrap(async (req, res) => {
  if (!isUuid(req.params.id)) throw notFound();
  const a = (await q('SELECT a.*, o.nom FROM avances a JOIN ouvriers o ON o.id = a.ouvrier_id WHERE a.id = $1', [req.params.id])).rows[0];
  if (!a) throw notFound();
  await ouvrierAccessible(req.ctx, a.ouvrier_id);
  if (!can(req.ctx, 'pointage', 'ajouter')) throw forbidden();
  if (a.paie_id) throw bad('Cette avance est déjà déduite d\'une paie : annulez d\'abord la paie.');
  if (a.report_de) throw bad('Ce report vient d\'une paie : annulez la paie pour le supprimer.');
  await q('DELETE FROM avances WHERE id = $1', [a.id]);
  await journaliser(req.ctx, { action: 'suppression', entite: 'avance', entiteId: a.id, libelle: `Avance de ${dhs(a.montant)} à ${a.nom} supprimée` });
  res.json({ ok: true });
}));

// ---------------- Rôles des ouvriers (Paramètres) ----------------
terrainRouter.get('/metiers', need('pointage', 'voir'), wrap(async (req, res) => {
  res.json((await q(`SELECT m.*, (SELECT count(*)::int FROM ouvriers o WHERE o.actif AND lower(o.metier) = lower(m.libelle)) AS nb_ouvriers
    FROM metiers m WHERE m.actif OR $1 ORDER BY m.actif DESC, m.ordre, m.libelle`, [req.query.tous === '1'])).rows);
}));
// Ajout : depuis Paramètres, ou par la direction / le chef de chantier directement depuis la fiche d'un ouvrier
terrainRouter.post('/metiers', need('pointage', 'ajouter'), wrap(async (req, res) => {
  const libelle = str(req.body?.libelle, 60); if (!libelle) throw bad('Indiquez le rôle.');
  const exist = (await q('SELECT * FROM metiers WHERE lower(libelle) = lower($1)', [libelle])).rows[0];
  if (exist) { if (!exist.actif) await q('UPDATE metiers SET actif = true WHERE id = $1', [exist.id]); return res.json({ ...exist, actif: true }); }
  const r = (await q('INSERT INTO metiers (libelle, ordre) VALUES ($1, (SELECT COALESCE(max(ordre), 0) + 1 FROM metiers WHERE ordre < 100)) RETURNING *', [libelle])).rows[0];
  await journaliser(req.ctx, { action: 'creation', entite: 'parametres', entiteId: r.id, libelle: `Rôle d'ouvrier « ${libelle} » ajouté` });
  res.status(201).json(r);
}));
terrainRouter.put('/metiers/:id', need('parametres', 'modifier'), wrap(async (req, res) => {
  if (!isUuid(req.params.id)) throw notFound();
  const avant = (await q('SELECT * FROM metiers WHERE id = $1', [req.params.id])).rows[0]; if (!avant) throw notFound();
  const libelle = req.body?.libelle !== undefined ? str(req.body.libelle, 60) : avant.libelle; if (!libelle) throw bad('Indiquez le rôle.');
  const actif = req.body?.actif === undefined ? avant.actif : !!req.body.actif;
  if ((await q('SELECT 1 FROM metiers WHERE lower(libelle) = lower($1) AND id <> $2', [libelle, avant.id])).rowCount) throw bad('Ce rôle existe déjà.');
  await tx(async (cl) => {
    await cl.query('UPDATE metiers SET libelle = $2, actif = $3 WHERE id = $1', [avant.id, libelle, actif]);
    // Renommer un rôle met à jour les ouvriers qui l'ont
    if (libelle !== avant.libelle) await cl.query('UPDATE ouvriers SET metier = $2 WHERE lower(metier) = lower($1)', [avant.libelle, libelle]);
  });
  await journaliser(req.ctx, { action: 'modification', entite: 'parametres', entiteId: avant.id, libelle: `Rôle d'ouvrier « ${libelle} » ${actif ? 'modifié' : 'retiré de la liste'}` });
  res.json({ ok: true });
}));

// ---------------- Types de paie (Paramètres) ----------------
const BASES_PAIE = ['jour', 'heure', 'mois', 'forfait'];
terrainRouter.get('/types-paie', need('pointage', 'voir'), wrap(async (req, res) => {
  res.json((await q(`SELECT t.*, (SELECT count(*)::int FROM ouvriers o WHERE o.type_paie_id = t.id AND o.actif) AS nb_ouvriers
    FROM types_paie t WHERE t.actif OR $1 ORDER BY t.actif DESC, t.ordre, t.libelle`, [req.query.tous === '1'])).rows);
}));
function lireTypePaie(b) {
  const libelle = str(b.libelle, 60); if (!libelle) throw bad('Indiquez le nom du type de paie.');
  if (!BASES_PAIE.includes(b.base)) throw bad('Choisissez la base de calcul.');
  return { libelle, base: b.base };
}
terrainRouter.post('/types-paie', need('parametres', 'modifier'), wrap(async (req, res) => {
  const t = lireTypePaie(req.body || {});
  const r = (await q('INSERT INTO types_paie (libelle, base, ordre) VALUES ($1,$2,(SELECT COALESCE(max(ordre),0)+1 FROM types_paie)) RETURNING *', [t.libelle, t.base])).rows[0];
  await journaliser(req.ctx, { action: 'creation', entite: 'parametres', entiteId: r.id, libelle: `Type de paie « ${t.libelle} » créé` });
  res.status(201).json(r);
}));
terrainRouter.put('/types-paie/:id', need('parametres', 'modifier'), wrap(async (req, res) => {
  if (!isUuid(req.params.id)) throw notFound();
  const avant = (await q('SELECT * FROM types_paie WHERE id = $1', [req.params.id])).rows[0]; if (!avant) throw notFound();
  const b = req.body || {};
  const t = lireTypePaie({ libelle: b.libelle ?? avant.libelle, base: b.base ?? avant.base });
  const actif = b.actif === undefined ? avant.actif : !!b.actif;
  if (!actif && (await q('SELECT 1 FROM ouvriers WHERE type_paie_id = $1 AND actif', [avant.id])).rowCount) throw bad('Des ouvriers actifs utilisent ce type : changez d\'abord leur type de paie.');
  await q('UPDATE types_paie SET libelle = $2, base = $3, actif = $4 WHERE id = $1', [avant.id, t.libelle, t.base, actif]);
  await journaliser(req.ctx, { action: 'modification', entite: 'parametres', entiteId: avant.id, libelle: `Type de paie « ${t.libelle} » ${actif ? 'modifié' : 'désactivé'}` });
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
  const ouvriers = (await q(`SELECT o.*, tp.base AS type_paie_base, tp.libelle AS type_paie_libelle FROM ouvriers o LEFT JOIN types_paie tp ON tp.id = o.type_paie_id
    WHERE o.chantier_id = $1 AND o.equipe_id = $2 AND o.actif ORDER BY o.metier NULLS LAST, o.nom`, [c.id, equipe])).rows.map((o) => vueOuvrier(req.ctx, o));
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
  const ouvriers = new Map((await q(`SELECT o.*, tp.base AS type_paie_base FROM ouvriers o LEFT JOIN types_paie tp ON tp.id = o.type_paie_id
    WHERE o.chantier_id = $1 AND o.equipe_id = $2`, [c.id, equipe])).rows.map((o) => [o.id, o]));
  const vus = new Set();
  const lignes = lignesIn.map((l) => {
    const o = ouvriers.get(l.ouvrier_id);
    if (!o) throw bad(`Ouvrier inconnu dans l'équipe ${eq.nom} sur ce chantier.`);
    if (vus.has(o.id)) throw bad(`${o.nom} est pointé deux fois.`); vus.add(o.id);
    if (!['present', 'demi', 'absent'].includes(l.etat)) throw bad('État de présence invalide.');
    let heures = null, tarif = 0, montant = 0;
    if (c.regle_pointage !== 'tache') {
      // Présence : journée (présent / demi) ou heures saisies ; le coût dépend du type de paie de l'ouvrier
      if (c.regle_pointage === 'heure') {
        heures = l.etat === 'absent' ? 0 : Number(l.heures ?? (l.etat === 'demi' ? 4 : 8));
        if (!Number.isFinite(heures) || heures < 0 || heures > 16) throw bad(`Heures invalides pour ${o.nom}.`);
      }
      const jours = l.etat === 'absent' ? 0 : c.regle_pointage === 'heure' ? heures / 8 : l.etat === 'demi' ? 0.5 : 1;
      const base = o.type_paie_base || (c.regle_pointage === 'heure' ? 'heure' : 'jour');
      if (base === 'heure') { if (heures == null) heures = jours * 8; tarif = Number(o.tarif_heure); montant = heures * tarif; }
      else if (base === 'mois') { tarif = round2(Number(o.salaire_mensuel) / 26); montant = jours * Number(o.salaire_mensuel) / 26; }
      else if (base === 'forfait') { tarif = 0; montant = 0; }   // montant convenu, saisi à la paie
      else { tarif = Number(o.tarif_jour); montant = jours * tarif; }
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
  const rows = (await q(`SELECT o.id AS ouvrier_id, o.nom, o.prenom, o.metier, tp.libelle AS type_paie, tp.base, o.forfait::float AS forfait_defaut,
      sum(CASE l.etat WHEN 'present' THEN 1 WHEN 'demi' THEN 0.5 ELSE 0 END)::float AS jours,
      COALESCE(sum(l.heures), 0)::float AS heures, sum(l.montant)::float AS montant,
      count(*) FILTER (WHERE p.paie_id IS NOT NULL)::int AS deja_payes,
      (SELECT COALESCE(sum(a.montant), 0)::float FROM avances a WHERE a.ouvrier_id = o.id AND a.paie_id IS NULL AND a.date_avance <= $3) AS avances
    FROM pointages p JOIN pointage_lignes l ON l.pointage_id = p.id JOIN ouvriers o ON o.id = l.ouvrier_id LEFT JOIN types_paie tp ON tp.id = o.type_paie_id
    WHERE p.chantier_id = $1 AND p.jour BETWEEN $2 AND $3 AND p.equipe_id = $4 GROUP BY o.id, tp.id ORDER BY o.metier NULLS LAST, o.nom`, [chantierId, debut, fin, interne])).rows;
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
  const forfaits = req.body.forfaits || {};
  const r = await tx(async (cl) => {
    const interne = await equipeInterneId();
    await cl.query('SELECT id FROM pointages WHERE chantier_id = $1 AND jour BETWEEN $2 AND $3 AND equipe_id = $4 FOR UPDATE', [c.id, debut, fin, interne]);
    const calc = await calculPaie(c.id, debut, fin);
    if (!calc.jours_pointes) throw bad('Aucun pointage sur cette période.');
    if (calc.jours_deja_payes) throw bad('Une partie de cette période est déjà payée : choisissez une période qui commence après la dernière paie.');
    let total = 0;
    const p = (await cl.query('INSERT INTO paies (chantier_id, debut, fin, auteur_id) VALUES ($1,$2,$3,$4) RETURNING id', [c.id, debut, fin, req.ctx.id])).rows[0];
    for (const l of calc.lignes) {
      // Forfait (ouvrier à la tâche) : montant convenu saisi à la clôture, proposé d'après sa fiche
      let forfait = 0;
      if (l.base === 'forfait') {
        forfait = money(forfaits[l.ouvrier_id] ?? l.forfait_defaut ?? 0);
        if (!Number.isFinite(forfait) || forfait < 0) throw bad(`Forfait invalide pour ${l.nom}.`);
      }
      const brut = round2(l.montant + forfait);
      // Avances non déduites versées jusqu'à la fin de la période : retenues dans la limite du brut, le reste est reporté
      const dues = (await cl.query('SELECT id, montant FROM avances WHERE ouvrier_id = $1 AND paie_id IS NULL AND date_avance <= $2 FOR UPDATE', [l.ouvrier_id, fin])).rows;
      const totalDues = round2(dues.reduce((t, a) => t + Number(a.montant), 0));
      const avance = Math.min(totalDues, brut);
      if (dues.length) {
        await cl.query('UPDATE avances SET paie_id = $2 WHERE id = ANY($1)', [dues.map((a) => a.id), p.id]);
        if (totalDues - avance >= 0.01)
          await cl.query(`INSERT INTO avances (ouvrier_id, chantier_id, date_avance, montant, note, auteur_id, report_de) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
            [l.ouvrier_id, c.id, fin, round2(totalDues - avance), `Reste d'avance reporté (paie du ${jj(debut)} au ${jj(fin)})`, req.ctx.id, p.id]);
      }
      const net = round2(brut - avance); total += net;
      await cl.query('INSERT INTO paie_lignes (paie_id, ouvrier_id, jours, heures, montant, avance, net, type_paie, forfait) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
        [p.id, l.ouvrier_id, l.jours, l.heures, brut, avance, net, l.type_paie, forfait]);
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
    await cl.query('DELETE FROM avances WHERE report_de = $1', [p.id]);
    await cl.query('UPDATE avances SET paie_id = NULL WHERE paie_id = $1', [p.id]);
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
  p.lignes = (await q('SELECT l.*, o.nom, o.prenom, o.metier FROM paie_lignes l JOIN ouvriers o ON o.id = l.ouvrier_id WHERE paie_id = $1 ORDER BY o.metier NULLS LAST, o.nom', [p.id])).rows;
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
      const posteId = await posteDuChantier(cl, b.poste_id, c.id, 'gasoil');
      const bon = (await cl.query(`INSERT INTO bons_gasoil (chantier_id, jour, engin, litres, prix_litre, montant, compteur, station, auteur_id, equipe_id, poste_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
        [c.id, jour, engin, litres, prix, montant, str(b.compteur, 40), str(b.station, 80), req.ctx.id, equipe, posteId])).rows[0];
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
  if (req.query.mois) {   // échéances d'un mois (vue mensuelle), réglées comprises
    if (!/^\d{4}-\d{2}$/.test(req.query.mois)) throw bad('Mois invalide.');
    params.push(req.query.mois + '-01'); where += ` AND date_trunc('month', e.date_echeance) = $${params.length}::date`;
  }
  if (req.query.statut === 'a_venir') where += ` AND e.statut = 'a_venir'`;
  else if (req.query.statut === 'reglee') where += ` AND e.statut = 'reglee'`;
  else where += ` AND e.statut <> 'annulee'`;
  const rows = (await q(`SELECT e.*, c.nom AS chantier_nom FROM echeances e JOIN chantiers c ON c.id = e.chantier_id WHERE ${where}
    ORDER BY (e.statut = 'a_venir') DESC, CASE WHEN e.statut = 'a_venir' THEN e.date_echeance END ASC, e.reglee_le DESC NULLS LAST LIMIT 300`, params)).rows;
  res.json(rows.map((e) => vueEcheance(req.ctx, e)));
}));

// Vue mensuelle de l'échéancier : par mois d'échéance, prévu / réglé / reste, à payer et à encaisser.
// Couvre les mois passés qui ont encore du reste (retards) et les mois à venir.
terrainRouter.get('/echeances/mensuel', need('echeances', 'montants'), wrap(async (req, res) => {
  const [w, p] = filtreChantiers(req.ctx, 'e.chantier_id');
  const params = [...p]; let where = w + ` AND e.statut <> 'annulee'`;
  if (req.query.chantier) { if (!isUuid(req.query.chantier)) throw bad('Chantier invalide.'); params.push(req.query.chantier); where += ` AND e.chantier_id = $${params.length}`; }
  const nb = Math.min(Math.max(Number(req.query.mois_futurs) || 12, 1), 36);
  params.push(nb);
  const rows = (await q(`
    WITH bornes AS (
      SELECT LEAST(date_trunc('month', now())::date - interval '5 months',
                   COALESCE((SELECT date_trunc('month', min(e.date_echeance)) FROM echeances e WHERE ${where} AND e.statut = 'a_venir'), now())) AS debut,
             date_trunc('month', now())::date + make_interval(months => $${params.length}) AS fin),
    mois AS (SELECT generate_series(date_trunc('month', (SELECT debut FROM bornes)), (SELECT fin FROM bornes), interval '1 month')::date AS mois)
    SELECT to_char(m.mois, 'YYYY-MM') AS mois,
      COALESCE(sum(e.montant) FILTER (WHERE e.sens = 'payer'), 0)::float AS payer_prevu,
      COALESCE(sum(e.montant) FILTER (WHERE e.sens = 'payer' AND e.statut = 'reglee'), 0)::float AS payer_regle,
      COALESCE(sum(e.montant) FILTER (WHERE e.sens = 'payer' AND e.statut = 'a_venir'), 0)::float AS payer_reste,
      COALESCE(sum(e.montant) FILTER (WHERE e.sens = 'encaisser'), 0)::float AS encaisser_prevu,
      COALESCE(sum(e.montant) FILTER (WHERE e.sens = 'encaisser' AND e.statut = 'reglee'), 0)::float AS encaisser_regle,
      COALESCE(sum(e.montant) FILTER (WHERE e.sens = 'encaisser' AND e.statut = 'a_venir'), 0)::float AS encaisser_reste,
      count(e.id)::int AS nb, count(e.id) FILTER (WHERE e.statut = 'a_venir' AND e.date_echeance < CURRENT_DATE)::int AS nb_retard
    FROM mois m LEFT JOIN echeances e ON date_trunc('month', e.date_echeance) = m.mois AND ${where}
    GROUP BY m.mois ORDER BY m.mois`, params)).rows;
  const t = rows.reduce((a, r) => { for (const k of ['payer_prevu', 'payer_regle', 'payer_reste', 'encaisser_prevu', 'encaisser_regle', 'encaisser_reste']) a[k] = round2((a[k] || 0) + r[k]); return a; }, {});
  res.json({ mois: rows, totaux: t, aujourdhui: aujourdhui().slice(0, 7) });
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
  if (e.statut !== 'a_venir') throw bad('Une échéance déjà réglée ne peut pas être supprimée.');
  await tx(async (cl) => {
    await cl.query(`UPDATE echeances SET statut = 'annulee' WHERE id = $1`, [e.id]);
    if (e.objet_type === 'acompte') await cl.query(`UPDATE acomptes_equipe SET statut = 'annule', motif_refus = 'Versement supprimé de l''échéancier' WHERE id = $1 AND statut = 'accorde'`, [e.objet_id]);
    if (e.message_id) await cl.query(`UPDATE messages SET resume = resume || '{"annule": true}'::jsonb WHERE id = $1`, [e.message_id]);
  });
  await journaliser(req.ctx, { action: 'suppression', entite: 'echeance', entiteId: e.id, libelle: `Échéance supprimée : « ${e.libelle} » ${dhs(e.montant)}` });
  res.json({ ok: true });
}));
