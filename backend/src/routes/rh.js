// Module RH : personnel (avec pointage de présence), ouvriers déclarés à la CNSS, paie mensuelle marocaine.
// La charge compte à la validation de la paie ; les règlements (salaires, CNSS, IR) se saisissent au registre de caisse.
import { Router } from 'express';
import { q, tx } from '../db.js';
import { wrap, bad, notFound, str, money, isDate, isUuid, round2 } from '../util.js';
import { need, can, equipeInterneId } from '../perms.js';
import { journaliser, dhs } from '../audit.js';
import { calculerBulletin, fusionnerParametres, PARAMETRES_DEFAUT } from '../paie-maroc.js';

export const rhRouter = Router();

const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
export const libPeriode = (d) => { const s = String(d).slice(0, 10); return `${MOIS[Number(s.slice(5, 7)) - 1]} ${s.slice(0, 4)}`; };
const finMois = (periode) => { const d = new Date(String(periode).slice(0, 10) + 'T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + 1); d.setUTCDate(0); return d.toISOString().slice(0, 10); };
const num = (v, min = 0, max = 1e9) => { const x = Number(String(v ?? '').replace(',', '.')); return Number.isFinite(x) ? Math.min(Math.max(x, min), max) : 0; };
const ETATS = ['present', 'demi', 'absent', 'conge', 'maladie', 'ferie'];

async function parametres() {
  return fusionnerParametres((await q('SELECT valeurs FROM paie_parametres WHERE id = 1')).rows[0]?.valeurs);
}

// ---------------------------------------------------------------- Paramètres
rhRouter.get('/rh/parametres', need('rh', 'voir'), wrap(async (_req, res) => res.json({ valeurs: await parametres(), defaut: PARAMETRES_DEFAUT })));

const CLES_NUM = Object.keys(PARAMETRES_DEFAUT).filter((k) => typeof PARAMETRES_DEFAUT[k] === 'number');
function nettoyerParametres(b) {
  const out = {};
  for (const k of CLES_NUM) if (b[k] !== undefined && b[k] !== '') out[k] = num(b[k], 0, 1e7);
  if (b.fp_apres_cotisations !== undefined) out.fp_apres_cotisations = b.fp_apres_cotisations === true || b.fp_apres_cotisations === 'true';
  if (Array.isArray(b.ir_bareme)) {
    const t = b.ir_bareme.map((l) => [l[0] === null || l[0] === '' ? null : num(l[0]), num(l[1], 0, 100), num(l[2])]);
    if (!t.length || t[t.length - 1][0] !== null) throw bad('La dernière tranche du barème IR doit être « au-delà » (sans plafond).');
    out.ir_bareme = t;
  }
  if (Array.isArray(b.anciennete)) out.anciennete = b.anciennete.map((l) => [num(l[0], 0, 60), num(l[1], 0, 100)]).sort((a, c) => a[0] - c[0]);
  if (out.jours_mois === 0 || out.heures_mois === 0) throw bad('Les jours et heures du mois doivent être supérieurs à zéro.');
  return out;
}
rhRouter.put('/rh/parametres', need('rh', 'valider'), wrap(async (req, res) => {
  await q('UPDATE paie_parametres SET valeurs = $1, modifie_par = $2, modifie_le = now() WHERE id = 1', [JSON.stringify(nettoyerParametres(req.body || {})), req.ctx.id]);
  await journaliser(req.ctx, { action: 'modification', entite: 'paie_parametres', libelle: 'Modification des paramètres de paie (taux CNSS / AMO / IR)' });
  res.json({ valeurs: await parametres() });
}));

// ---------------------------------------------------------------- Personnel
const SEL_PERS = `SELECT p.*, to_char(p.date_embauche, 'YYYY-MM-DD') AS date_embauche, to_char(p.date_sortie, 'YYYY-MM-DD') AS date_sortie, c.nom AS chantier_nom,
  (SELECT count(*) FROM rh_bulletins b WHERE b.personnel_id = p.id)::int AS nb_bulletins FROM personnel p LEFT JOIN chantiers c ON c.id = p.chantier_id`;
const sansMontants = (ctx, r) => (can(ctx, 'rh', 'montants') ? r : (({ salaire_base, primes_fixes, mutuelle, ...x }) => x)(r)); // eslint-disable-line no-unused-vars

rhRouter.get('/rh/personnel', need('rh', 'voir'), wrap(async (req, res) => {
  res.json((await q(`${SEL_PERS} ORDER BY p.actif DESC, p.nom, p.prenom`)).rows.map((r) => sansMontants(req.ctx, r)));
}));
function primesPropres(list) {
  return (Array.isArray(list) ? list : []).map((p) => ({ libelle: str(p.libelle, 80) || 'Prime', montant: round2(num(p.montant)), imposable: p.imposable !== false && p.imposable !== 'false' }))
    .filter((p) => p.montant > 0).slice(0, 20);
}
async function lirePersonnel(b) {
  const nom = str(b.nom, 80); if (!nom) throw bad('Indiquez le nom.');
  if (!isDate(b.date_embauche)) throw bad('Indiquez la date d\'embauche.');
  if (b.date_sortie && !isDate(b.date_sortie)) throw bad('Date de sortie invalide.');
  if (b.salaire_base === '' || b.salaire_base == null || !(money(b.salaire_base) >= 0)) throw bad('Indiquez le salaire de base mensuel.');
  let chantier = null;
  if (b.chantier_id) { if (!isUuid(b.chantier_id) || !(await q('SELECT 1 FROM chantiers WHERE id = $1', [b.chantier_id])).rowCount) throw bad('Chantier introuvable.'); chantier = b.chantier_id; }
  return {
    matricule: str(b.matricule, 20), nom, prenom: str(b.prenom, 80), cin: str(b.cin, 20), num_cnss: str(b.num_cnss, 20), fonction: str(b.fonction, 80), telephone: str(b.telephone, 40),
    type_contrat: ['cdi', 'cdd', 'anapec', 'autre'].includes(b.type_contrat) ? b.type_contrat : 'cdi', date_embauche: b.date_embauche, date_sortie: b.date_sortie || null,
    situation: ['celibataire', 'marie', 'divorce', 'veuf'].includes(b.situation) ? b.situation : 'celibataire', nb_charges: Math.trunc(num(b.nb_charges, 0, 12)),
    salaire_base: money(b.salaire_base), taux_cimr: num(b.taux_cimr, 0, 20), mutuelle: round2(num(b.mutuelle)), primes_fixes: JSON.stringify(primesPropres(b.primes_fixes)),
    chantier_id: chantier, mode_paiement: ['especes', 'cheque', 'virement'].includes(b.mode_paiement) ? b.mode_paiement : 'virement', remarque: str(b.remarque, 1000),
  };
}
const COLS = ['matricule', 'nom', 'prenom', 'cin', 'num_cnss', 'fonction', 'telephone', 'type_contrat', 'date_embauche', 'date_sortie', 'situation', 'nb_charges', 'salaire_base',
  'taux_cimr', 'mutuelle', 'primes_fixes', 'chantier_id', 'mode_paiement', 'remarque'];

rhRouter.post('/rh/personnel', need('rh', 'ajouter'), wrap(async (req, res) => {
  if (!can(req.ctx, 'rh', 'montants')) throw bad('Votre rôle ne permet pas de saisir les salaires.');
  const v = await lirePersonnel(req.body || {});
  const r = (await q(`INSERT INTO personnel (${COLS.join(', ')}) VALUES (${COLS.map((_, i) => '$' + (i + 1)).join(', ')}) RETURNING id`, COLS.map((c) => v[c]))).rows[0];
  await journaliser(req.ctx, { action: 'creation', entite: 'personnel', entiteId: r.id, libelle: `Nouvel employé — ${v.nom} ${v.prenom || ''}`.trim() });
  res.status(201).json((await q(`${SEL_PERS} WHERE p.id = $1`, [r.id])).rows[0]);
}));
rhRouter.put('/rh/personnel/:id', need('rh', 'modifier'), wrap(async (req, res) => {
  if (!isUuid(req.params.id)) throw notFound();
  const cur = (await q(`${SEL_PERS} WHERE p.id = $1`, [req.params.id])).rows[0]; if (!cur) throw notFound();
  const montants = can(req.ctx, 'rh', 'montants');
  const b = { ...cur, ...(req.body || {}) };
  if (!montants) { b.salaire_base = cur.salaire_base; b.primes_fixes = cur.primes_fixes; b.mutuelle = cur.mutuelle; b.taux_cimr = cur.taux_cimr; }
  const v = await lirePersonnel(b);
  const actif = req.body?.actif === undefined ? cur.actif : !!req.body.actif;
  await q(`UPDATE personnel SET ${COLS.map((c, i) => `${c} = $${i + 2}`).join(', ')}, actif = $${COLS.length + 2} WHERE id = $1`, [cur.id, ...COLS.map((c) => v[c]), actif]);
  await journaliser(req.ctx, { action: 'modification', entite: 'personnel', entiteId: cur.id, libelle: `Fiche modifiée — ${v.nom} ${v.prenom || ''}`.trim() });
  res.json(sansMontants(req.ctx, (await q(`${SEL_PERS} WHERE p.id = $1`, [cur.id])).rows[0]));
}));
rhRouter.delete('/rh/personnel/:id', need('rh', 'supprimer'), wrap(async (req, res) => {
  if (!isUuid(req.params.id)) throw notFound();
  const cur = (await q('SELECT * FROM personnel WHERE id = $1', [req.params.id])).rows[0]; if (!cur) throw notFound();
  const nom = `${cur.nom} ${cur.prenom || ''}`.trim();
  if ((await q('SELECT 1 FROM rh_bulletins WHERE personnel_id = $1 LIMIT 1', [cur.id])).rowCount) {
    await q('UPDATE personnel SET actif = false, date_sortie = COALESCE(date_sortie, current_date) WHERE id = $1', [cur.id]);
    await journaliser(req.ctx, { action: 'archivage', entite: 'personnel', entiteId: cur.id, libelle: `Employé archivé (déjà payé) — ${nom}` });
    return res.json({ ok: true, archive: true });
  }
  await q('DELETE FROM personnel WHERE id = $1', [cur.id]);
  await journaliser(req.ctx, { action: 'suppression', entite: 'personnel', entiteId: cur.id, libelle: `Suppression — ${nom}` });
  res.json({ ok: true, archive: false });
}));

// ---------------------------------------------------------------- Pointage de présence du personnel
rhRouter.get('/rh/presences', need('rh', 'voir'), wrap(async (req, res) => {
  const m = /^(\d{4})-(\d{2})$/.exec(String(req.query.mois || '')); if (!m) throw bad('Mois invalide.');
  const debut = `${m[1]}-${m[2]}-01`, fin = finMois(debut);
  const personnel = (await q(`SELECT id, nom, prenom, fonction FROM personnel WHERE date_embauche <= $2 AND (date_sortie IS NULL OR date_sortie >= $1) AND (actif OR date_sortie IS NOT NULL)
    ORDER BY nom, prenom`, [debut, fin])).rows;
  const lignes = (await q(`SELECT personnel_id, to_char(jour, 'YYYY-MM-DD') AS jour, etat, note FROM presences WHERE jour BETWEEN $1 AND $2`, [debut, fin])).rows;
  const verrou = (await q(`SELECT statut FROM rh_paies WHERE periode = $1`, [debut])).rows[0]?.statut === 'validee';
  res.json({ debut, fin, personnel, presences: lignes, verrou });
}));
rhRouter.put('/rh/presences', need('rh', 'modifier'), wrap(async (req, res) => {
  const { personnel_id: pid, jour, etat } = req.body || {};
  if (!isUuid(pid) || !isDate(jour)) throw bad('Saisie invalide.');
  const periode = jour.slice(0, 8) + '01';
  if ((await q(`SELECT 1 FROM rh_paies WHERE periode = $1 AND statut = 'validee'`, [periode])).rowCount) throw bad('La paie de ce mois est validée : la présence n\'est plus modifiable.');
  if (!etat || etat === 'present') await q('DELETE FROM presences WHERE personnel_id = $1 AND jour = $2', [pid, jour]);
  else {
    if (!ETATS.includes(etat)) throw bad('État inconnu.');
    await q(`INSERT INTO presences (personnel_id, jour, etat, note, auteur_id) VALUES ($1,$2,$3,$4,$5)
      ON CONFLICT (personnel_id, jour) DO UPDATE SET etat = EXCLUDED.etat, note = EXCLUDED.note, auteur_id = EXCLUDED.auteur_id, modifie_le = now()`, [pid, jour, etat, str(req.body.note, 200), req.ctx.id]);
  }
  res.json({ ok: true });
}));

// ---------------------------------------------------------------- Ouvriers déclarés à la CNSS
rhRouter.get('/rh/ouvriers', need('rh', 'voir'), wrap(async (_req, res) => {
  const interne = await equipeInterneId();
  res.json((await q(`SELECT o.id, o.nom, o.prenom, o.cin, o.metier, o.declare_cnss, o.num_cnss, to_char(o.date_embauche, 'YYYY-MM-DD') AS date_embauche, o.situation, o.nb_charges,
      c.nom AS chantier_nom, tp.libelle AS type_paie FROM ouvriers o LEFT JOIN chantiers c ON c.id = o.chantier_id LEFT JOIN types_paie tp ON tp.id = o.type_paie_id
    WHERE o.actif AND o.equipe_id = $1 ORDER BY o.declare_cnss DESC, o.nom`, [interne])).rows);
}));
rhRouter.put('/rh/ouvriers/:id', need('rh', 'modifier'), wrap(async (req, res) => {
  if (!isUuid(req.params.id)) throw notFound();
  const o = (await q('SELECT * FROM ouvriers WHERE id = $1', [req.params.id])).rows[0]; if (!o) throw notFound();
  if (o.equipe_id !== await equipeInterneId()) throw bad('Seuls les ouvriers de l\'équipe SOFAP peuvent être déclarés : les sous-traitants déclarent leurs propres ouvriers.');
  const b = req.body || {};
  const declare = b.declare_cnss === undefined ? o.declare_cnss : !!b.declare_cnss;
  const emb = b.date_embauche === undefined ? o.date_embauche : (b.date_embauche || null);
  if (emb && !isDate(String(emb).slice(0, 10))) throw bad('Date d\'embauche invalide.');
  if (declare && !emb) throw bad('Indiquez la date d\'embauche de l\'ouvrier déclaré.');
  await q(`UPDATE ouvriers SET declare_cnss = $2, num_cnss = $3, date_embauche = $4, situation = $5, nb_charges = $6 WHERE id = $1`,
    [o.id, declare, b.num_cnss === undefined ? o.num_cnss : str(b.num_cnss, 20), emb, ['celibataire', 'marie', 'divorce', 'veuf'].includes(b.situation) ? b.situation : o.situation,
      b.nb_charges === undefined ? o.nb_charges : Math.trunc(num(b.nb_charges, 0, 12))]);
  if (declare !== o.declare_cnss) await journaliser(req.ctx, { action: 'modification', entite: 'ouvrier', entiteId: o.id, libelle: `Ouvrier ${o.nom} ${declare ? 'déclaré' : 'retiré de la déclaration'} à la CNSS` });
  res.json({ ok: true });
}));

// ---------------------------------------------------------------- Paies mensuelles
const SEL_PAIE = `SELECT s.*, to_char(s.periode, 'YYYY-MM-DD') AS periode, p.valide_le, uv.nom AS valide_par_nom,
  (s.total_net - s.regle_salaires) AS reste_salaires, (s.total_cnss - s.regle_cnss) AS reste_cnss, (s.total_ir - s.regle_ir) AS reste_ir, (s.total_cimr - s.regle_cimr) AS reste_cimr,
  (s.charge - s.charge_chantiers) AS charge_frais_generaux
  FROM v_rh_paies_suivi s JOIN rh_paies p ON p.id = s.paie_id LEFT JOIN utilisateurs uv ON uv.id = p.valide_par`;

rhRouter.get('/rh/paies', need('rh', 'voir'), wrap(async (_req, res) => res.json((await q(`${SEL_PAIE} ORDER BY s.periode DESC`)).rows)));

// Jours payés du personnel : jours du mois – absences non payées (absent, maladie ; demi-journée = ½), au prorata de l'embauche / la sortie
async function joursPersonnel(c, pers, periode, p) {
  const debut = String(periode).slice(0, 10), fin = finMois(periode);
  const lignes = (await c.query(`SELECT etat, count(*)::int AS n FROM presences WHERE personnel_id = $1 AND jour BETWEEN $2 AND $3 GROUP BY etat`, [pers.id, debut, fin])).rows;
  const n = (e) => lignes.find((l) => l.etat === e)?.n || 0;
  const jm = new Date(fin + 'T00:00:00Z').getUTCDate();
  const de = pers.date_embauche > debut ? Number(pers.date_embauche.slice(8, 10)) : 1;
  const a = pers.date_sortie && pers.date_sortie < fin ? Number(pers.date_sortie.slice(8, 10)) : jm;
  const base = de === 1 && a === jm ? p.jours_mois : Math.round(p.jours_mois * (a - de + 1) / jm * 2) / 2;
  const nonPayes = n('absent') + n('maladie') + n('demi') * 0.5;
  return { jours: Math.max(0, base - nonPayes), absences: { absent: n('absent'), maladie: n('maladie'), demi: n('demi'), conge: n('conge'), ferie: n('ferie') } };
}
// Gains pointés d'un ouvrier dans le mois (équipe SOFAP), par chantier
async function gainsOuvrier(c, ouvrierId, periode, interne) {
  const rows = (await c.query(`SELECT p.chantier_id, ch.nom, sum(CASE l.etat WHEN 'present' THEN 1 WHEN 'demi' THEN 0.5 ELSE 0 END)::float AS jours, sum(l.montant)::float AS gains
    FROM pointage_lignes l JOIN pointages p ON p.id = l.pointage_id JOIN chantiers ch ON ch.id = p.chantier_id
    WHERE l.ouvrier_id = $1 AND p.jour BETWEEN $2 AND $3 AND p.equipe_id = $4 GROUP BY p.chantier_id, ch.nom`, [ouvrierId, String(periode).slice(0, 10), finMois(periode), interne])).rows;
  return { chantiers: rows, jours: round2(rows.reduce((t, r) => t + r.jours, 0)), gains: round2(rows.reduce((t, r) => t + r.gains, 0)) };
}

const fichePers = (e) => ({ type: 'personnel', nom: e.nom, prenom: e.prenom, matricule: e.matricule, cin: e.cin, num_cnss: e.num_cnss, fonction: e.fonction, type_contrat: e.type_contrat,
  date_embauche: e.date_embauche, situation: e.situation, nb_charges: e.nb_charges, salaire_base: e.salaire_base, taux_cimr: e.taux_cimr, mutuelle: e.mutuelle,
  chantier_id: e.chantier_id, chantier_nom: e.chantier_nom, mode_paiement: e.mode_paiement });
const ficheOuv = (o, gains) => ({ type: 'ouvrier', nom: o.nom, prenom: o.prenom, cin: o.cin, num_cnss: o.num_cnss, fonction: o.metier, type_contrat: 'autre',
  date_embauche: o.date_embauche, situation: o.situation, nb_charges: o.nb_charges, salaire_base: gains, taux_cimr: 0, mutuelle: 0 });

// Calcul et enregistrement d'un bulletin
async function ecrireBulletin(c, b, paie) {
  const params = fusionnerParametres(paie.parametres);
  const ouvrier = !!b.ouvrier_id;
  const saisie = { ...(b.saisie || {}) };
  // Ouvrier : le salaire de base est la somme de ses gains pointés (mois complet, pas d'heures sup. à part : elles sont dans le pointage)
  const v = ouvrier ? { ...saisie, jours: null, hs25: 0, hs50: 0, hs100: 0, avance: 0 } : { ...saisie, jours: b.pointage.jours };
  const k = calculerBulletin(b.employe, { ...v, fin_periode: finMois(paie.periode) }, params);
  let aVerser = k.net, aRetenir = 0, charge = k.cout_total;
  if (ouvrier) {
    // Les gains pointés sont versés par les paies de chantier : la paie RH règle la différence avec le net
    const diff = round2(k.net - b.pointage.gains);
    aVerser = Math.max(0, diff); aRetenir = Math.max(0, -diff);
    charge = round2(k.cout_total - b.pointage.gains);     // le brut pointé est déjà dans le budget des chantiers
  }
  await c.query(`UPDATE rh_bulletins SET employe = $2, saisie = $3, calcul = $4, pointage = $5, brut = $6, net = $7, a_verser = $8, du_cnss = $9, du_ir = $10, du_cimr = $11,
      charges_patronales = $12, cout_total = $13, charge = $14, a_retenir = $15 WHERE id = $1`,
  [b.id, JSON.stringify(b.employe), JSON.stringify(saisie), JSON.stringify(k), JSON.stringify(b.pointage), k.brut, k.net, round2(aVerser), k.du_cnss, k.du_ir, k.du_cimr,
    k.charges_patronales, k.cout_total, charge, round2(aRetenir)]);
}

// (Re)construit les bulletins : personnel présent dans le mois et ouvriers déclarés pointés dans le mois
async function construire(c, paie, { actualiser = false } = {}) {
  const debut = String(paie.periode).slice(0, 10), fin = finMois(paie.periode);
  const interne = await equipeInterneId();
  const params = fusionnerParametres(paie.parametres);
  const pers = (await c.query(`SELECT p.*, to_char(p.date_embauche, 'YYYY-MM-DD') AS date_embauche, to_char(p.date_sortie, 'YYYY-MM-DD') AS date_sortie, ch.nom AS chantier_nom
    FROM personnel p LEFT JOIN chantiers ch ON ch.id = p.chantier_id WHERE p.date_embauche <= $2 AND (p.date_sortie IS NULL OR p.date_sortie >= $1) AND (p.actif OR p.date_sortie IS NOT NULL)`, [debut, fin])).rows;
  for (const e of pers) {
    let b = (await c.query('SELECT * FROM rh_bulletins WHERE paie_id = $1 AND personnel_id = $2', [paie.id, e.id])).rows[0];
    if (b && !actualiser) continue;
    if (!b) b = (await c.query(`INSERT INTO rh_bulletins (paie_id, personnel_id, employe, saisie) VALUES ($1,$2,'{}',$3) RETURNING *`,
      [paie.id, e.id, JSON.stringify({ hs25: 0, hs50: 0, hs100: 0, primes: e.primes_fixes || [], avance: 0, autres_retenues: 0 })])).rows[0];
    await ecrireBulletin(c, { ...b, employe: fichePers(e), pointage: await joursPersonnel(c, e, debut, params) }, paie);
  }
  const ouvs = (await c.query(`SELECT o.*, to_char(o.date_embauche, 'YYYY-MM-DD') AS date_embauche FROM ouvriers o WHERE o.declare_cnss AND o.equipe_id = $1`, [interne])).rows;
  for (const o of ouvs) {
    const g = await gainsOuvrier(c, o.id, debut, interne);
    let b = (await c.query('SELECT * FROM rh_bulletins WHERE paie_id = $1 AND ouvrier_id = $2', [paie.id, o.id])).rows[0];
    if (!g.gains && !b) continue;
    if (b && !actualiser) continue;
    if (!b) b = (await c.query(`INSERT INTO rh_bulletins (paie_id, ouvrier_id, employe, saisie) VALUES ($1,$2,'{}',$3) RETURNING *`,
      [paie.id, o.id, JSON.stringify({ primes: [], autres_retenues: 0 })])).rows[0];
    await ecrireBulletin(c, { ...b, employe: ficheOuv(o, g.gains), pointage: g }, paie);
  }
}

rhRouter.post('/rh/paies', need('rh', 'ajouter'), wrap(async (req, res) => {
  const m = /^(\d{4})-(\d{2})$/.exec(String(req.body?.periode || '')); if (!m || +m[2] < 1 || +m[2] > 12) throw bad('Choisissez le mois de paie.');
  const periode = `${m[1]}-${m[2]}-01`;
  if ((await q('SELECT 1 FROM rh_paies WHERE periode = $1', [periode])).rowCount) throw bad(`La paie de ${libPeriode(periode)} existe déjà.`);
  const params = await parametres();
  const id = await tx(async (c) => {
    const p = (await c.query('INSERT INTO rh_paies (periode, parametres, auteur_id) VALUES ($1,$2,$3) RETURNING *', [periode, JSON.stringify(params), req.ctx.id])).rows[0];
    await construire(c, p);
    if (!(await c.query('SELECT 1 FROM rh_bulletins WHERE paie_id = $1', [p.id])).rowCount) throw bad('Aucun employé ni ouvrier déclaré pointé sur ce mois : ajoutez d\'abord le personnel.');
    return p.id;
  });
  await journaliser(req.ctx, { action: 'creation', entite: 'rh_paie', entiteId: id, libelle: `Préparation de la paie de ${libPeriode(periode)}` });
  res.status(201).json((await q(`${SEL_PAIE} WHERE s.paie_id = $1`, [id])).rows[0]);
}));

async function chargerPaie(id, verrou = false) {
  if (!isUuid(id)) throw notFound();
  const p = (await q(`SELECT *, to_char(periode, 'YYYY-MM-DD') AS periode FROM rh_paies WHERE id = $1`, [id])).rows[0]; if (!p) throw notFound();
  if (verrou && p.statut !== 'brouillon') throw bad('Cette paie est validée : remettez-la en préparation pour la modifier.');
  return p;
}

rhRouter.get('/rh/paies/:id', need('rh', 'voir'), wrap(async (req, res) => {
  if (!can(req.ctx, 'rh', 'montants')) throw bad('Votre rôle ne permet pas de voir les montants de la paie.');
  const p = await chargerPaie(req.params.id);
  const resume = (await q(`${SEL_PAIE} WHERE s.paie_id = $1`, [p.id])).rows[0];
  const bulletins = (await q(`SELECT b.*, COALESCE((SELECT sum(e.montant) FROM caisse_ecritures e WHERE e.rh_bulletin_id = b.id), 0) AS regle, a.paie_id AS avance_deduite
    FROM rh_bulletins b LEFT JOIN avances a ON a.id = b.avance_id WHERE b.paie_id = $1 ORDER BY (b.ouvrier_id IS NOT NULL), b.employe->>'nom', b.employe->>'prenom'`, [p.id])).rows;
  const reglements = (await q(`SELECT id, to_char(date_ecriture, 'YYYY-MM-DD') AS date_ecriture, libelle, montant, mode, rh_poste, rh_bulletin_id FROM caisse_ecritures WHERE rh_paie_id = $1 ORDER BY date_ecriture, cree_le`, [p.id])).rows;
  const societe = (await q('SELECT * FROM parametres_societe LIMIT 1')).rows[0] || {};
  res.json({ ...resume, parametres: fusionnerParametres(p.parametres), bulletins, reglements, societe });
}));

function saisiePropre(b) {
  return { hs25: num(b.hs25, 0, 300), hs50: num(b.hs50, 0, 300), hs100: num(b.hs100, 0, 300), primes: primesPropres(b.primes),
    avance: round2(num(b.avance)), autres_retenues: round2(num(b.autres_retenues)), libelle_retenues: str(b.libelle_retenues, 80) };
}
rhRouter.put('/rh/bulletins/:id', need('rh', 'modifier'), wrap(async (req, res) => {
  if (!can(req.ctx, 'rh', 'montants')) throw bad('Votre rôle ne permet pas de modifier la paie.');
  if (!isUuid(req.params.id)) throw notFound();
  const b = (await q('SELECT * FROM rh_bulletins WHERE id = $1', [req.params.id])).rows[0]; if (!b) throw notFound();
  const p = await chargerPaie(b.paie_id, true);
  await tx((c) => ecrireBulletin(c, { ...b, saisie: saisiePropre(req.body || {}) }, p));
  res.json((await q('SELECT * FROM rh_bulletins WHERE id = $1', [b.id])).rows[0]);
}));
rhRouter.delete('/rh/bulletins/:id', need('rh', 'modifier'), wrap(async (req, res) => {
  if (!isUuid(req.params.id)) throw notFound();
  const b = (await q('SELECT * FROM rh_bulletins WHERE id = $1', [req.params.id])).rows[0]; if (!b) throw notFound();
  await chargerPaie(b.paie_id, true);
  await q('DELETE FROM rh_bulletins WHERE id = $1', [b.id]);
  res.json({ ok: true });
}));
// Reprend fiches, présences, pointages et paramètres actuels ; ajoute les nouveaux. Les saisies (heures sup., primes, retenues) sont gardées.
rhRouter.post('/rh/paies/:id/actualiser', need('rh', 'modifier'), wrap(async (req, res) => {
  const p = await chargerPaie(req.params.id, true);
  const params = await parametres();
  await tx(async (c) => {
    await c.query('UPDATE rh_paies SET parametres = $2 WHERE id = $1', [p.id, JSON.stringify(params)]);
    await construire(c, { ...p, parametres: params }, { actualiser: true });
  });
  res.json({ ok: true });
}));

rhRouter.post('/rh/paies/:id/valider', need('rh', 'valider'), wrap(async (req, res) => {
  const p = await chargerPaie(req.params.id, true);
  const fin = finMois(p.periode);
  const r = await tx(async (c) => {
    const bs = (await c.query('SELECT * FROM rh_bulletins WHERE paie_id = $1 FOR UPDATE', [p.id])).rows;
    if (!bs.length) throw bad('Cette paie ne contient aucun bulletin.');
    if (bs.some((b) => Number(b.net) < 0)) throw bad('Un bulletin a un net à payer négatif (avance ou retenue trop forte) : corrigez-le avant de valider.');
    for (const b of bs) {
      if (b.personnel_id) {
        if (b.employe.chantier_id && (await c.query('SELECT 1 FROM chantiers WHERE id = $1', [b.employe.chantier_id])).rowCount)
          await c.query('INSERT INTO rh_charges (bulletin_id, chantier_id, jour, montant) VALUES ($1,$2,$3,$4)', [b.id, b.employe.chantier_id, fin, b.charge]);
        continue;
      }
      // Ouvrier : charges réparties au prorata des gains par chantier ; retenues reportées en avance sur sa prochaine paie de chantier
      const ch = (b.pointage.chantiers || []).filter((x) => x.gains > 0);
      const total = ch.reduce((t, x) => t + x.gains, 0);
      let reste = Number(b.charge);
      for (const [i, x] of ch.entries()) {
        const m = i === ch.length - 1 ? round2(reste) : round2(Number(b.charge) * x.gains / total); reste -= m;
        if (m) await c.query('INSERT INTO rh_charges (bulletin_id, chantier_id, jour, montant) VALUES ($1,$2,$3,$4)', [b.id, x.chantier_id, fin, m]);
      }
      if (Number(b.a_retenir) > 0) {
        const principal = [...ch].sort((a, z) => z.gains - a.gains)[0];
        const ouv = (await c.query('SELECT chantier_id FROM ouvriers WHERE id = $1', [b.ouvrier_id])).rows[0];
        const av = (await c.query(`INSERT INTO avances (ouvrier_id, chantier_id, date_avance, montant, note, auteur_id) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
          [b.ouvrier_id, principal?.chantier_id || ouv.chantier_id, fin, b.a_retenir, `Retenues CNSS, AMO et IR — paie de ${libPeriode(p.periode)}`, req.ctx.id])).rows[0];
        await c.query('UPDATE rh_bulletins SET avance_id = $2 WHERE id = $1', [b.id, av.id]);
      }
    }
    await c.query(`UPDATE rh_paies SET statut = 'validee', valide_par = $2, valide_le = now() WHERE id = $1`, [p.id, req.ctx.id]);
    return (await c.query('SELECT COALESCE(sum(charge),0)::float AS charge FROM rh_bulletins WHERE paie_id = $1', [p.id])).rows[0];
  });
  await journaliser(req.ctx, { action: 'validation', entite: 'rh_paie', entiteId: p.id, libelle: `Validation de la paie de ${libPeriode(p.periode)} — charge ${dhs(r.charge)}` });
  res.json({ ok: true });
}));

rhRouter.post('/rh/paies/:id/devalider', need('rh', 'valider'), wrap(async (req, res) => {
  const p = await chargerPaie(req.params.id);
  if (p.statut !== 'validee') throw bad('Cette paie n\'est pas validée.');
  if ((await q('SELECT 1 FROM caisse_ecritures WHERE rh_paie_id = $1 LIMIT 1', [p.id])).rowCount) throw bad('Des règlements sont saisis pour cette paie au registre de caisse : supprimez-les d\'abord.');
  if ((await q('SELECT 1 FROM rh_bulletins b JOIN avances a ON a.id = b.avance_id WHERE b.paie_id = $1 AND a.paie_id IS NOT NULL LIMIT 1', [p.id])).rowCount)
    throw bad('Les retenues d\'un ouvrier ont déjà été déduites d\'une paie de chantier : cette paie ne peut plus être remise en préparation.');
  await tx(async (c) => {
    await c.query('DELETE FROM rh_charges WHERE bulletin_id IN (SELECT id FROM rh_bulletins WHERE paie_id = $1)', [p.id]);
    const av = (await c.query('SELECT avance_id FROM rh_bulletins WHERE paie_id = $1 AND avance_id IS NOT NULL', [p.id])).rows.map((r) => r.avance_id);
    await c.query('UPDATE rh_bulletins SET avance_id = NULL WHERE paie_id = $1', [p.id]);
    if (av.length) await c.query('DELETE FROM avances WHERE id = ANY($1) AND paie_id IS NULL', [av]);
    await c.query(`UPDATE rh_paies SET statut = 'brouillon', valide_par = NULL, valide_le = NULL WHERE id = $1`, [p.id]);
  });
  await journaliser(req.ctx, { action: 'devalidation', entite: 'rh_paie', entiteId: p.id, libelle: `Paie de ${libPeriode(p.periode)} remise en préparation` });
  res.json({ ok: true });
}));

rhRouter.delete('/rh/paies/:id', need('rh', 'supprimer'), wrap(async (req, res) => {
  const p = await chargerPaie(req.params.id, true);
  await q('DELETE FROM rh_paies WHERE id = $1', [p.id]);
  await journaliser(req.ctx, { action: 'suppression', entite: 'rh_paie', entiteId: p.id, libelle: `Suppression de la paie (brouillon) de ${libPeriode(p.periode)}` });
  res.json({ ok: true });
}));

// ---------------------------------------------------------------- Règlements depuis le registre de caisse
export async function dusPaie(inclureEcriture = null) {
  const back = isUuid(inclureEcriture) ? (await q('SELECT rh_paie_id, rh_poste, rh_bulletin_id FROM caisse_ecritures WHERE id = $1', [inclureEcriture])).rows[0] : null;
  const paies = (await q(`SELECT *, to_char(periode, 'YYYY-MM-DD') AS periode FROM v_rh_paies_suivi v WHERE v.statut = 'validee' ORDER BY v.periode`)).rows;
  const out = [];
  for (const p of paies) {
    const lib = libPeriode(p.periode);
    const bs = (await q(`SELECT b.id, b.a_verser, b.employe, COALESCE((SELECT sum(e.montant) FROM caisse_ecritures e WHERE e.rh_bulletin_id = b.id), 0)::float AS regle
      FROM rh_bulletins b WHERE b.paie_id = $1 AND b.a_verser > 0`, [p.paie_id])).rows;
    for (const b of bs) {
      const reste = round2(b.a_verser - b.regle), nom = `${b.employe.nom} ${b.employe.prenom || ''}`.trim();
      if (reste > 0.004 || back?.rh_bulletin_id === b.id) out.push({ id: `${p.paie_id}:salaires:${b.id}`, paie_id: p.paie_id, poste: 'salaires', bulletin_id: b.id, reste, label: `Paie ${lib} — salaire de ${nom}`, libelle: `Salaire ${lib} — ${nom}` });
    }
    for (const [poste, nom] of [['cnss', 'CNSS (cotisations + AMO + TFP)'], ['ir', 'IR retenu à la source'], ['cimr', 'CIMR']]) {
      const reste = round2(p['total_' + poste] - p['regle_' + poste]);
      if (reste > 0.004 || (back?.rh_paie_id === p.paie_id && back?.rh_poste === poste)) out.push({ id: `${p.paie_id}:${poste}`, paie_id: p.paie_id, poste, bulletin_id: null, reste, label: `Paie ${lib} — ${nom}`, libelle: `${nom} — paie ${lib}` });
    }
  }
  return out;
}
rhRouter.get('/rh/dus', need('caisse', 'ajouter'), wrap(async (req, res) => res.json(await dusPaie(req.query.inclure_ecriture))));

// Contrôle d'une écriture de caisse liée à la paie ; renvoie { rh_paie_id, rh_poste, rh_bulletin_id } (valeurs nulles si non liée)
export async function controlerReglementPaie(b, montant, editId = null) {
  const vide = { rh_paie_id: null, rh_poste: null, rh_bulletin_id: null };
  if (!b.rh_paie_id) return vide;
  if (!isUuid(b.rh_paie_id)) throw bad('Paie invalide.');
  const poste = ['salaires', 'cnss', 'ir', 'cimr'].includes(b.rh_poste) ? b.rh_poste : null;
  if (!poste) throw bad('Précisez ce que règle cette ligne (salaire, CNSS, IR ou CIMR).');
  if (b.sens !== 'depense') throw bad('Un règlement de paie est une dépense.');
  const p = (await q('SELECT id, statut FROM rh_paies WHERE id = $1', [b.rh_paie_id])).rows[0];
  if (!p) throw bad('Paie introuvable.');
  if (p.statut !== 'validee') throw bad('Cette paie n\'est pas validée.');
  let du, deja, bulletin = null;
  if (poste === 'salaires') {
    bulletin = b.rh_bulletin_id; if (!isUuid(bulletin)) throw bad('Choisissez l\'employé payé.');
    const bl = (await q('SELECT a_verser FROM rh_bulletins WHERE id = $1 AND paie_id = $2', [bulletin, p.id])).rows[0]; if (!bl) throw bad('Bulletin introuvable.');
    du = bl.a_verser;
    deja = (await q('SELECT COALESCE(sum(montant),0)::float AS t FROM caisse_ecritures WHERE rh_bulletin_id = $1 AND ($2::uuid IS NULL OR id <> $2)', [bulletin, editId])).rows[0].t;
  } else {
    du = (await q(`SELECT COALESCE(sum(du_${poste}),0)::float AS t FROM rh_bulletins WHERE paie_id = $1`, [p.id])).rows[0].t;
    deja = (await q('SELECT COALESCE(sum(montant),0)::float AS t FROM caisse_ecritures WHERE rh_paie_id = $1 AND rh_poste = $2 AND ($3::uuid IS NULL OR id <> $3)', [p.id, poste, editId])).rows[0].t;
  }
  const reste = round2(du - deja);
  if (montant > reste + 0.005) throw bad(`Ce montant dépasse le reste dû sur cette paie (${reste.toLocaleString('fr-FR', { minimumFractionDigits: 2 })} Dhs).`);
  return { rh_paie_id: p.id, rh_poste: poste, rh_bulletin_id: bulletin };
}
