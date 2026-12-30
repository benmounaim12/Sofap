// Lot 3 : factures fournisseurs (photo ou PDF lus automatiquement), fournisseurs, budget par poste, dépôt central
import { Router } from 'express';
import { q, tx } from '../db.js';
import { wrap, bad, notFound, forbidden, str, isUuid, isDate, money, round2, supprimerOuArchiver, libelleRetrait } from '../util.js';
import { need, needAny, can, chantierAccessible, filtreChantiers, voitChantier } from '../perms.js';
import { upload, supprimerFichiers, cheminFichier } from '../uploads.js';
import { publier, majResume } from '../fil.js';
import { lireFacture, completer } from '../lecture-facture.js';
import { journaliser, dhs, jj } from '../audit.js';

export const achatsRouter = Router();
const aujourdhui = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const ajoutJours = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const avecFichiers = (n) => (req, res, next) => upload.array('fichiers', n)(req, res, (e) => {
  if (e?.code === 'LIMIT_FILE_SIZE') return next(bad('Fichier trop volumineux.'));
  if (e?.code === 'LIMIT_FILE_COUNT') return next(bad(`${n} fichiers au maximum.`));
  next(e);
});
const numOuNull = (v) => (v === '' || v == null ? null : money(v));

// ============================ Fournisseurs ============================
achatsRouter.get('/fournisseurs', needAny([['fournisseurs', 'voir'], ['factures', 'voir']]), wrap(async (req, res) => {
  const t = str(req.query.q, 80);
  const rows = (await q(`SELECT f.*, (SELECT count(*) FROM factures x WHERE x.fournisseur_id = f.id AND x.statut = 'validee')::int AS nb_factures
    FROM fournisseurs f WHERE ($1::text IS NULL OR f.nom ILIKE '%' || $1 || '%' OR f.ice = $1) ORDER BY f.actif DESC, f.nom LIMIT 200`, [t])).rows;
  res.json(rows);
}));
function lireFournisseur(b, avant = {}) {
  const nom = str(b.nom, 200) ?? avant.nom; if (!nom) throw bad('Indiquez le nom du fournisseur.');
  const ice = b.ice !== undefined ? (str(b.ice, 20)?.replace(/\D/g, '') || null) : avant.ice ?? null;
  if (ice && ice.length !== 15) throw bad('L\'ICE compte 15 chiffres.');
  const delai = b.delai_paiement_jours !== undefined ? Number(b.delai_paiement_jours) : avant.delai_paiement_jours ?? 60;
  if (!Number.isInteger(delai) || delai < 0 || delai > 365) throw bad('Délai de paiement invalide.');
  const v = (k, m) => (b[k] !== undefined ? str(b[k], m) : avant[k] ?? null);
  const rib = b.rib !== undefined ? (str(b.rib, 40)?.replace(/\s/g, '') || null) : avant.rib ?? null;
  if (rib && !/^\d{24}$/.test(rib)) throw bad('Le RIB compte 24 chiffres.');
  return { nom, ice, if_fiscal: v('if_fiscal', 30), rc: v('rc', 30), telephone: v('telephone', 40), adresse: v('adresse', 300), delai_paiement_jours: delai,
    email: v('email', 120), contact: v('contact', 120), ville: v('ville', 80), rib, notes: v('notes', 1000),
    actif: b.actif !== undefined ? !!b.actif : avant.actif ?? true };
}
achatsRouter.post('/fournisseurs', need('fournisseurs', 'ajouter'), wrap(async (req, res) => {
  const f = lireFournisseur(req.body || {});
  const r = (await q(`INSERT INTO fournisseurs (${Object.keys(f).join(', ')}) VALUES (${Object.keys(f).map((_, i) => '$' + (i + 1)).join(',')}) RETURNING id`, Object.values(f))).rows[0];
  res.status(201).json({ id: r.id });
}));
achatsRouter.put('/fournisseurs/:id', need('fournisseurs', 'modifier'), wrap(async (req, res) => {
  if (!isUuid(req.params.id)) throw notFound();
  const avant = (await q('SELECT * FROM fournisseurs WHERE id = $1', [req.params.id])).rows[0]; if (!avant) throw notFound();
  const f = lireFournisseur(req.body || {}, avant);
  await q(`UPDATE fournisseurs SET ${Object.keys(f).map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE id = $1`, [avant.id, ...Object.values(f)]);
  res.json({ ok: true });
}));
achatsRouter.delete('/fournisseurs/:id', need('fournisseurs', 'modifier'), wrap(async (req, res) => {
  if (!isUuid(req.params.id)) throw notFound();
  const f = (await q('SELECT id, nom FROM fournisseurs WHERE id = $1', [req.params.id])).rows[0]; if (!f) throw notFound();
  const r = await supprimerOuArchiver(q, 'fournisseurs', f.id);
  await journaliser(req.ctx, { action: 'suppression', entite: 'fournisseur', entiteId: f.id, libelle: libelleRetrait(`Fournisseur ${f.nom}`, r) });
  res.json(r);
}));

// ============================ Factures ============================
function resumeFacture(f, poste) {
  return { fournisseur: f.fournisseur_nom, numero: f.numero, date: f.date_facture, montant_ttc: f.montant_ttc == null ? null : Number(f.montant_ttc), statut: f.statut, poste: poste || null, destination: f.destination };
}
function vueFacture(ctx, f) {
  if (can(ctx, 'factures', 'montants')) return f;
  const out = { ...f };
  for (const k of ['montant_ht', 'tva', 'montant_ttc']) delete out[k];
  if (out.lignes) out.lignes = out.lignes.map(({ prix_unitaire, montant_ht, ...l }) => l);   // eslint-disable-line no-unused-vars
  if (out.lecture) out.lecture = { moteur: out.lecture.moteur };
  return out;
}
async function factureAccessible(ctx, id) {
  if (!isUuid(id)) throw notFound();
  const f = (await q('SELECT * FROM factures WHERE id = $1', [id])).rows[0];
  if (!f || !voitChantier(ctx, f.chantier_id) || !can(ctx, 'factures', 'voir')) throw notFound('Facture introuvable.');
  return f;
}

