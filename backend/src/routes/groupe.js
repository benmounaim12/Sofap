// Synthèse pour le portail du groupe (groupe.jalili.ma) — lecture seule.
// Accès par jeton partagé (variable GROUPE_TOKEN) : sans jeton configuré, la route n'existe pas.
import { Router } from 'express';
import { timingSafeEqual, createHash } from 'node:crypto';
import { q } from '../db.js';
import { wrap } from '../util.js';

export const groupeRouter = Router();

const h = (s) => createHash('sha256').update(String(s)).digest();
function jetonGroupe(req, res, next) {
  const attendu = process.env.GROUPE_TOKEN;
  if (!attendu || attendu.length < 32) return res.status(404).json({ error: 'Route inconnue.' });
  const recu = (req.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!recu || !timingSafeEqual(h(recu), h(attendu))) return res.status(401).json({ error: 'Jeton invalide.' });
  res.setHeader('Cache-Control', 'no-store');
  next();
}
const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const n = (x) => Math.round(Number(x || 0) * 100) / 100;
const fr = (x) => n(x).toLocaleString('fr-FR');
const SIGNE_OP = `CASE WHEN o.sens = 'credit' THEN o.montant ELSE -o.montant END`;

groupeRouter.get('/groupe/synthese', jetonGroupe, wrap(async (req, res) => {
  const au = isDate(req.query.au) ? req.query.au : new Date().toISOString().slice(0, 10);
  const du = isDate(req.query.du) ? req.query.du : au.slice(0, 8) + '01';
  const soc = (await q(`SELECT raison_sociale, ville FROM parametres_societe WHERE id = 1`)).rows[0] || {};

  const comptes = (await q(`SELECT c.nom, c.type,
      round(c.solde_initial + COALESCE(sum(${SIGNE_OP}) FILTER (WHERE NOT o.annulee AND o.date_operation >= c.date_solde_initial), 0), 2)::float AS solde,
      count(o.id) FILTER (WHERE NOT o.annulee AND NOT o.rapproche AND c.type = 'banque')::int AS a_rapprocher
    FROM comptes_bancaires c LEFT JOIN operations_bancaires o ON o.compte_id = c.id WHERE c.actif GROUP BY c.id ORDER BY c.type, c.principal DESC, c.nom`)).rows;

  // Activité : travaux décomptés HT (décomptes envoyés ou payés), par mois de situation
  const DEC = `SELECT * FROM decomptes WHERE statut IN ('envoye', 'paye')`;
  const travaux = (await q(`SELECT COALESCE(sum(ce_decompte_ht), 0) AS m, count(*)::int AS nb FROM (${DEC}) d WHERE date_situation BETWEEN $1 AND $2`, [du, au])).rows[0];
  const mensuel = (await q(`SELECT to_char(m, 'YYYY-MM') AS mois, COALESCE((SELECT sum(ce_decompte_ht) FROM (${DEC}) d WHERE date_trunc('month', d.date_situation) = m), 0) AS montant
    FROM generate_series(date_trunc('month', $1::date) - interval '11 months', date_trunc('month', $1::date), interval '1 month') m ORDER BY m`, [au])).rows;
  const encaisse = (await q(`SELECT COALESCE(sum(montant), 0) AS m FROM echeances WHERE sens = 'encaisser' AND statut = 'reglee' AND reglee_le BETWEEN $1 AND $2`, [du, au])).rows[0].m;

  // Encours et dettes : échéances non réglées
  const ech = (await q(`SELECT sens, COALESCE(sum(montant), 0) AS total, COALESCE(sum(montant) FILTER (WHERE date_echeance < current_date), 0) AS echu,
      count(*) FILTER (WHERE date_echeance < current_date)::int AS nb_echues
    FROM echeances WHERE statut = 'a_venir' GROUP BY sens`)).rows;
  const e = (s) => ech.find((x) => x.sens === s) || { total: 0, echu: 0, nb_echues: 0 };

  const ch = (await q(`SELECT count(*) FILTER (WHERE statut = 'en_cours')::int AS en_cours, count(*) FILTER (WHERE statut = 'en_preparation')::int AS prep,
      COALESCE(sum(montant_marche_ht) FILTER (WHERE statut IN ('en_cours', 'en_preparation', 'suspendu')), 0) AS marches,
      count(*) FILTER (WHERE statut = 'en_cours' AND date_fin_prevue < current_date)::int AS en_retard FROM chantiers`)).rows[0];
  const dep = (await q(`SELECT COALESCE(sum(montant_ht), 0) AS m FROM v_depenses_chantier WHERE jour BETWEEN $1 AND $2`, [du, au])).rows[0].m;
  const aVerifier = (await q(`SELECT count(*)::int AS n FROM factures WHERE statut = 'a_verifier'`)).rows[0].n;

  const indicateurs = [
    { libelle: 'Chantiers en cours', valeur: ch.en_cours, note: ch.prep ? `${ch.prep} en préparation` : null },
    { libelle: 'Marchés en cours HT', valeur: n(ch.marches), unite: 'Dhs' },
    { libelle: 'Dépenses chantiers HT', valeur: n(dep), unite: 'Dhs', note: 'main-d\'œuvre, gasoil, factures, dépôt' },
  ];
  const alertes = [];
  if (e('encaisser').nb_echues) alertes.push({ niveau: 'rouge', texte: `${e('encaisser').nb_echues} encaissement(s) client en retard : ${fr(e('encaisser').echu)} Dhs`, lien: '/echeances' });
  if (e('payer').nb_echues) alertes.push({ niveau: 'rouge', texte: `${e('payer').nb_echues} paiement(s) en retard : ${fr(e('payer').echu)} Dhs`, lien: '/echeances' });
  if (ch.en_retard) alertes.push({ niveau: 'orange', texte: `${ch.en_retard} chantier(s) au-delà de la date de fin prévue`, lien: '/' });
  if (aVerifier) alertes.push({ niveau: 'orange', texte: `${aVerifier} facture(s) fournisseur à vérifier`, lien: '/factures' });
  const aRappr = comptes.reduce((s, c) => s + c.a_rapprocher, 0);
  if (aRappr) alertes.push({ niveau: 'gris', texte: `${aRappr} opération(s) bancaire(s) à rapprocher`, lien: '/banque' });

  const total = (t) => n(comptes.filter((c) => c.type === t).reduce((s, c) => s + c.solde, 0));
  res.json({
    version: 1, application: 'sofap', societe: soc.raison_sociale, ville: soc.ville, genere_le: new Date().toISOString(),
    periode: { du, au },
    tresorerie: { total: n(total('banque') + total('caisse')), banques: total('banque'), caisses: total('caisse'), comptes: comptes.map(({ nom, type, solde }) => ({ nom, type, solde })) },
    activite: { libelle: 'Travaux décomptés HT', montant: n(travaux.m), detail: travaux.nb ? [{ libelle: `${travaux.nb} décompte(s)`, montant: n(travaux.m) }] : [] },
    mensuel_libelle: 'Travaux décomptés HT', encaissements: n(encaisse),
    mensuel: mensuel.map((m) => ({ mois: m.mois, montant: n(m.montant) })),
    encours_clients: { total: n(e('encaisser').total), echu: n(e('encaisser').echu) },
    dettes_fournisseurs: { total: n(e('payer').total), echu: n(e('payer').echu) },
    indicateurs, alertes,
  });
}));
