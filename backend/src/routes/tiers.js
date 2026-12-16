// Lot 5 : clients et leurs projets (vision client : encours, relevé, synthèse par projet) ; fiche et compte fournisseur.
import { Router } from 'express';
import { q, tx } from '../db.js';
import { wrap, bad, notFound, str, isUuid, round2, supprimerOuArchiver, libelleRetrait } from '../util.js';
import { need, needAny, can } from '../perms.js';
import { journaliser } from '../audit.js';
import { depensesParChantier } from './chantiers.js';

export const tiersRouter = Router();
const v = (b, k, max) => str(b[k], max);

// ---------------------------------------------------------------- Clients
function lireClient(b) {
  const nom = v(b, 'nom', 200); if (!nom) throw bad('Indiquez le nom du client.');
  const ice = str(b.ice, 20)?.replace(/\D/g, '') || null;
  if (ice && ice.length !== 15) throw bad('L\'ICE compte 15 chiffres.');
  const delai = b.delai_paiement_jours === '' || b.delai_paiement_jours == null ? 60 : Number(b.delai_paiement_jours);
  if (!Number.isInteger(delai) || delai < 0 || delai > 365) throw bad('Délai de paiement invalide.');
  return { nom, type: ['prive', 'public', 'particulier'].includes(b.type) ? b.type : 'prive', ice, if_fiscal: v(b, 'if_fiscal', 30), rc: v(b, 'rc', 30),
    contact: v(b, 'contact', 120), telephone: v(b, 'telephone', 40), email: v(b, 'email', 120), adresse: v(b, 'adresse', 300), ville: v(b, 'ville', 80),
    delai_paiement_jours: delai, notes: v(b, 'notes', 1000), actif: b.actif !== false };
}

// Compte client : décomptes envoyés (TTC) − encaissements ; retenue de garantie du dernier décompte de chaque chantier
const SQL_COMPTE_CLIENT = `
  WITH ch AS (SELECT c.id FROM chantiers c JOIN projets p ON p.id = c.projet_id WHERE p.client_id = $1),
  dec AS (SELECT d.* FROM decomptes d WHERE d.chantier_id IN (SELECT id FROM ch) AND d.statut IN ('envoye', 'paye'))
  SELECT
    COALESCE((SELECT sum(net_a_payer_ttc) FROM dec), 0) AS facture,
    COALESCE((SELECT sum(e.montant) FROM echeances e WHERE e.objet_type = 'decompte' AND e.statut = 'reglee' AND e.objet_id IN (SELECT id FROM dec)), 0)
      + COALESCE((SELECT sum(o.montant) FROM operations_bancaires o WHERE o.client_id = $1 AND o.echeance_id IS NULL AND NOT o.annulee AND o.sens = 'credit'), 0) AS encaisse,
    COALESCE((SELECT sum(d.retenue) FROM dec d WHERE d.numero = (SELECT max(x.numero) FROM dec x WHERE x.chantier_id = d.chantier_id)), 0) AS retenue,
    COALESCE((SELECT sum(e.montant) FROM echeances e WHERE e.objet_type = 'decompte' AND e.statut = 'a_venir' AND e.date_echeance < current_date AND e.objet_id IN (SELECT id FROM dec)), 0) AS echu`;

async function compteClient(id) {
  const r = (await q(SQL_COMPTE_CLIENT, [id])).rows[0];
  const facture = round2(r.facture), encaisse = round2(r.encaisse);
  return { facture, encaisse, reste: round2(facture - encaisse), retenue: round2(r.retenue), echu: round2(r.echu) };
}

tiersRouter.get('/clients', needAny([['clients', 'voir'], ['chantiers', 'modifier'], ['chantiers', 'ajouter']]), wrap(async (req, res) => {
  const t = str(req.query.q, 80);
  const rows = (await q(`SELECT cl.*, (SELECT count(*) FROM projets p WHERE p.client_id = cl.id)::int AS nb_projets,
      (SELECT count(*) FROM chantiers c JOIN projets p ON p.id = c.projet_id WHERE p.client_id = cl.id AND c.statut <> 'termine')::int AS chantiers_actifs
    FROM clients cl WHERE ($1::text IS NULL OR cl.nom ILIKE '%' || $1 || '%' OR cl.ice = $1 OR cl.code ILIKE $1) ORDER BY cl.actif DESC, cl.nom`, [t])).rows;
  if (can(req.ctx, 'clients', 'montants')) for (const c of rows) c.compte = await compteClient(c.id);
  res.json(rows);
}));