achatsRouter.get('/factures', need('factures', 'voir'), wrap(async (req, res) => {
  const [w, p] = filtreChantiers(req.ctx, 'f.chantier_id');
  const params = [...p]; let where = w;
  if (req.query.chantier) { if (!isUuid(req.query.chantier)) throw bad('Chantier invalide.'); params.push(req.query.chantier); where += ` AND f.chantier_id = $${params.length}`; }
  if (['lecture', 'a_verifier', 'validee', 'rejetee'].includes(req.query.statut)) { params.push(req.query.statut); where += ` AND f.statut = $${params.length}`; }
  if (req.query.fournisseur && isUuid(req.query.fournisseur)) { params.push(req.query.fournisseur); where += ` AND f.fournisseur_id = $${params.length}`; }
  const rows = (await q(`SELECT f.id, f.chantier_id, c.nom AS chantier_nom, f.destination, f.fournisseur_id, f.fournisseur_nom, f.numero, f.date_facture, f.montant_ht, f.tva, f.montant_ttc,
      f.statut, f.cree_le, f.date_paiement, pb.libelle AS poste, u.nom AS auteur_nom,
      (SELECT pj.id FROM pieces_jointes pj WHERE pj.message_id = f.message_id ORDER BY pj.cree_le LIMIT 1) AS fichier_id,
      (SELECT pj.type_mime FROM pieces_jointes pj WHERE pj.message_id = f.message_id ORDER BY pj.cree_le LIMIT 1) AS fichier_type
    FROM factures f JOIN chantiers c ON c.id = f.chantier_id LEFT JOIN postes_budget pb ON pb.id = f.poste_id LEFT JOIN utilisateurs u ON u.id = f.auteur_id
    WHERE ${where} ORDER BY (f.statut IN ('a_verifier','lecture')) DESC, f.cree_le DESC LIMIT 300`, params)).rows;
  res.json(rows.map((f) => vueFacture(req.ctx, f)));
}));

// Envoi d'une facture (photo prise au téléphone ou PDF) : lecture automatique, puis vérification par une personne
achatsRouter.post('/factures', need('factures', 'ajouter'), avecFichiers(6), wrap(async (req, res) => {
  const files = req.files || [];
  try {
    if (!files.length) throw bad('Joignez la photo ou le PDF de la facture.');
    if (files.some((f) => !/^(image\/(jpeg|png|webp|heic|heif)|application\/pdf)$/.test(f.mimetype))) throw bad('Une facture se joint en photo (JPEG, PNG) ou en PDF.');
    const c = await chantierAccessible(req.ctx, req.body?.chantier_id);
    // lecture du premier fichier lisible (une photo par page : la dernière page porte souvent les totaux, on lit aussi la suivante si besoin)
    const lisibles = files.filter((f) => /^(image\/(jpeg|png|webp)|application\/pdf)$/.test(f.mimetype));
    let lu = lisibles.length ? await lireFacture(lisibles[0].path, lisibles[0].mimetype) : { moteur: 'aucun', erreur: 'Format non lisible automatiquement (HEIC) : saisissez les montants.', lignes: [] };
    if (lisibles.length > 1 && (lu.montant_ttc == null || lu.montant_ht == null)) {
      const suite = await lireFacture(lisibles[lisibles.length - 1].path, lisibles[lisibles.length - 1].mimetype);
      lu = completer({ ...lu, montant_ht: lu.montant_ht ?? suite.montant_ht, tva: lu.tva ?? suite.tva, taux_tva: lu.taux_tva ?? suite.taux_tva, montant_ttc: lu.montant_ttc ?? suite.montant_ttc,
        lignes: [...(lu.lignes || []), ...(suite.lignes || [])] });
    }
    const fournisseur = lu.ice ? (await q('SELECT * FROM fournisseurs WHERE ice = $1', [lu.ice])).rows[0]
      : lu.fournisseur ? (await q('SELECT * FROM fournisseurs WHERE lower(nom) = lower($1)', [lu.fournisseur])).rows[0] : null;
    const poste = (await q(`SELECT id, libelle FROM postes_budget WHERE chantier_id = $1 AND code = 'materiaux'`, [c.id])).rows[0];
    const r = await tx(async (cl) => {
      const f = (await cl.query(`INSERT INTO factures (chantier_id, fournisseur_id, fournisseur_nom, ice, numero, date_facture, montant_ht, tva, taux_tva, montant_ttc, poste_id, statut, lecture, auteur_id)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'a_verifier',$12,$13) RETURNING *`,
        [c.id, fournisseur?.id || null, fournisseur?.nom || lu.fournisseur || null, lu.ice || fournisseur?.ice || null, lu.numero || null, lu.date || null,
          lu.montant_ht, lu.tva, lu.taux_tva, lu.montant_ttc, poste?.id || null, JSON.stringify(lu), req.ctx.id])).rows[0];
      for (const [k, l] of (lu.lignes || []).entries())
        await cl.query('INSERT INTO facture_lignes (facture_id, ordre, designation, quantite, unite, prix_unitaire, montant_ht) VALUES ($1,$2,$3,$4,$5,$6,$7)',
          [f.id, k, l.designation, l.quantite, l.unite, l.prix_unitaire, l.montant_ht]);
      const mid = await publier(cl, { chantierId: c.id, salon: 'factures', auteurId: req.ctx.id, texte: str(req.body?.note, 500), objetType: 'facture', objetId: f.id,
        resume: resumeFacture(f, poste?.libelle), fichiers: files });
      await cl.query('UPDATE factures SET message_id = $2 WHERE id = $1', [f.id, mid]);
      return f;
    });
    res.status(201).json({ id: r.id, lecture: { moteur: lu.moteur, coherent: lu.coherent ?? null, erreur: lu.erreur } });
  } catch (e) { supprimerFichiers(files); throw e; }
}));

achatsRouter.get('/factures/:id', wrap(async (req, res) => {
  const f = await factureAccessible(req.ctx, req.params.id);
  f.lignes = (await q('SELECT l.*, a.designation AS article FROM facture_lignes l LEFT JOIN articles a ON a.id = l.article_id WHERE facture_id = $1 ORDER BY ordre', [f.id])).rows;
  f.fichiers = (await q('SELECT id, nom, type_mime, taille FROM pieces_jointes WHERE message_id = $1 ORDER BY cree_le', [f.message_id])).rows;
  f.postes = (await q('SELECT id, code, libelle FROM postes_budget WHERE chantier_id = $1 ORDER BY ordre', [f.chantier_id])).rows.filter((p) => !['main_oeuvre', 'gasoil', 'depot'].includes(p.code));
  f.chantier = (await q('SELECT id, nom, code FROM chantiers WHERE id = $1', [f.chantier_id])).rows[0];
  f.equipes = (await q(`SELECT e.id, e.nom, e.couleur FROM chantier_equipes ce JOIN equipes e ON e.id = ce.equipe_id WHERE ce.chantier_id = $1 AND NOT e.interne AND e.actif ORDER BY e.nom`, [f.chantier_id])).rows;
  f.fournisseur = f.fournisseur_id ? (await q('SELECT * FROM fournisseurs WHERE id = $1', [f.fournisseur_id])).rows[0] : null;
  const u = (await q('SELECT a.nom AS auteur_nom, v.nom AS valideur_nom FROM factures f LEFT JOIN utilisateurs a ON a.id = f.auteur_id LEFT JOIN utilisateurs v ON v.id = f.valide_par WHERE f.id = $1', [f.id])).rows[0];
  Object.assign(f, u);
  // doublon possible : même fournisseur et même numéro déjà validé
  if (f.numero && (f.fournisseur_id || f.ice)) f.doublon = (await q(`SELECT x.id, x.date_facture, c.nom AS chantier_nom FROM factures x JOIN chantiers c ON c.id = x.chantier_id
      LEFT JOIN fournisseurs fo ON fo.id = x.fournisseur_id
      WHERE x.id <> $1 AND x.statut = 'validee' AND lower(x.numero) = lower($2) AND (x.fournisseur_id = $3 OR fo.ice = $4 OR x.ice = $4) LIMIT 1`, [f.id, f.numero, f.fournisseur_id, f.ice])).rows[0] || null;
  res.json(vueFacture(req.ctx, f));
}));

