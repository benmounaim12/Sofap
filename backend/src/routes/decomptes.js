// Lot 4 : bordereau des prix et décomptes (situations de travaux envoyées au maître d'ouvrage)
import { Router } from 'express';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { toCardinal } from 'n2words/fr';
import { q, tx } from '../db.js';
import { wrap, bad, notFound, str, isUuid, isDate, money, round2 } from '../util.js';
import { need, can, chantierAccessible, voitChantier } from '../perms.js';
import { publier, majResume } from '../fil.js';
import { journaliser, dhs, jj } from '../audit.js';

export const decomptesRouter = Router();
const ajoutJours = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const aujourdhui = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);

// Calcul d'un décompte : cumul des travaux, retenue de garantie, avance remboursée, moins les décomptes précédents, TVA
export function calculerDecompte({ lignes, retenuePct, tauxTva, avanceRemboursee = 0, dejaHt = 0 }) {
  const travaux = round2(lignes.reduce((s, l) => s + round2(Number(l.quantite_cumulee) * Number(l.prix_unitaire_ht)), 0));
  const retenue = round2(travaux * Number(retenuePct) / 100);
  const net = round2(travaux - retenue - Number(avanceRemboursee || 0));
  const ce = round2(net - Number(dejaHt));
  const tva = round2(ce * Number(tauxTva) / 100);
  return { travaux_cumules_ht: travaux, retenue, net_cumule_ht: net, deja_decompte_ht: round2(Number(dejaHt)), ce_decompte_ht: ce, tva, net_a_payer_ttc: round2(ce + tva) };
}
export const montantEnLettres = (n) => {
  const v = Math.round(Math.abs(Number(n) || 0) * 100), dh = Math.floor(v / 100), cts = v % 100;
  let s = `${toCardinal(dh)} dirham${dh > 1 ? 's' : ''}`;
  if (cts) s += ` et ${toCardinal(cts)} centime${cts > 1 ? 's' : ''}`;
  return (n < 0 ? 'moins ' : '') + s;
};

// ============================ Bordereau des prix ============================
decomptesRouter.get('/chantiers/:id/bordereau', need('decomptes', 'voir'), wrap(async (req, res) => {
  const c = await chantierAccessible(req.ctx, req.params.id);
  const rows = (await q(`SELECT p.*, COALESCE((SELECT l.quantite_cumulee FROM decompte_lignes l JOIN decomptes d ON d.id = l.decompte_id
      WHERE l.prix_id = p.id AND d.statut <> 'brouillon' ORDER BY d.numero DESC LIMIT 1), 0)::float AS realise,
      EXISTS (SELECT 1 FROM decompte_lignes l WHERE l.prix_id = p.id) AS utilise
    FROM prix_marche p WHERE chantier_id = $1 ORDER BY ordre`, [c.id])).rows;
  const montants = can(req.ctx, 'decomptes', 'montants');
  res.json({ prix: montants ? rows : rows.map(({ prix_unitaire_ht, ...r }) => r), total_ht: montants ? round2(rows.reduce((s, p) => s + p.quantite_marche * p.prix_unitaire_ht, 0)) : undefined });   // eslint-disable-line no-unused-vars
}));