tiersRouter.get('/clients/:id', need('clients', 'voir'), wrap(async (req, res) => {
  if (!isUuid(req.params.id)) throw notFound();
  const c = (await q('SELECT * FROM clients WHERE id = $1', [req.params.id])).rows[0];
  if (!c) throw notFound();
  const montants = can(req.ctx, 'clients', 'montants');
  c.projets = (await q(`SELECT p.* FROM projets p WHERE p.client_id = $1 ORDER BY (p.statut = 'termine'), p.cree_le DESC`, [c.id])).rows;
  const chantiers = (await q(`SELECT c.id, c.code, c.nom, c.statut, c.avancement, c.projet_id, c.montant_marche_ht, c.ville,
      (SELECT d.travaux_cumules_ht FROM decomptes d WHERE d.chantier_id = c.id AND d.statut IN ('envoye', 'paye') ORDER BY d.numero DESC LIMIT 1) AS travaux_ht
    FROM chantiers c JOIN projets p ON p.id = c.projet_id WHERE p.client_id = $1 ORDER BY c.code`, [c.id])).rows;
  const dep = await depensesParChantier(chantiers.map((x) => x.id));
  for (const ch of chantiers) {
    ch.depenses_ht = round2(dep[ch.id] || 0); ch.travaux_ht = round2(ch.travaux_ht || 0);
    if (!montants) { delete ch.montant_marche_ht; delete ch.depenses_ht; delete ch.travaux_ht; }
  }
  // Synthèse par projet : marchés, travaux réalisés (décomptés), dépenses, marge
  for (const p of c.projets) {
    p.chantiers = chantiers.filter((x) => x.projet_id === p.id);
    if (montants) {
      const s = (k) => round2(p.chantiers.reduce((t, x) => t + Number(x[k] || 0), 0));
      p.synthese = { marche_ht: s('montant_marche_ht'), travaux_ht: s('travaux_ht'), depenses_ht: s('depenses_ht') };
      p.synthese.marge_ht = round2(p.synthese.travaux_ht - p.synthese.depenses_ht);
      p.synthese.reste_a_realiser_ht = round2(p.synthese.marche_ht - p.synthese.travaux_ht);
    }
  }
  if (montants) {
    c.compte = await compteClient(c.id);
    // Relevé : décomptes envoyés (dû) et encaissements, par date
    c.releve = (await q(`
      SELECT d.envoye_le AS date, 'decompte' AS type, 'Décompte n° ' || d.numero || ' — ' || ch.nom AS libelle, d.net_a_payer_ttc AS debit, NULL::numeric AS credit, d.id AS ref_id, ch.id AS chantier_id
        FROM decomptes d JOIN chantiers ch ON ch.id = d.chantier_id JOIN projets p ON p.id = ch.projet_id WHERE p.client_id = $1 AND d.statut IN ('envoye', 'paye')
      UNION ALL
      SELECT e.reglee_le, 'encaissement', e.libelle || COALESCE(' — ' || e.mode, '') || COALESCE(' n° ' || e.reference, ''), NULL, e.montant, e.id, e.chantier_id
        FROM echeances e JOIN decomptes d ON d.id = e.objet_id AND e.objet_type = 'decompte' JOIN chantiers ch ON ch.id = d.chantier_id JOIN projets p ON p.id = ch.projet_id
        WHERE p.client_id = $1 AND e.statut = 'reglee'
      UNION ALL
      SELECT o.date_operation, 'encaissement', o.libelle || COALESCE(' n° ' || o.reference, ''), NULL, o.montant, o.id, o.chantier_id
        FROM operations_bancaires o WHERE o.client_id = $1 AND o.echeance_id IS NULL AND NOT o.annulee AND o.sens = 'credit'
      ORDER BY 1, 2 DESC`, [c.id])).rows;
    let solde = 0;
    for (const l of c.releve) { solde = round2(solde + Number(l.debit || 0) - Number(l.credit || 0)); l.solde = solde; }
    c.a_encaisser = (await q(`SELECT e.id, e.libelle, e.montant, e.date_echeance, e.date_echeance < current_date AS en_retard, ch.nom AS chantier_nom
      FROM echeances e JOIN decomptes d ON d.id = e.objet_id AND e.objet_type = 'decompte' JOIN chantiers ch ON ch.id = d.chantier_id JOIN projets p ON p.id = ch.projet_id
      WHERE p.client_id = $1 AND e.statut = 'a_venir' ORDER BY e.date_echeance`, [c.id])).rows;
  }
  res.json(c);
}));