function lireSaisie(b) {
  const f = {
    fournisseur_id: b.fournisseur_id || null, fournisseur_nom: str(b.fournisseur_nom, 200), ice: str(b.ice, 20)?.replace(/\D/g, '') || null, numero: str(b.numero, 60),
    date_facture: b.date_facture || null, montant_ht: numOuNull(b.montant_ht), tva: numOuNull(b.tva), taux_tva: numOuNull(b.taux_tva), montant_ttc: numOuNull(b.montant_ttc),
    poste_id: b.poste_id || null, destination: b.destination === 'depot' ? 'depot' : 'chantier', date_paiement: b.date_paiement || null, mode_paiement: str(b.mode_paiement, 30),
    equipe_id: b.equipe_id || null,
  };
  if (f.equipe_id && !isUuid(f.equipe_id)) throw bad('Équipe invalide.');
  if (f.fournisseur_id && !isUuid(f.fournisseur_id)) throw bad('Fournisseur invalide.');
  if (f.poste_id && !isUuid(f.poste_id)) throw bad('Poste invalide.');
  if (f.date_facture && !isDate(f.date_facture)) throw bad('Date de facture invalide.');
  if (f.date_paiement && !isDate(f.date_paiement)) throw bad('Date de paiement invalide.');
  for (const k of ['montant_ht', 'tva', 'montant_ttc']) if (f[k] != null && (!Number.isFinite(f[k]) || f[k] < 0)) throw bad('Montant invalide.');
  if (f.ice && f.ice.length !== 15) throw bad('L\'ICE compte 15 chiffres.');
  const lignes = Array.isArray(b.lignes) ? b.lignes.slice(0, 200).map((l) => ({
    designation: str(l.designation, 200), quantite: l.quantite === '' || l.quantite == null ? null : Number(l.quantite), unite: str(l.unite, 20),
    prix_unitaire: l.prix_unitaire === '' || l.prix_unitaire == null ? null : Number(l.prix_unitaire), montant_ht: numOuNull(l.montant_ht),
    article_id: l.article_id && isUuid(l.article_id) ? l.article_id : null,
  })).filter((l) => l.designation) : null;
  if (lignes?.some((l) => (l.quantite != null && (!Number.isFinite(l.quantite) || l.quantite < 0)) || (l.prix_unitaire != null && !Number.isFinite(l.prix_unitaire)))) throw bad('Ligne de facture invalide.');
  return { f, lignes };
}

// Achat fait pour une équipe sous-traitante (retenu ensuite sur ce qu'on lui doit) : l'équipe doit être sur le chantier,
// et la facture ne peut pas être celle du sous-traitant lui-même
async function verifierEquipeAchat(cl, f, chantierId) {
  if (!f.equipe_id) return;
  const e = (await cl.query(`SELECT e.interne, e.fournisseur_id FROM equipes e JOIN chantier_equipes ce ON ce.equipe_id = e.id AND ce.chantier_id = $2 WHERE e.id = $1`, [f.equipe_id, chantierId])).rows[0];
  if (!e) throw bad('Cette équipe n\'est pas sur le chantier.');
  if (e.interne) { f.equipe_id = null; return; }
  if (f.fournisseur_id && f.fournisseur_id === e.fournisseur_id) throw bad('C\'est la facture du sous-traitant lui-même : elle ne peut pas être un achat à retenir sur lui.');
  if (f.destination === 'depot') throw bad('Un achat pour une équipe doit être imputé au chantier, pas au dépôt.');
}
async function enregistrerSaisie(cl, facture, { f, lignes }, chantierId) {
  if (f.poste_id && !(await cl.query('SELECT 1 FROM postes_budget WHERE id = $1 AND chantier_id = $2', [f.poste_id, chantierId])).rowCount) throw bad('Ce poste n\'appartient pas au chantier.');
  await verifierEquipeAchat(cl, f, chantierId);
  await cl.query(`UPDATE factures SET fournisseur_id=$2, fournisseur_nom=$3, ice=$4, numero=$5, date_facture=$6, montant_ht=$7, tva=$8, taux_tva=$9, montant_ttc=$10,
      poste_id=$11, destination=$12, date_paiement=$13, mode_paiement=$14, chantier_id=$15, equipe_id=$16 WHERE id=$1`,
    [facture.id, f.fournisseur_id, f.fournisseur_nom, f.ice, f.numero, f.date_facture, f.montant_ht, f.tva, f.taux_tva, f.montant_ttc, f.poste_id, f.destination, f.date_paiement, f.mode_paiement, chantierId, f.equipe_id]);
  if (lignes) {
    await cl.query('DELETE FROM facture_lignes WHERE facture_id = $1', [facture.id]);
    for (const [k, l] of lignes.entries())
      await cl.query('INSERT INTO facture_lignes (facture_id, ordre, designation, quantite, unite, prix_unitaire, montant_ht, article_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
        [facture.id, k, l.designation, l.quantite, l.unite, l.prix_unitaire, l.montant_ht, l.article_id]);
  }
}

achatsRouter.put('/factures/:id', need('factures', 'ajouter'), wrap(async (req, res) => {
  const facture = await factureAccessible(req.ctx, req.params.id);
  if (facture.statut !== 'a_verifier') throw bad('Cette facture est déjà traitée.');
  if (!can(req.ctx, 'factures', 'montants')) throw forbidden('Il faut voir les montants pour corriger une facture.');
  const saisie = lireSaisie(req.body || {});
  const chantierId = req.body?.chantier_id && req.body.chantier_id !== facture.chantier_id ? (await chantierAccessible(req.ctx, req.body.chantier_id)).id : facture.chantier_id;
  if (chantierId !== facture.chantier_id) saisie.f.poste_id = null;
  await tx(async (cl) => {
    await enregistrerSaisie(cl, facture, saisie, chantierId);
    const poste = saisie.f.poste_id ? (await cl.query('SELECT libelle FROM postes_budget WHERE id = $1', [saisie.f.poste_id])).rows[0]?.libelle : null;
    await majResume(cl, facture.message_id, resumeFacture({ ...facture, ...saisie.f, statut: 'a_verifier' }, poste));
  });
  res.json({ ok: true });
}));