decomptesRouter.put('/chantiers/:id/bordereau', need('decomptes', 'ajouter'), wrap(async (req, res) => {
  const c = await chantierAccessible(req.ctx, req.params.id);
  if (!can(req.ctx, 'decomptes', 'montants')) throw bad('Il faut voir les montants pour saisir le bordereau.');
  const prix = req.body?.prix;
  if (!Array.isArray(prix) || prix.length > 1000) throw bad('Bordereau invalide.');
  const lus = prix.map((p, i) => {
    const designation = str(p.designation, 300); if (!designation) throw bad(`Ligne ${i + 1} : désignation manquante.`);
    const qte = Number(p.quantite_marche ?? 0), pu = money(p.prix_unitaire_ht ?? 0);
    if (!Number.isFinite(qte) || qte < 0 || !Number.isFinite(pu) || pu < 0) throw bad(`Ligne ${i + 1} : quantité ou prix invalide.`);
    if (p.id && !isUuid(p.id)) throw bad('Ligne invalide.');
    return { id: p.id || null, ordre: i, numero: str(p.numero, 20), chapitre: str(p.chapitre, 120), designation, unite: str(p.unite, 20) || 'u', quantite_marche: qte, prix_unitaire_ht: pu };
  });
  await tx(async (cl) => {
    const existants = new Map((await cl.query('SELECT id, prix_unitaire_ht, EXISTS (SELECT 1 FROM decompte_lignes l JOIN decomptes d ON d.id = l.decompte_id WHERE l.prix_id = p.id AND d.statut <> \'brouillon\') AS envoye FROM prix_marche p WHERE chantier_id = $1', [c.id])).rows.map((r) => [r.id, r]));
    const gardes = new Set();
    for (const p of lus) {
      if (p.id) {
        const e = existants.get(p.id); if (!e) throw bad('Ligne inconnue sur ce chantier.');
        if (e.envoye && Number(e.prix_unitaire_ht) !== p.prix_unitaire_ht) throw bad(`Le prix « ${p.designation} » figure dans un décompte envoyé : son prix unitaire ne peut plus changer.`);
        await cl.query('UPDATE prix_marche SET ordre=$2, numero=$3, chapitre=$4, designation=$5, unite=$6, quantite_marche=$7, prix_unitaire_ht=$8 WHERE id=$1',
          [p.id, p.ordre, p.numero, p.chapitre, p.designation, p.unite, p.quantite_marche, p.prix_unitaire_ht]);
        gardes.add(p.id);
      } else {
        await cl.query('INSERT INTO prix_marche (chantier_id, ordre, numero, chapitre, designation, unite, quantite_marche, prix_unitaire_ht) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
          [c.id, p.ordre, p.numero, p.chapitre, p.designation, p.unite, p.quantite_marche, p.prix_unitaire_ht]);
      }
    }
    for (const [id, e] of existants) if (!gardes.has(id)) {
      if (e.envoye) throw bad('Un prix déjà décompté ne peut pas être supprimé.');
      await cl.query('DELETE FROM decompte_lignes WHERE prix_id = $1', [id]);
      await cl.query('DELETE FROM prix_marche WHERE id = $1', [id]);
    }
    const total = (await cl.query('SELECT COALESCE(sum(quantite_marche * prix_unitaire_ht), 0)::float AS t FROM prix_marche WHERE chantier_id = $1', [c.id])).rows[0].t;
    if (total > 0) await cl.query('UPDATE chantiers SET montant_marche_ht = $2 WHERE id = $1', [c.id, round2(total)]);
  });
  await journaliser(req.ctx, { action: 'modification', entite: 'bordereau', entiteId: c.id, libelle: `Bordereau des prix du chantier ${c.nom} mis à jour (${lus.length} prix)` });
  res.json({ ok: true });
}));