tiersRouter.post('/clients', need('clients', 'ajouter'), wrap(async (req, res) => {
  const c = lireClient(req.body || {});
  const id = await tx(async (cl) => {
    await cl.query('LOCK TABLE clients IN SHARE ROW EXCLUSIVE MODE');
    const n = (await cl.query(`SELECT COALESCE(max(substring(code from 'CL-(\\d+)')::int), 0) + 1 AS n FROM clients`)).rows[0].n;
    const cols = Object.keys(c);
    return (await cl.query(`INSERT INTO clients (code, ${cols.join(', ')}) VALUES ($1, ${cols.map((_, i) => '$' + (i + 2)).join(', ')}) RETURNING id`,
      ['CL-' + String(n).padStart(2, '0'), ...Object.values(c)])).rows[0].id;
  });
  await journaliser(req.ctx, { action: 'creation', entite: 'client', entiteId: id, libelle: `Client ${c.nom} ajouté` });
  res.status(201).json({ id });
}));

tiersRouter.put('/clients/:id', need('clients', 'modifier'), wrap(async (req, res) => {
  if (!isUuid(req.params.id)) throw notFound();
  const c = lireClient(req.body || {});
  const r = await q(`UPDATE clients SET ${Object.keys(c).map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE id = $1`, [req.params.id, ...Object.values(c)]);
  if (!r.rowCount) throw notFound();
  // le nom du client est repris comme maître d'ouvrage de ses chantiers (décomptes)
  await q('UPDATE chantiers SET maitre_ouvrage = $2 WHERE projet_id IN (SELECT id FROM projets WHERE client_id = $1)', [req.params.id, c.nom]);
  res.json({ ok: true });
}));