// Validation : fournisseur créé ou rattaché, échéance de paiement, entrée au dépôt si les matériaux y vont
achatsRouter.post('/factures/:id/valider', need('factures', 'valider'), wrap(async (req, res) => {
  const facture = await factureAccessible(req.ctx, req.params.id);
  if (facture.statut !== 'a_verifier') throw bad('Cette facture est déjà traitée.');
  const saisie = lireSaisie({ ...facture, ...(req.body || {}) });
  const { f } = saisie;
  if (!f.fournisseur_id && !f.fournisseur_nom) throw bad('Indiquez le fournisseur.');
  if (!f.numero) throw bad('Indiquez le numéro de la facture.');
  if (!f.date_facture) throw bad('Indiquez la date de la facture.');
  if (f.montant_ht == null || f.montant_ttc == null) throw bad('Indiquez les montants HT et TTC.');
  if (f.tva == null) f.tva = round2(f.montant_ttc - f.montant_ht);
  if (Math.abs(f.montant_ht + f.tva - f.montant_ttc) > 0.05) throw bad(`Les montants ne concordent pas : ${dhs(f.montant_ht)} HT + ${dhs(f.tva)} TVA ≠ ${dhs(f.montant_ttc)} TTC.`);
  if (f.destination === 'chantier' && !f.poste_id) throw bad('Choisissez le poste du budget.');
  const chantierId = req.body?.chantier_id && req.body.chantier_id !== facture.chantier_id ? (await chantierAccessible(req.ctx, req.body.chantier_id)).id : facture.chantier_id;
  const r = await tx(async (cl) => {
    // fournisseur : existant (choisi ou retrouvé par ICE), sinon créé
    let fo = f.fournisseur_id ? (await cl.query('SELECT * FROM fournisseurs WHERE id = $1', [f.fournisseur_id])).rows[0] : null;
    if (!fo && f.ice) fo = (await cl.query('SELECT * FROM fournisseurs WHERE ice = $1', [f.ice])).rows[0];
    if (!fo) fo = (await cl.query('SELECT * FROM fournisseurs WHERE lower(nom) = lower($1) AND ice IS NULL', [f.fournisseur_nom])).rows[0];
    if (!fo) fo = (await cl.query('INSERT INTO fournisseurs (nom, ice) VALUES ($1,$2) RETURNING *', [f.fournisseur_nom, f.ice])).rows[0];
    else if (!fo.ice && f.ice) await cl.query('UPDATE fournisseurs SET ice = $2 WHERE id = $1', [fo.id, f.ice]);
    f.fournisseur_id = fo.id; f.fournisseur_nom = fo.nom;
    const doublon = (await cl.query(`SELECT 1 FROM factures WHERE fournisseur_id = $1 AND lower(numero) = lower($2) AND statut = 'validee' AND id <> $3`, [fo.id, f.numero, facture.id])).rowCount;
    if (doublon) throw bad(`La facture n° ${f.numero} de ${fo.nom} est déjà enregistrée. Vérifiez qu'il ne s'agit pas d'un doublon.`);
    if (!f.date_paiement) f.date_paiement = ajoutJours(f.date_facture, fo.delai_paiement_jours);
    await enregistrerSaisie(cl, facture, saisie, chantierId);

    // entrée au dépôt : chaque ligne devient un article (retrouvé ou créé) et une entrée au coût de la ligne
    if (f.destination === 'depot') {
      const lignes = (await cl.query('SELECT * FROM facture_lignes WHERE facture_id = $1 ORDER BY ordre', [facture.id])).rows;
      if (!lignes.length) throw bad('Pour une entrée au dépôt, détaillez les lignes de la facture (désignation, quantité, prix).');
      for (const l of lignes) {
        if (!(l.quantite > 0)) throw bad(`Quantité manquante pour « ${l.designation} ».`);
        const unite = l.unite || 'u';
        let art = l.article_id ? (await cl.query('SELECT * FROM articles WHERE id = $1 FOR UPDATE', [l.article_id])).rows[0] : null;
        if (!art) art = (await cl.query('SELECT * FROM articles WHERE lower(designation) = lower($1) AND unite = $2 FOR UPDATE', [l.designation, unite])).rows[0];
        if (!art) art = (await cl.query('INSERT INTO articles (designation, unite) VALUES ($1,$2) RETURNING *', [l.designation, unite])).rows[0];
        const cout = l.prix_unitaire != null ? Number(l.prix_unitaire) : (l.montant_ht != null ? Number(l.montant_ht) / Number(l.quantite) : 0);
        const stock = Number((await cl.query('SELECT COALESCE(sum(quantite), 0) AS s FROM mouvements_depot WHERE article_id = $1', [art.id])).rows[0].s);
        const cmup = stock > 0 ? (stock * Number(art.cmup) + Number(l.quantite) * cout) / (stock + Number(l.quantite)) : cout;
        await cl.query('UPDATE articles SET cmup = $2 WHERE id = $1', [art.id, Math.round(cmup * 10000) / 10000]);
        await cl.query('UPDATE facture_lignes SET article_id = $2 WHERE id = $1', [l.id, art.id]);
        await cl.query(`INSERT INTO mouvements_depot (article_id, type, quantite, cout_unitaire, facture_id, note, auteur_id, jour) VALUES ($1,'entree',$2,$3,$4,$5,$6,$7)`,
          [art.id, l.quantite, cout, facture.id, `Facture ${fo.nom} n° ${f.numero}`, req.ctx.id, f.date_facture]);
      }
    }
    const e = (await cl.query(`INSERT INTO echeances (chantier_id, type, sens, libelle, beneficiaire, montant, date_echeance, mode, objet_type, objet_id, auteur_id, fournisseur_id)
      VALUES ($1,'fournisseur','payer',$2,$3,$4,$5,$6,'facture',$7,$8,$9) RETURNING id`,
      [chantierId, `Facture ${fo.nom} n° ${f.numero}`, fo.nom, f.montant_ttc, f.date_paiement, f.mode_paiement, facture.id, req.ctx.id, fo.id])).rows[0];
    await cl.query(`UPDATE factures SET statut = 'validee', valide_par = $2, valide_le = now(), echeance_id = $3 WHERE id = $1`, [facture.id, req.ctx.id, e.id]);
    const poste = f.poste_id ? (await cl.query('SELECT libelle FROM postes_budget WHERE id = $1', [f.poste_id])).rows[0]?.libelle : null;
    await majResume(cl, facture.message_id, resumeFacture({ ...facture, ...f, statut: 'validee' }, f.destination === 'depot' ? 'Entrée au dépôt' : poste));
    return { fournisseur: fo.nom, echeance: e.id };
  });
  await journaliser(req.ctx, { action: 'validation', entite: 'facture', entiteId: facture.id, libelle: `Facture ${r.fournisseur} n° ${f.numero} validée : ${dhs(f.montant_ttc)} TTC` });
  res.json({ ok: true, ...r });
}));