// ============================ Décomptes ============================
async function decompteAccessible(ctx, id) {
  if (!isUuid(id)) throw notFound();
  const d = (await q('SELECT * FROM decomptes WHERE id = $1', [id])).rows[0];
  if (!d || !voitChantier(ctx, d.chantier_id)) throw notFound('Décompte introuvable.');
  return d;
}
async function lireDecompte(d) {
  d.lignes = (await q(`SELECT l.*, p.numero, p.chapitre, p.designation, p.unite, p.quantite_marche, p.ordre FROM decompte_lignes l JOIN prix_marche p ON p.id = l.prix_id
    WHERE l.decompte_id = $1 ORDER BY p.ordre`, [d.id])).rows;
  d.chantier = (await q('SELECT id, code, nom, maitre_ouvrage, ville, montant_marche_ht FROM chantiers WHERE id = $1', [d.chantier_id])).rows[0];
  return d;
}
async function dejaDecompte(cl, chantierId, numero) {
  return Number((await cl.query(`SELECT COALESCE(sum(ce_decompte_ht), 0) AS s FROM decomptes WHERE chantier_id = $1 AND numero < $2 AND statut <> 'brouillon'`, [chantierId, numero])).rows[0].s);
}
async function recalculer(cl, d) {
  const lignes = (await cl.query('SELECT * FROM decompte_lignes WHERE decompte_id = $1', [d.id])).rows;
  for (const l of lignes) await cl.query('UPDATE decompte_lignes SET montant_cumule_ht = $3 WHERE decompte_id = $1 AND prix_id = $2', [d.id, l.prix_id, round2(l.quantite_cumulee * l.prix_unitaire_ht)]);
  const r = calculerDecompte({ lignes, retenuePct: d.retenue_garantie_pct, tauxTva: d.taux_tva, avanceRemboursee: d.avance_remboursee, dejaHt: await dejaDecompte(cl, d.chantier_id, d.numero) });
  await cl.query(`UPDATE decomptes SET travaux_cumules_ht=$2, retenue=$3, net_cumule_ht=$4, deja_decompte_ht=$5, ce_decompte_ht=$6, tva=$7, net_a_payer_ttc=$8 WHERE id=$1`,
    [d.id, r.travaux_cumules_ht, r.retenue, r.net_cumule_ht, r.deja_decompte_ht, r.ce_decompte_ht, r.tva, r.net_a_payer_ttc]);
  return r;
}

decomptesRouter.get('/chantiers/:id/decomptes', need('decomptes', 'voir'), wrap(async (req, res) => {
  const c = await chantierAccessible(req.ctx, req.params.id);
  const rows = (await q('SELECT d.*, u.nom AS auteur_nom FROM decomptes d LEFT JOIN utilisateurs u ON u.id = d.auteur_id WHERE chantier_id = $1 ORDER BY numero DESC', [c.id])).rows;
  res.json(can(req.ctx, 'decomptes', 'montants') ? rows : rows.map((d) => ({ id: d.id, numero: d.numero, date_situation: d.date_situation, statut: d.statut, envoye_le: d.envoye_le, paye_le: d.paye_le })));
}));

decomptesRouter.post('/chantiers/:id/decomptes', need('decomptes', 'ajouter'), wrap(async (req, res) => {
  const c = await chantierAccessible(req.ctx, req.params.id);
  if (!can(req.ctx, 'decomptes', 'montants')) throw bad('Il faut voir les montants pour préparer un décompte.');
  const date = req.body?.date_situation || aujourdhui();
  if (!isDate(date)) throw bad('Date invalide.');
  const id = await tx(async (cl) => {
    await cl.query('SELECT id FROM chantiers WHERE id = $1 FOR UPDATE', [c.id]);
    if ((await cl.query(`SELECT 1 FROM decomptes WHERE chantier_id = $1 AND statut = 'brouillon'`, [c.id])).rowCount) throw bad('Un décompte est déjà en préparation sur ce chantier : terminez-le d\'abord.');
    const prix = (await cl.query('SELECT * FROM prix_marche WHERE chantier_id = $1 ORDER BY ordre', [c.id])).rows;
    if (!prix.length) throw bad('Saisissez d\'abord le bordereau des prix du marché.');
    const prec = (await cl.query(`SELECT * FROM decomptes WHERE chantier_id = $1 ORDER BY numero DESC LIMIT 1`, [c.id])).rows[0];
    if (prec && date < prec.date_situation) throw bad(`La situation doit être postérieure au décompte n° ${prec.numero} (${jj(prec.date_situation)}).`);
    const cumuls = prec ? new Map((await cl.query('SELECT prix_id, quantite_cumulee FROM decompte_lignes WHERE decompte_id = $1', [prec.id])).rows.map((r) => [r.prix_id, Number(r.quantite_cumulee)])) : new Map();
    const d = (await cl.query(`INSERT INTO decomptes (chantier_id, numero, date_situation, retenue_garantie_pct, taux_tva, avance_remboursee, auteur_id) VALUES ($1,$2,$3,$4,20,$5,$6) RETURNING *`,
      [c.id, (prec?.numero || 0) + 1, date, c.retenue_garantie_pct, prec?.avance_remboursee || 0, req.ctx.id])).rows[0];
    for (const p of prix) {
      const avant = cumuls.get(p.id) || 0;
      await cl.query('INSERT INTO decompte_lignes (decompte_id, prix_id, quantite_precedente, quantite_cumulee, prix_unitaire_ht) VALUES ($1,$2,$3,$3,$4)', [d.id, p.id, avant, p.prix_unitaire_ht]);
    }
    await recalculer(cl, d);
    return d.id;
  });
  res.status(201).json({ id });
}));