// ---------------------------------------------------------------- Projets
function lireProjet(b) {
  const nom = v(b, 'nom', 200); if (!nom) throw bad('Indiquez le nom du projet.');
  if (!isUuid(b.client_id)) throw bad('Choisissez le client.');
  return { client_id: b.client_id, nom, description: v(b, 'description', 1000), ville: v(b, 'ville', 80),
    statut: ['en_preparation', 'en_cours', 'suspendu', 'termine'].includes(b.statut) ? b.statut : 'en_cours',
    date_debut: /^\d{4}-\d{2}-\d{2}$/.test(b.date_debut || '') ? b.date_debut : null };
}
tiersRouter.get('/projets', needAny([['clients', 'voir'], ['chantiers', 'modifier'], ['chantiers', 'ajouter']]), wrap(async (req, res) => {
  res.json((await q(`SELECT p.id, p.code, p.nom, p.statut, p.client_id, cl.nom AS client_nom FROM projets p JOIN clients cl ON cl.id = p.client_id
    ORDER BY (p.statut = 'termine'), cl.nom, p.nom`)).rows);
}));
tiersRouter.post('/projets', need('clients', 'ajouter'), wrap(async (req, res) => {
  const p = lireProjet(req.body || {});
  if (!(await q('SELECT 1 FROM clients WHERE id = $1', [p.client_id])).rows[0]) throw bad('Client introuvable.');
  const id = await tx(async (cl) => {
    await cl.query('LOCK TABLE projets IN SHARE ROW EXCLUSIVE MODE');
    const n = (await cl.query(`SELECT COALESCE(max(substring(code from 'PR-(\\d+)')::int), 0) + 1 AS n FROM projets`)).rows[0].n;
    const cols = Object.keys(p);
    return (await cl.query(`INSERT INTO projets (code, ${cols.join(', ')}) VALUES ($1, ${cols.map((_, i) => '$' + (i + 2)).join(', ')}) RETURNING id`,
      ['PR-' + String(n).padStart(2, '0'), ...Object.values(p)])).rows[0].id;
  });
  await journaliser(req.ctx, { action: 'creation', entite: 'projet', entiteId: id, libelle: `Projet ${p.nom} ajouté` });
  res.status(201).json({ id });
}));
tiersRouter.delete('/clients/:id', need('clients', 'modifier'), wrap(async (req, res) => {
  if (!isUuid(req.params.id)) throw notFound();
  const c = (await q('SELECT id, nom FROM clients WHERE id = $1', [req.params.id])).rows[0]; if (!c) throw notFound();
  const r = await supprimerOuArchiver(q, 'clients', c.id);
  await journaliser(req.ctx, { action: 'suppression', entite: 'client', entiteId: c.id, libelle: libelleRetrait(`Client ${c.nom}`, r) });
  res.json(r);
}));
tiersRouter.delete('/projets/:id', need('clients', 'modifier'), wrap(async (req, res) => {
  if (!isUuid(req.params.id)) throw notFound();
  const p = (await q('SELECT id, nom FROM projets WHERE id = $1', [req.params.id])).rows[0]; if (!p) throw notFound();
  const n = (await q('SELECT count(*)::int AS n FROM chantiers WHERE projet_id = $1', [p.id])).rows[0].n;
  if (n) throw bad(`Ce projet a ${n} chantier(s) : rattachez-les à un autre projet ou supprimez-les d'abord.`);
  await q('DELETE FROM projets WHERE id = $1', [p.id]);
  await journaliser(req.ctx, { action: 'suppression', entite: 'projet', entiteId: p.id, libelle: `Projet ${p.nom} supprimé` });
  res.json({ supprime: true });
}));
tiersRouter.put('/projets/:id', need('clients', 'modifier'), wrap(async (req, res) => {
  if (!isUuid(req.params.id)) throw notFound();
  const p = lireProjet(req.body || {});
  const r = await q(`UPDATE projets SET ${Object.keys(p).map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE id = $1`, [req.params.id, ...Object.values(p)]);
  if (!r.rowCount) throw notFound();
  await q('UPDATE chantiers SET maitre_ouvrage = (SELECT nom FROM clients WHERE id = $2) WHERE projet_id = $1', [req.params.id, p.client_id]);
  res.json({ ok: true });
}));

// ---------------------------------------------------------------- Fournisseurs : fiche et compte
async function compteFournisseur(id) {
  const r = (await q(`SELECT
      COALESCE((SELECT sum(montant_ttc) FROM factures WHERE fournisseur_id = $1 AND statut = 'validee'), 0) AS facture,
      COALESCE((SELECT sum(montant) FROM echeances WHERE fournisseur_id = $1 AND sens = 'payer' AND statut = 'reglee'), 0)
        + COALESCE((SELECT sum(montant) FROM operations_bancaires WHERE fournisseur_id = $1 AND echeance_id IS NULL AND NOT annulee AND sens = 'debit'), 0) AS paye,
      COALESCE((SELECT sum(montant) FROM echeances WHERE fournisseur_id = $1 AND sens = 'payer' AND statut = 'a_venir'), 0) AS a_venir,
      COALESCE((SELECT sum(montant) FROM echeances WHERE fournisseur_id = $1 AND sens = 'payer' AND statut = 'a_venir' AND date_echeance < current_date), 0) AS en_retard`, [id])).rows[0];
  return { facture: round2(r.facture), paye: round2(r.paye), reste: round2(r.facture - r.paye), a_venir: round2(r.a_venir), en_retard: round2(r.en_retard) };
}