achatsRouter.post('/factures/:id/rejeter', need('factures', 'valider'), wrap(async (req, res) => {
  const facture = await factureAccessible(req.ctx, req.params.id);
  if (facture.statut !== 'a_verifier') throw bad('Cette facture est déjà traitée.');
  const motif = str(req.body?.motif, 300); if (!motif) throw bad('Indiquez le motif du rejet.');
  await tx(async (cl) => {
    await cl.query(`UPDATE factures SET statut = 'rejetee', motif_rejet = $2, valide_par = $3, valide_le = now() WHERE id = $1`, [facture.id, motif, req.ctx.id]);
    await majResume(cl, facture.message_id, { ...resumeFacture({ ...facture, statut: 'rejetee' }), motif });
  });
  await journaliser(req.ctx, { action: 'validation', entite: 'facture', entiteId: facture.id, libelle: `Facture rejetée : ${motif}` });
  res.json({ ok: true });
}));

// Relance la lecture automatique (après une meilleure photo, ou si le moteur a changé)
achatsRouter.post('/factures/:id/relire', need('factures', 'ajouter'), wrap(async (req, res) => {
  const facture = await factureAccessible(req.ctx, req.params.id);
  if (facture.statut !== 'a_verifier') throw bad('Cette facture est déjà traitée.');
  const pj = (await q(`SELECT * FROM pieces_jointes WHERE message_id = $1 AND type_mime IN ('image/jpeg','image/png','image/webp','application/pdf') ORDER BY cree_le LIMIT 1`, [facture.message_id])).rows[0];
  if (!pj) throw bad('Aucun fichier lisible pour cette facture.');
  const lu = await lireFacture(cheminFichier(pj.fichier), pj.type_mime);
  await q('UPDATE factures SET lecture = $2 WHERE id = $1', [facture.id, JSON.stringify(lu)]);
  res.json(vueFacture(req.ctx, { lecture: lu }).lecture);
}));

// ============================ Budget par poste ============================
// Poste du budget choisi à la saisie : doit appartenir au chantier ; à défaut, le poste du code indiqué (gasoil, dépôt…)
export async function posteDuChantier(cl, posteId, chantierId, codeDefaut) {
  if (posteId) {
    if (!isUuid(posteId) || !(await cl.query('SELECT 1 FROM postes_budget WHERE id = $1 AND chantier_id = $2', [posteId, chantierId])).rowCount) throw bad('Ce poste n\'appartient pas au chantier.');
    return posteId;
  }
  return (await cl.query('SELECT id FROM postes_budget WHERE chantier_id = $1 AND code = $2', [chantierId, codeDefaut])).rows[0]?.id ?? null;
}
// Postes d'un chantier, pour les listes de choix des saisies
achatsRouter.get('/chantiers/:id/postes', wrap(async (req, res) => {
  const c = await chantierAccessible(req.ctx, req.params.id);
  res.json((await q('SELECT id, code, libelle FROM postes_budget WHERE chantier_id = $1 ORDER BY ordre, libelle', [c.id])).rows);
}));
achatsRouter.get('/chantiers/:id/budget', need('budget', 'voir'), wrap(async (req, res) => {
  const c = await chantierAccessible(req.ctx, req.params.id);
  const postes = (await q(`SELECT pb.*, COALESCE((SELECT sum(v.montant_ht) FROM v_depenses_chantier v WHERE v.chantier_id = pb.chantier_id AND v.poste = pb.code), 0)::float AS depense
    FROM postes_budget pb WHERE pb.chantier_id = $1 ORDER BY pb.ordre, pb.libelle`, [c.id])).rows;
  const mois = (await q(`SELECT to_char(date_trunc('month', jour), 'YYYY-MM') AS mois, poste, sum(montant_ht)::float AS montant FROM v_depenses_chantier
    WHERE chantier_id = $1 AND jour >= date_trunc('month', current_date) - interval '5 months' GROUP BY 1, 2 ORDER BY 1`, [c.id])).rows;
  const montants = can(req.ctx, 'budget', 'montants');
  res.json({
    budget_ht: montants ? c.budget_ht : undefined, montant_marche_ht: montants ? c.montant_marche_ht : undefined, avancement: c.avancement,
    postes: postes.map((p) => ({ id: p.id, code: p.code, libelle: p.libelle, montant_ht: montants ? Number(p.montant_ht) : undefined, depense: montants ? p.depense : undefined,
      consomme: Number(p.montant_ht) > 0 ? Math.round((p.depense / p.montant_ht) * 1000) / 10 : null })),
    mois: montants ? mois : [],
  });
}));
achatsRouter.put('/chantiers/:id/budget', need('budget', 'ajouter'), wrap(async (req, res) => {
  const c = await chantierAccessible(req.ctx, req.params.id);
  if (!can(req.ctx, 'budget', 'montants')) throw forbidden('Il faut voir les montants pour régler le budget.');
  const postes = req.body?.postes;
  if (!Array.isArray(postes)) throw bad('Postes invalides.');
  await tx(async (cl) => {
    for (const p of postes) {
      const montant = money(p.montant_ht ?? 0); if (!Number.isFinite(montant) || montant < 0) throw bad('Montant invalide.');
      if (p.id) { if (!isUuid(p.id)) throw bad('Poste invalide.'); await cl.query('UPDATE postes_budget SET montant_ht = $3, libelle = COALESCE($4, libelle) WHERE id = $1 AND chantier_id = $2', [p.id, c.id, montant, str(p.libelle, 80)]); }
      else {
        const libelle = str(p.libelle, 80); if (!libelle) continue;
        await cl.query(`INSERT INTO postes_budget (chantier_id, code, libelle, montant_ht, ordre) VALUES ($1, $2, $3, $4, 50)`, [c.id, 'p_' + Math.random().toString(36).slice(2, 8), libelle, montant]);
      }
    }
    const total = (await cl.query('SELECT COALESCE(sum(montant_ht), 0)::float AS t FROM postes_budget WHERE chantier_id = $1', [c.id])).rows[0].t;
    if (total > 0) await cl.query('UPDATE chantiers SET budget_ht = $2 WHERE id = $1', [c.id, total]);
  });
  await journaliser(req.ctx, { action: 'modification', entite: 'budget', entiteId: c.id, libelle: `Budget par poste du chantier ${c.nom} mis à jour` });
  res.json({ ok: true });
}));