decomptesRouter.get('/decomptes/:id', need('decomptes', 'voir'), wrap(async (req, res) => {
  const d = await lireDecompte(await decompteAccessible(req.ctx, req.params.id));
  if (!can(req.ctx, 'decomptes', 'montants')) throw bad('Il faut voir les montants pour ouvrir un décompte.');
  res.json(d);
}));

decomptesRouter.put('/decomptes/:id', need('decomptes', 'ajouter'), wrap(async (req, res) => {
  const d = await decompteAccessible(req.ctx, req.params.id);
  if (d.statut !== 'brouillon') throw bad('Ce décompte est envoyé : il ne peut plus être modifié.');
  if (!can(req.ctx, 'decomptes', 'montants')) throw bad('Il faut voir les montants pour modifier un décompte.');
  const b = req.body || {};
  const r = await tx(async (cl) => {
    if (b.date_situation !== undefined) { if (!isDate(b.date_situation)) throw bad('Date invalide.'); await cl.query('UPDATE decomptes SET date_situation = $2 WHERE id = $1', [d.id, b.date_situation]); }
    if (b.avance_remboursee !== undefined) { const a = money(b.avance_remboursee || 0); if (!Number.isFinite(a) || a < 0) throw bad('Avance invalide.'); await cl.query('UPDATE decomptes SET avance_remboursee = $2 WHERE id = $1', [d.id, a]); d.avance_remboursee = a; }
    if (b.retenue_garantie_pct !== undefined) { const p = Number(b.retenue_garantie_pct); if (!Number.isFinite(p) || p < 0 || p > 20) throw bad('Retenue invalide.'); await cl.query('UPDATE decomptes SET retenue_garantie_pct = $2 WHERE id = $1', [d.id, p]); d.retenue_garantie_pct = p; }
    if (Array.isArray(b.lignes)) for (const l of b.lignes) {
      if (!isUuid(l.prix_id)) throw bad('Ligne invalide.');
      const qte = Number(l.quantite_cumulee);
      const ex = (await cl.query('SELECT l.quantite_precedente, p.designation FROM decompte_lignes l JOIN prix_marche p ON p.id = l.prix_id WHERE decompte_id = $1 AND prix_id = $2', [d.id, l.prix_id])).rows[0];
      if (!ex) throw bad('Ligne inconnue dans ce décompte.');
      if (!Number.isFinite(qte) || qte < 0) throw bad(`Quantité invalide pour « ${ex.designation} ».`);
      if (qte + 1e-9 < Number(ex.quantite_precedente)) throw bad(`« ${ex.designation} » : le cumul (${qte}) ne peut pas être inférieur au décompte précédent (${Number(ex.quantite_precedente)}).`);
      await cl.query('UPDATE decompte_lignes SET quantite_cumulee = $3 WHERE decompte_id = $1 AND prix_id = $2', [d.id, l.prix_id, qte]);
    }
    return recalculer(cl, d);
  });
  res.json(r);
}));