tiersRouter.get('/fournisseurs/:id', needAny([['fournisseurs', 'voir'], ['factures', 'voir']]), wrap(async (req, res) => {
  if (!isUuid(req.params.id)) throw notFound();
  const f = (await q('SELECT * FROM fournisseurs WHERE id = $1', [req.params.id])).rows[0];
  if (!f) throw notFound();
  const montants = can(req.ctx, 'fournisseurs', 'montants') || can(req.ctx, 'factures', 'montants');
  f.factures = (await q(`SELECT x.id, x.numero, x.date_facture, x.montant_ht, x.montant_ttc, x.statut, c.nom AS chantier_nom, x.destination,
      e.statut AS echeance_statut, e.date_echeance, e.reglee_le
    FROM factures x JOIN chantiers c ON c.id = x.chantier_id LEFT JOIN echeances e ON e.id = x.echeance_id
    WHERE x.fournisseur_id = $1 AND x.statut IN ('validee', 'a_verifier') ORDER BY x.date_facture DESC NULLS LAST LIMIT 300`, [f.id])).rows;
  f.par_chantier = (await q(`SELECT c.nom, count(*)::int AS nb, sum(x.montant_ttc) AS ttc FROM factures x JOIN chantiers c ON c.id = x.chantier_id
    WHERE x.fournisseur_id = $1 AND x.statut = 'validee' GROUP BY c.nom ORDER BY ttc DESC NULLS LAST`, [f.id])).rows;
  if (montants) {
    f.compte = await compteFournisseur(f.id);
    f.echeances = (await q(`SELECT e.id, e.libelle, e.montant, e.date_echeance, e.statut, e.reglee_le, e.mode, e.reference, c.nom AS chantier_nom,
        e.date_echeance < current_date AND e.statut = 'a_venir' AS en_retard
      FROM echeances e JOIN chantiers c ON c.id = e.chantier_id WHERE e.fournisseur_id = $1 AND e.statut <> 'annulee' ORDER BY e.statut = 'reglee', e.date_echeance`, [f.id])).rows;
    f.releve = (await q(`
      SELECT x.date_facture AS date, 'facture' AS type, 'Facture ' || COALESCE(x.numero, 's/n') || ' — ' || c.nom AS libelle, NULL::numeric AS debit, x.montant_ttc AS credit
        FROM factures x JOIN chantiers c ON c.id = x.chantier_id WHERE x.fournisseur_id = $1 AND x.statut = 'validee'
      UNION ALL
      SELECT e.reglee_le, 'reglement', e.libelle || COALESCE(' — ' || e.mode, '') || COALESCE(' n° ' || e.reference, ''), e.montant, NULL
        FROM echeances e WHERE e.fournisseur_id = $1 AND e.sens = 'payer' AND e.statut = 'reglee'
      UNION ALL
      SELECT o.date_operation, 'reglement', o.libelle || COALESCE(' n° ' || o.reference, ''), o.montant, NULL
        FROM operations_bancaires o WHERE o.fournisseur_id = $1 AND o.echeance_id IS NULL AND NOT o.annulee AND o.sens = 'debit'
      ORDER BY 1 NULLS FIRST, 2`, [f.id])).rows;
    let solde = 0;
    for (const l of f.releve) { solde = round2(solde + Number(l.credit || 0) - Number(l.debit || 0)); l.solde = solde; }
  } else f.factures.forEach((x) => { delete x.montant_ht; delete x.montant_ttc; });
  res.json(f);
}));

// Liste des fournisseurs avec leur compte (dû, à venir, en retard)
tiersRouter.get('/fournisseurs-comptes', needAny([['fournisseurs', 'voir'], ['factures', 'voir']]), wrap(async (req, res) => {
  const montants = can(req.ctx, 'fournisseurs', 'montants') || can(req.ctx, 'factures', 'montants');
  const rows = (await q(`SELECT f.id, f.nom, f.ice, f.telephone, f.ville, (SELECT count(*) FROM factures x WHERE x.fournisseur_id = f.id AND x.statut = 'validee')::int AS nb_factures
    FROM fournisseurs f ORDER BY f.nom`)).rows;
  if (montants) for (const f of rows) f.compte = await compteFournisseur(f.id);
  res.json(rows);
}));