// Postes proposés à chaque nouveau chantier (Paramètres)
achatsRouter.get('/postes-modele', need('budget', 'voir'), wrap(async (req, res) => {
  res.json((await q('SELECT * FROM postes_modele WHERE actif OR $1 ORDER BY actif DESC, ordre, libelle', [req.query.tous === '1'])).rows);
}));
achatsRouter.post('/postes-modele', need('parametres', 'modifier'), wrap(async (req, res) => {
  const libelle = str(req.body?.libelle, 80); if (!libelle) throw bad('Indiquez le nom du poste.');
  const code = 'p_' + Math.random().toString(36).slice(2, 8);
  await q('INSERT INTO postes_modele (code, libelle, ordre) VALUES ($1,$2,(SELECT COALESCE(max(ordre),0)+1 FROM postes_modele))', [code, libelle]);
  await journaliser(req.ctx, { action: 'creation', entite: 'parametres', libelle: `Poste de budget par défaut « ${libelle} » ajouté` });
  res.status(201).json({ code });
}));
achatsRouter.put('/postes-modele/:code', need('parametres', 'modifier'), wrap(async (req, res) => {
  const avant = (await q('SELECT * FROM postes_modele WHERE code = $1', [String(req.params.code)])).rows[0]; if (!avant) throw notFound();
  const libelle = req.body?.libelle !== undefined ? str(req.body.libelle, 80) : avant.libelle; if (!libelle) throw bad('Indiquez le nom du poste.');
  const actif = req.body?.actif === undefined ? avant.actif : !!req.body.actif;
  if (!actif && ['main_oeuvre', 'gasoil', 'depot'].includes(avant.code)) throw bad('Ce poste est alimenté automatiquement : il reste sur chaque chantier.');
  const ordre = Number.isInteger(req.body?.ordre) ? req.body.ordre : avant.ordre;
  await q('UPDATE postes_modele SET libelle = $2, actif = $3, ordre = $4 WHERE code = $1', [avant.code, libelle, actif, ordre]);
  await journaliser(req.ctx, { action: 'modification', entite: 'parametres', libelle: `Poste de budget par défaut « ${libelle} » ${actif ? 'modifié' : 'retiré des nouveaux chantiers'}` });
  res.json({ ok: true });
}));

// ============================ Dépôt central ============================
const stockSql = `SELECT a.*, COALESCE((SELECT sum(m.quantite) FROM mouvements_depot m WHERE m.article_id = a.id), 0)::float AS stock FROM articles a`;
function vueArticle(ctx, a) { if (can(ctx, 'depot', 'montants')) return { ...a, valeur: Math.round(a.stock * a.cmup * 100) / 100 }; const { cmup, ...r } = a; return r; }   // eslint-disable-line no-unused-vars

achatsRouter.get('/depot/articles', need('depot', 'voir'), wrap(async (req, res) => {
  const t = str(req.query.q, 80);
  const rows = (await q(`${stockSql} WHERE a.actif AND ($1::text IS NULL OR a.designation ILIKE '%' || $1 || '%' OR a.categorie ILIKE '%' || $1 || '%') ORDER BY a.categorie NULLS LAST, a.designation`, [t])).rows;
  res.json(rows.map((a) => vueArticle(req.ctx, a)));
}));
achatsRouter.post('/depot/articles', need('depot', 'valider'), wrap(async (req, res) => {
  const designation = str(req.body?.designation, 200); if (!designation) throw bad('Indiquez la désignation.');
  const unite = str(req.body?.unite, 20) || 'u';
  const seuil = Number(req.body?.seuil_alerte || 0); if (!Number.isFinite(seuil) || seuil < 0) throw bad('Seuil invalide.');
  // Stock de départ (reprise de l'existant) : une entrée « Stock initial » au coût indiqué, qui fixe le coût moyen
  const qte = req.body?.stock_initial === '' || req.body?.stock_initial == null ? 0 : Number(req.body.stock_initial);
  const cout = req.body?.cout_unitaire === '' || req.body?.cout_unitaire == null ? 0 : Number(req.body.cout_unitaire);
  if (!Number.isFinite(qte) || qte < 0) throw bad('Stock initial invalide.');
  if (!Number.isFinite(cout) || cout < 0) throw bad('Coût unitaire invalide.');
  const r = await tx(async (cl) => {
    const a = (await cl.query('INSERT INTO articles (designation, unite, categorie, seuil_alerte, cmup) VALUES ($1,$2,$3,$4,$5) RETURNING id', [designation, unite, str(req.body?.categorie, 60), seuil, qte > 0 ? cout : 0])).rows[0];
    if (qte > 0) await cl.query(`INSERT INTO mouvements_depot (article_id, type, quantite, cout_unitaire, note, auteur_id) VALUES ($1,'entree',$2,$3,'Stock initial',$4)`, [a.id, qte, cout, req.ctx.id]);
    return a;
  });
  await journaliser(req.ctx, { action: 'creation', entite: 'article', entiteId: r.id, libelle: `Article ${designation} créé${qte > 0 ? ` avec un stock initial de ${qte} ${unite}` : ''}` });
  res.status(201).json({ id: r.id });
}));
achatsRouter.delete('/depot/articles/:id', need('depot', 'valider'), wrap(async (req, res) => {
  if (!isUuid(req.params.id)) throw notFound();
  const a = (await q('SELECT id, designation FROM articles WHERE id = $1', [req.params.id])).rows[0]; if (!a) throw notFound();
  const stock = Number((await q('SELECT COALESCE(sum(quantite), 0) AS s FROM mouvements_depot WHERE article_id = $1', [a.id])).rows[0].s);
  if (stock !== 0) throw bad(`Il reste ${stock} en stock pour ${a.designation} : faites d'abord un inventaire à zéro.`);
  const r = await supprimerOuArchiver(q, 'articles', a.id);
  await journaliser(req.ctx, { action: 'suppression', entite: 'article', entiteId: a.id, libelle: libelleRetrait(`Article ${a.designation}`, r) });
  res.json(r);
}));
achatsRouter.put('/depot/articles/:id', need('depot', 'valider'), wrap(async (req, res) => {
  if (!isUuid(req.params.id)) throw notFound();
  const designation = str(req.body?.designation, 200); if (!designation) throw bad('Indiquez la désignation.');
  const seuil = Number(req.body?.seuil_alerte || 0); if (!Number.isFinite(seuil) || seuil < 0) throw bad('Seuil invalide.');
  const r = await q('UPDATE articles SET designation=$2, unite=$3, categorie=$4, seuil_alerte=$5, actif=$6 WHERE id=$1', [req.params.id, designation, str(req.body?.unite, 20) || 'u', str(req.body?.categorie, 60), seuil, req.body?.actif !== false]);
  if (!r.rowCount) throw notFound();
  res.json({ ok: true });
}));
// Inventaire : ajustement d'un stock compté
achatsRouter.post('/depot/articles/:id/ajuster', need('depot', 'valider'), wrap(async (req, res) => {
  if (!isUuid(req.params.id)) throw notFound();
  const compte = Number(req.body?.stock_compte); if (!Number.isFinite(compte) || compte < 0) throw bad('Quantité comptée invalide.');
  const a = (await q(`${stockSql} WHERE a.id = $1`, [req.params.id])).rows[0]; if (!a) throw notFound();
  const ecart = Math.round((compte - a.stock) * 1000) / 1000;
  if (ecart) await q(`INSERT INTO mouvements_depot (article_id, type, quantite, cout_unitaire, note, auteur_id) VALUES ($1,'ajustement',$2,$3,$4,$5)`, [a.id, ecart, a.cmup, str(req.body?.note, 200) || 'Inventaire', req.ctx.id]);
  await journaliser(req.ctx, { action: 'modification', entite: 'article', entiteId: a.id, libelle: `Inventaire ${a.designation} : ${a.stock} → ${compte} ${a.unite}` });
  res.json({ ok: true, ecart });
}));
achatsRouter.get('/depot/mouvements', need('depot', 'voir'), wrap(async (req, res) => {
  const params = []; let where = 'TRUE';
  if (req.query.article && isUuid(req.query.article)) { params.push(req.query.article); where += ` AND m.article_id = $${params.length}`; }
  const rows = (await q(`SELECT m.*, a.designation, a.unite, c.nom AS chantier_nom, u.nom AS auteur_nom FROM mouvements_depot m JOIN articles a ON a.id = m.article_id
    LEFT JOIN chantiers c ON c.id = m.chantier_id LEFT JOIN utilisateurs u ON u.id = m.auteur_id WHERE ${where} ORDER BY m.cree_le DESC LIMIT 200`, params)).rows;
  res.json(can(req.ctx, 'depot', 'montants') ? rows : rows.map(({ cout_unitaire, ...m }) => m));   // eslint-disable-line no-unused-vars
}));