decomptesRouter.delete('/decomptes/:id', need('decomptes', 'supprimer'), wrap(async (req, res) => {
  const d = await decompteAccessible(req.ctx, req.params.id);
  if (d.statut !== 'brouillon') throw bad('Un décompte envoyé ne peut pas être supprimé.');
  await q('DELETE FROM decomptes WHERE id = $1', [d.id]);
  res.json({ ok: true });
}));

// Envoi au maître d'ouvrage : figé, échéance d'encaissement, message dans le salon, avancement du chantier mis à jour
decomptesRouter.post('/decomptes/:id/envoyer', need('decomptes', 'valider'), wrap(async (req, res) => {
  const d0 = await decompteAccessible(req.ctx, req.params.id);
  if (d0.statut !== 'brouillon') throw bad('Ce décompte est déjà envoyé.');
  const delai = Number(req.body?.delai_paiement_jours ?? 60);
  if (!Number.isInteger(delai) || delai < 0 || delai > 365) throw bad('Délai de paiement invalide.');
  const r = await tx(async (cl) => {
    const d = (await cl.query('SELECT * FROM decomptes WHERE id = $1 FOR UPDATE', [d0.id])).rows[0];
    const calc = await recalculer(cl, d);
    if (calc.ce_decompte_ht <= 0) throw bad('Ce décompte ne porte aucun nouveau montant : saisissez les quantités réalisées.');
    const c = (await cl.query('SELECT * FROM chantiers WHERE id = $1', [d.chantier_id])).rows[0];
    const envoi = aujourdhui();
    const e = (await cl.query(`INSERT INTO echeances (chantier_id, type, sens, libelle, beneficiaire, montant, date_echeance, mode, objet_type, objet_id, auteur_id)
      VALUES ($1,'decompte','encaisser',$2,$3,$4,$5,'virement','decompte',$6,$7) RETURNING id`,
      [c.id, `Encaissement du décompte n° ${d.numero}`, c.maitre_ouvrage, calc.net_a_payer_ttc, ajoutJours(envoi, delai), d.id, req.ctx.id])).rows[0];
    const mid = await publier(cl, { chantierId: c.id, salon: 'decomptes', auteurId: req.ctx.id, objetType: 'decompte', objetId: d.id,
      resume: { numero: d.numero, date: d.date_situation, statut: 'envoye', net_a_payer: calc.net_a_payer_ttc, travaux_cumules: calc.travaux_cumules_ht } });
    await cl.query(`UPDATE decomptes SET statut = 'envoye', envoye_le = $2, echeance_id = $3, message_id = $4 WHERE id = $1`, [d.id, envoi, e.id, mid]);
    if (Number(c.montant_marche_ht) > 0) await cl.query('UPDATE chantiers SET avancement = LEAST(100, round($2 / montant_marche_ht * 100, 2)) WHERE id = $1', [c.id, calc.travaux_cumules_ht]);
    return { ...calc, numero: d.numero, chantier: c.nom };
  });
  await journaliser(req.ctx, { action: 'validation', entite: 'decompte', entiteId: d0.id, libelle: `Décompte n° ${r.numero} de ${r.chantier} envoyé : ${dhs(r.net_a_payer_ttc)} TTC` });
  res.json(r);
}));

// ============================ PDF ============================
const require = createRequire(import.meta.url);
const PdfPrinter = require('pdfmake');
const vfs = require('pdfmake/build/vfs_fonts');
const police = (n) => Buffer.from((vfs.pdfMake ? vfs.pdfMake.vfs : vfs)[n], 'base64');
const printer = new PdfPrinter({ Roboto: { normal: police('Roboto-Regular.ttf'), bold: police('Roboto-Medium.ttf'), italics: police('Roboto-Italic.ttf'), bolditalics: police('Roboto-MediumItalic.ttf') } });
const LOGO = 'data:image/png;base64,' + fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'assets', 'sofap-logo-h.png')).toString('base64');
const OR = '#B67638', NOIR = '#111111', GRIS = '#5F5C57', TRAIT = '#E4E1DA';
const n2 = (n) => Number(n || 0).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/[  ]/g, ' ');
const nq = (n) => Number(n || 0).toLocaleString('fr-FR', { maximumFractionDigits: 3 }).replace(/[  ]/g, ' ');