// Demandes de matériel : le chef demande, le dépôt livre (sortie valorisée au coût moyen → dépense du chantier)
achatsRouter.get('/depot/demandes', need('depot', 'voir'), wrap(async (req, res) => {
  const [w, p] = filtreChantiers(req.ctx, 'd.chantier_id');
  const params = [...p]; let where = w;
  if (req.query.statut) { params.push(String(req.query.statut)); where += ` AND d.statut = $${params.length}`; }
  if (req.query.chantier && isUuid(req.query.chantier)) { params.push(req.query.chantier); where += ` AND d.chantier_id = $${params.length}`; }
  // un compte d'équipe ne voit que les demandes de son équipe
  if (req.ctx.equipeRestreinte) { params.push(req.ctx.equipeRestreinte); where += ` AND d.equipe_id = $${params.length}`; }
  const rows = (await q(`SELECT d.*, c.nom AS chantier_nom, u.nom AS auteur_nom, eq.nom AS equipe_nom, eq.couleur AS equipe_couleur, pb.libelle AS poste_libelle,
      COALESCE((SELECT json_agg(json_build_object('article_id', l.article_id, 'designation', a.designation, 'unite', a.unite, 'quantite', l.quantite, 'quantite_livree', l.quantite_livree,
        'stock', (SELECT COALESCE(sum(m.quantite), 0) FROM mouvements_depot m WHERE m.article_id = a.id)) ORDER BY a.designation)
        FROM demande_lignes l JOIN articles a ON a.id = l.article_id WHERE l.demande_id = d.id), '[]') AS lignes
    FROM demandes_materiel d JOIN chantiers c ON c.id = d.chantier_id LEFT JOIN utilisateurs u ON u.id = d.auteur_id
      LEFT JOIN equipes eq ON eq.id = d.equipe_id LEFT JOIN postes_budget pb ON pb.id = d.poste_id
    WHERE ${where} ORDER BY (d.statut = 'demandee') DESC, d.cree_le DESC LIMIT 100`, params)).rows;
  res.json(rows);
}));
achatsRouter.post('/chantiers/:id/demandes', need('depot', 'ajouter'), wrap(async (req, res) => {
  const c = await chantierAccessible(req.ctx, req.params.id);
  const lignes = req.body?.lignes;
  if (!Array.isArray(lignes) || !lignes.length) throw bad('Ajoutez au moins un article.');
  for (const l of lignes) {
    if (!(Number(l.quantite) > 0)) throw bad('Quantité invalide.');
    // Matériel hors catalogue : désignation + unité, ajouté au catalogue (stock 0) pour être acheté puis livré
    if (!l.article_id) {
      l.nouveau = { designation: str(l.designation, 200), unite: str(l.unite, 20) || 'u', categorie: str(l.categorie, 60) };
      if (!l.nouveau.designation) throw bad('Indiquez la désignation du matériel à ajouter.');
    } else if (!isUuid(l.article_id)) throw bad('Article invalide.');
  }
  const id = await tx(async (cl) => {
    for (const l of lignes) if (l.nouveau) {
      const n = l.nouveau;
      let a = (await cl.query('SELECT id, actif FROM articles WHERE lower(designation) = lower($1) AND unite = $2', [n.designation, n.unite])).rows[0];
      if (a && !a.actif) await cl.query('UPDATE articles SET actif = true WHERE id = $1', [a.id]);
      if (!a) a = (await cl.query('INSERT INTO articles (designation, unite, categorie) VALUES ($1,$2,$3) RETURNING id', [n.designation, n.unite, n.categorie || 'Autres'])).rows[0];
      l.article_id = a.id;
    }
    const vus = new Set(lignes.map((l) => l.article_id));
    if (vus.size !== lignes.length) throw bad('Un article figure deux fois dans la demande.');
    const arts = new Map((await cl.query('SELECT id, designation, unite FROM articles WHERE id = ANY($1) AND actif', [[...vus]])).rows.map((a) => [a.id, a]));
    if (arts.size !== vus.size) throw bad('Article inconnu.');
    const posteId = await posteDuChantier(cl, req.body?.poste_id, c.id, 'depot');
    // Demande pour une équipe sous-traitante : la sortie lui sera retenue (un compte d'équipe demande toujours pour la sienne)
    let equipeId = req.ctx.equipeRestreinte || req.body?.equipe_id || null;
    if (equipeId) {
      const e = isUuid(equipeId) ? (await cl.query('SELECT e.interne FROM equipes e JOIN chantier_equipes ce ON ce.equipe_id = e.id AND ce.chantier_id = $2 WHERE e.id = $1', [equipeId, c.id])).rows[0] : null;
      if (!e) throw bad('Cette équipe n\'est pas sur le chantier.');
      if (e.interne) equipeId = null;
    }
    const d = (await cl.query('INSERT INTO demandes_materiel (chantier_id, note, auteur_id, poste_id, equipe_id) VALUES ($1,$2,$3,$4,$5) RETURNING id', [c.id, str(req.body?.note, 500), req.ctx.id, posteId, equipeId])).rows[0];
    for (const l of lignes) await cl.query('INSERT INTO demande_lignes (demande_id, article_id, quantite) VALUES ($1,$2,$3)', [d.id, l.article_id, Number(l.quantite)]);
    const mid = await publier(cl, { chantierId: c.id, salon: 'budget', auteurId: req.ctx.id, texte: str(req.body?.note, 500), objetType: 'mouvement', objetId: d.id,
      resume: { libelle: 'Demande de matériel au dépôt', lignes: lignes.map((l) => ({ article: arts.get(l.article_id).designation, unite: arts.get(l.article_id).unite, quantite: Number(l.quantite) })) } });
    await cl.query('UPDATE demandes_materiel SET message_id = $2 WHERE id = $1', [d.id, mid]);
    return d.id;
  });
  res.status(201).json({ id });
}));
achatsRouter.post('/depot/demandes/:id/livrer', need('depot', 'valider'), wrap(async (req, res) => {
  if (!isUuid(req.params.id)) throw notFound();
  const d = (await q('SELECT * FROM demandes_materiel WHERE id = $1', [req.params.id])).rows[0];
  if (!d || !voitChantier(req.ctx, d.chantier_id)) throw notFound();
  if (d.statut !== 'demandee') throw bad('Cette demande est déjà traitée.');
  const livre = req.body?.quantites || {};
  const total = await tx(async (cl) => {
    const lignes = (await cl.query('SELECT l.*, a.designation, a.unite, a.cmup FROM demande_lignes l JOIN articles a ON a.id = l.article_id WHERE l.demande_id = $1 FOR UPDATE OF a', [d.id])).rows;
    let valeur = 0; const resume = [];
    for (const l of lignes) {
      const qte = livre[l.article_id] !== undefined ? Number(livre[l.article_id]) : Number(l.quantite);
      if (!Number.isFinite(qte) || qte < 0) throw bad('Quantité livrée invalide.');
      if (!qte) { await cl.query('UPDATE demande_lignes SET quantite_livree = 0 WHERE demande_id = $1 AND article_id = $2', [d.id, l.article_id]); continue; }
      const stock = Number((await cl.query('SELECT COALESCE(sum(quantite), 0) AS s FROM mouvements_depot WHERE article_id = $1', [l.article_id])).rows[0].s);
      if (qte > stock + 1e-9) throw bad(`Stock insuffisant pour « ${l.designation} » : ${stock} ${l.unite} au dépôt.`);
      await cl.query(`INSERT INTO mouvements_depot (article_id, type, quantite, cout_unitaire, chantier_id, demande_id, auteur_id, poste_id, equipe_id) VALUES ($1,'sortie',$2,$3,$4,$5,$6,$7,$8)`,
        [l.article_id, -qte, l.cmup, d.chantier_id, d.id, req.ctx.id, d.poste_id, d.equipe_id]);
      await cl.query('UPDATE demande_lignes SET quantite_livree = $3 WHERE demande_id = $1 AND article_id = $2', [d.id, l.article_id, qte]);
      valeur += qte * Number(l.cmup); resume.push({ article: l.designation, unite: l.unite, quantite: qte });
    }
    if (!resume.length) throw bad('Rien à livrer.');
    await cl.query(`UPDATE demandes_materiel SET statut = 'livree', traite_par = $2, traite_le = now() WHERE id = $1`, [d.id, req.ctx.id]);
    await publier(cl, { chantierId: d.chantier_id, salon: 'budget', auteurId: req.ctx.id, objetType: 'mouvement', objetId: d.id,
      resume: { libelle: 'Matériel livré depuis le dépôt', lignes: resume, montant: round2(valeur) } });
    return round2(valeur);
  });
  await journaliser(req.ctx, { action: 'validation', entite: 'demande', entiteId: d.id, libelle: `Matériel livré au chantier depuis le dépôt (${dhs(total)} HT au coût moyen)` });
  res.json({ ok: true, valeur: total });
}));
achatsRouter.post('/depot/demandes/:id/refuser', need('depot', 'valider'), wrap(async (req, res) => {
  if (!isUuid(req.params.id)) throw notFound();
  const d = (await q('SELECT * FROM demandes_materiel WHERE id = $1', [req.params.id])).rows[0];
  if (!d || !voitChantier(req.ctx, d.chantier_id)) throw notFound();
  if (d.statut !== 'demandee') throw bad('Cette demande est déjà traitée.');
  const motif = str(req.body?.motif, 300) || 'Refusée';
  await tx(async (cl) => {
    await cl.query(`UPDATE demandes_materiel SET statut = 'refusee', motif_refus = $2, traite_par = $3, traite_le = now() WHERE id = $1`, [d.id, motif, req.ctx.id]);
    await publier(cl, { chantierId: d.chantier_id, salon: 'budget', auteurId: req.ctx.id, texte: `Demande de matériel refusée : ${motif}` });
  });
  res.json({ ok: true });
}));
// Le demandeur (ou le dépôt) annule une demande encore en attente : elle passe « refusée » avec le motif d'annulation.
achatsRouter.post('/depot/demandes/:id/annuler', need('depot', 'voir'), wrap(async (req, res) => {
  if (!isUuid(req.params.id)) throw notFound();
  const d = (await q('SELECT * FROM demandes_materiel WHERE id = $1', [req.params.id])).rows[0];
  if (!d || !voitChantier(req.ctx, d.chantier_id)) throw notFound();
  if (d.statut !== 'demandee') throw bad('Cette demande est déjà traitée.');
  if (d.auteur_id !== req.ctx.id && !can(req.ctx, 'depot', 'valider')) throw forbidden('Seul le demandeur ou le dépôt peut annuler cette demande.');
  await tx(async (cl) => {
    await cl.query(`UPDATE demandes_materiel SET statut = 'refusee', motif_refus = $2, traite_par = $3, traite_le = now() WHERE id = $1`, [d.id, `Annulée par ${req.ctx.nom}`, req.ctx.id]);
    await publier(cl, { chantierId: d.chantier_id, salon: 'budget', auteurId: req.ctx.id, texte: 'Demande de matériel annulée' });
  });
  res.json({ ok: true });
}));
export { jj, aujourdhui };