function enPdf(def) {
  return new Promise((resolve, reject) => {
    const doc = printer.createPdfKitDocument(def); const parts = [];
    doc.on('data', (c) => parts.push(c)); doc.on('end', () => resolve(Buffer.concat(parts))); doc.on('error', reject); doc.end();
  });
}

decomptesRouter.get('/decomptes/:id/pdf', need('decomptes', 'voir'), wrap(async (req, res) => {
  if (!can(req.ctx, 'decomptes', 'montants')) throw bad('Il faut voir les montants pour imprimer un décompte.');
  const d = await lireDecompte(await decompteAccessible(req.ctx, req.params.id));
  const soc = (await q('SELECT * FROM parametres_societe WHERE id = 1')).rows[0];
  const h = (t, align = 'left') => ({ text: t, bold: true, color: '#FFFFFF', fillColor: NOIR, fontSize: 7.5, alignment: align });
  const corps = [[h('N°'), h('Désignation'), h('U'), h('Qté marché', 'right'), h('Cumul préc.', 'right'), h('Ce décompte', 'right'), h('Cumul', 'right'), h('P.U. HT', 'right'), h('Montant cumulé HT', 'right')]];
  let chapitre = null;
  for (const l of d.lignes) {
    if (l.chapitre && l.chapitre !== chapitre) { chapitre = l.chapitre; corps.push([{ text: chapitre.toUpperCase(), colSpan: 9, bold: true, color: OR, fontSize: 8, margin: [0, 4, 0, 0] }, '', '', '', '', '', '', '', '']); }
    const mois = Number(l.quantite_cumulee) - Number(l.quantite_precedente);
    corps.push([l.numero || '', l.designation, l.unite, { text: nq(l.quantite_marche), alignment: 'right' }, { text: nq(l.quantite_precedente), alignment: 'right' },
      { text: mois ? nq(mois) : '–', alignment: 'right', bold: !!mois }, { text: nq(l.quantite_cumulee), alignment: 'right' }, { text: n2(l.prix_unitaire_ht), alignment: 'right' }, { text: n2(l.montant_cumule_ht), alignment: 'right' }]);
  }
  const ligneRecap = (t, v, gras = false, couleur) => [{ text: t, bold: gras }, { text: v, alignment: 'right', bold: gras, color: couleur }];
  const def = {
    pageSize: 'A4', pageOrientation: 'landscape', pageMargins: [36, 36, 36, 46], defaultStyle: { font: 'Roboto', fontSize: 8.5, color: NOIR },
    footer: (page, pages) => ({ margin: [36, 10, 36, 0], columns: [
      { text: [soc.raison_sociale, soc.rc && 'RC ' + soc.rc, soc.if_fiscal && 'IF ' + soc.if_fiscal, soc.patente && 'Patente ' + soc.patente, soc.cnss && 'CNSS ' + soc.cnss, soc.ice && 'ICE ' + soc.ice].filter(Boolean).join(' · '), fontSize: 7, color: GRIS },
      { text: `Page ${page} / ${pages}`, alignment: 'right', fontSize: 7, color: GRIS, width: 80 }] }),
    content: [
      { columns: [
        { image: LOGO, width: 170 },
        { width: '*', alignment: 'right', stack: [
          { text: `DÉCOMPTE N° ${d.numero}`, fontSize: 18, bold: true },
          { text: `Situation des travaux au ${jj(d.date_situation)}`, color: OR, bold: true },
          { text: [soc.adresse, soc.ville].filter(Boolean).join(' · '), color: GRIS },
          { text: [soc.telephone && 'Tél. ' + soc.telephone, soc.email].filter(Boolean).join(' · '), color: GRIS },
        ] }] },
      { canvas: [{ type: 'rect', x: 0, y: 6, w: 770, h: 2, color: OR }], margin: [0, 0, 0, 10] },
      { columns: [
        { stack: [{ text: 'CHANTIER', fontSize: 7, color: GRIS, bold: true }, { text: `${d.chantier.nom} (${d.chantier.code})`, bold: true, fontSize: 10 }, d.chantier.ville ? { text: d.chantier.ville, color: GRIS } : ''] },
        { stack: [{ text: 'MAÎTRE D\'OUVRAGE', fontSize: 7, color: GRIS, bold: true }, { text: d.chantier.maitre_ouvrage || '—', bold: true, fontSize: 10 }] },
        { stack: [{ text: 'MONTANT DU MARCHÉ HT', fontSize: 7, color: GRIS, bold: true }, { text: n2(d.chantier.montant_marche_ht) + ' Dhs', bold: true, fontSize: 10 }] },
        { stack: [{ text: 'STATUT', fontSize: 7, color: GRIS, bold: true }, { text: d.statut === 'brouillon' ? 'Projet (non envoyé)' : `Envoyé le ${jj(d.envoye_le)}`, bold: true, fontSize: 10 }] },
      ], margin: [0, 0, 0, 12] },
      { table: { headerRows: 1, widths: [30, '*', 24, 52, 52, 52, 52, 60, 80], body: corps },
        layout: { hLineWidth: (i) => (i === 0 ? 0 : 0.5), vLineWidth: () => 0, hLineColor: () => TRAIT, paddingTop: () => 3, paddingBottom: () => 3 } },
      { columns: [
        { width: '*', stack: [
          { text: 'Arrêté le présent décompte à la somme de :', margin: [0, 14, 0, 2], color: GRIS },
          { text: montantEnLettres(d.net_a_payer_ttc).replace(/^./, (x) => x.toUpperCase()) + ' TTC.', bold: true },
          { text: d.statut === 'brouillon' ? '\nProjet de décompte — document de travail.' : '', italics: true, color: GRIS },
          { columns: [{ text: 'Pour l\'entreprise', bold: true, margin: [0, 26, 0, 0] }, { text: 'Pour le maître d\'ouvrage', bold: true, margin: [0, 26, 0, 0] }] },
        ] },
        { width: 290, margin: [0, 12, 0, 0], table: { widths: ['*', 110], body: [
          ligneRecap('Travaux cumulés HT', n2(d.travaux_cumules_ht)),
          ligneRecap(`Retenue de garantie ${nq(d.retenue_garantie_pct)} %`, '− ' + n2(d.retenue)),
          ...(Number(d.avance_remboursee) ? [ligneRecap('Remboursement de l\'avance (cumul)', '− ' + n2(d.avance_remboursee))] : []),
          ligneRecap('Net cumulé HT', n2(d.net_cumule_ht), true),
          ligneRecap('Moins décomptes précédents HT', '− ' + n2(d.deja_decompte_ht)),
          ligneRecap('Montant de ce décompte HT', n2(d.ce_decompte_ht), true),
          ligneRecap(`TVA ${nq(d.taux_tva)} %`, n2(d.tva)),
          [{ text: 'NET À PAYER TTC', bold: true, color: '#FFFFFF', fillColor: NOIR }, { text: n2(d.net_a_payer_ttc) + ' Dhs', bold: true, alignment: 'right', color: '#C9AA59', fillColor: NOIR }],
        ] }, layout: { hLineWidth: () => 0.5, vLineWidth: () => 0, hLineColor: () => TRAIT, paddingTop: () => 4, paddingBottom: () => 4 } },
      ] },
    ],
  };
  const pdf = await enPdf(def);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(`Decompte-${d.numero}-${d.chantier.nom}.pdf`)}`);
  res.send(pdf);
}));
export { majResume };
