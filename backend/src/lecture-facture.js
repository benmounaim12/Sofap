// Lecture automatique d'une facture fournisseur (photo ou PDF).
// 1) Si ANTHROPIC_API_KEY est défini : lecture par Claude (meilleure qualité, lignes de détail comprises).
// 2) Sinon, ou en cas d'échec : texte du PDF (pdftotext) ou reconnaissance de caractères (Tesseract), puis repérage des champs.
// Le résultat est toujours une proposition : une personne la vérifie avant validation.
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const LANGUES = process.env.OCR_LANGUES || 'fra+eng';
const run = (cmd, args, timeout = 60000) => new Promise((resolve, reject) => {
  execFile(cmd, args, { timeout, maxBuffer: 20 * 1024 * 1024 }, (e, stdout) => (e ? reject(e) : resolve(stdout)));
});

// ---------------- Montants et dates au format marocain / français ----------------
export function lireMontant(s) {
  if (s == null) return null;
  let t = String(s).replace(/[^\d,.\s-]/g, '').trim().replace(/\s+/g, '');
  if (!t || !/\d/.test(t)) return null;
  const virgule = t.lastIndexOf(','), point = t.lastIndexOf('.');
  if (virgule > -1 && point > -1) {
    if (virgule > point) t = t.replace(/\./g, '').replace(',', '.');       // 15.500,00
    else t = t.replace(/,/g, '');                                            // 15,500.00
  } else if (virgule > -1) {
    t = t.length - virgule - 1 === 3 && t.split(',').length > 2 ? t.replace(/,/g, '') : t.replace(',', '.');
  } else if (point > -1 && t.split('.').length > 2) t = t.replace(/\.(?=\d{3}(\.|$))/g, '');
  const n = Number(t);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}
export function lireDate(s) {
  const m = String(s || '').match(/(\d{1,2})\s*[/.-]\s*(\d{1,2})\s*[/.-]\s*(\d{2,4})/);
  if (!m) return null;
  let [, j, mo, a] = m; if (a.length === 2) a = '20' + a;
  const d = `${a}-${mo.padStart(2, '0')}-${j.padStart(2, '0')}`;
  const x = new Date(d + 'T00:00:00Z');
  return isNaN(x) || x.getUTCMonth() + 1 !== Number(mo) ? null : d;
}

const MONTANT = /(\d{1,3}(?:[\s.  ]\d{3})*(?:[.,]\d{1,2})|\d+(?:[.,]\d{1,2})?)/g;
function dernierMontant(ligne) {
  const t = [...ligne.matchAll(MONTANT)].map((m) => lireMontant(m[1])).filter((n) => n != null && n > 0);
  return t.length ? t[t.length - 1] : null;
}

// Repère les champs dans le texte brut d'une facture
export function analyserTexte(texte) {
  const lignes = String(texte || '').split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const plat = lignes.join('\n');
  const out = { fournisseur: null, ice: null, numero: null, date: null, montant_ht: null, tva: null, taux_tva: null, montant_ttc: null, lignes: [] };

  const ices = [...plat.matchAll(/I\.?\s?C\.?\s?E\.?\s*[:n°º]*\s*((?:\d\s?){15})/gi)].map((m) => m[1].replace(/\s/g, ''));
  out.ice = ices[0] || (plat.match(/\b\d{15}\b/) || [null])[0];

  const num = plat.match(/facture\s*(?:n[°ºo.]?|num[ée]ro|no\.?)\s*[:#]?\s*([A-Z0-9][A-Z0-9/_.-]{1,24})/i) || plat.match(/\bn[°º]\s*(?:de\s+)?facture\s*[:#]?\s*([A-Z0-9][A-Z0-9/_.-]{1,24})/i);
  if (num) out.numero = num[1].replace(/[.,;:]$/, '');

  const ld = lignes.find((l) => /date/i.test(l) && lireDate(l)) || lignes.find((l) => /\bdu\b/i.test(l) && lireDate(l)) || lignes.find((l) => lireDate(l));
  if (ld) out.date = lireDate(ld.replace(/.*?(date|du)\s*/i, ''));

  for (const l of lignes) {
    const bas = l.toLowerCase();
    if (out.montant_ttc == null && /(total\s*t\.?t\.?c|montant\s*t\.?t\.?c|net\s*[àa]\s*payer|\bt\.?t\.?c\b)/i.test(bas)) out.montant_ttc = dernierMontant(l);
    else if (out.montant_ht == null && /(total\s*h\.?t|montant\s*h\.?t|\bh\.?t\.?\b)/i.test(bas) && !/ttc/i.test(bas)) out.montant_ht = dernierMontant(l);
    else if (out.tva == null && /\bt\.?v\.?a\b/i.test(bas) && !/(ttc|ht\b)/i.test(bas)) {
      const taux = l.match(/(\d{1,2}(?:[.,]\d+)?)\s*%/); if (taux) out.taux_tva = Number(taux[1].replace(',', '.'));
      const v = dernierMontant(l.replace(/\d{1,2}(?:[.,]\d+)?\s*%/, ''));
      if (v != null && v !== out.taux_tva) out.tva = v;
    }
  }
  completer(out);

  // Lignes de détail : « désignation  quantité  prix unitaire  total » quand quantité × prix ≈ total.
  // Les espaces des milliers rendent la lecture ambiguë (« 10 250,00 ») : on essaie chaque découpage possible.
  for (const l of lignes) {
    if (/total|tva|t\.?t\.?c|net\s*[àa]/i.test(l)) continue;
    const jetons = l.split(' ');
    let fin = jetons.length; while (fin > 0 && /^\d[\d.,]*$/.test(jetons[fin - 1])) fin--;
    const nums = jetons.slice(fin);
    if (nums.length < 3 || fin === 0) continue;
    const trouve = decouper(nums);
    if (trouve) out.lignes.push({ designation: jetons.slice(0, fin + trouve.reste).join(' ').replace(/[|:;-]+$/, '').trim().slice(0, 200), quantite: trouve.q, unite: null, prix_unitaire: trouve.pu, montant_ht: trouve.t });
  }

  // Fournisseur : première ligne « parlante » de l'en-tête (avant le mot facture), sans chiffres dominants
  const entete = lignes.slice(0, 8).filter((l) => !/facture|date|ice|client|tél|tel|fax|adresse|@|www/i.test(l) && /[a-z]{3}/i.test(l) && (l.match(/\d/g) || []).length < 4);
  if (entete.length) out.fournisseur = entete[0].slice(0, 120);
  return out;
}

// Découpe les derniers jetons numériques en (quantité, prix, total) cohérents ; les jetons non utilisés en tête restent dans la désignation.
function decouper(nums) {
  const groupe = (arr) => (arr.length === 1 || arr.slice(1).every((x) => /^\d{3}([.,]\d{1,3})?$/.test(x)) ? lireMontant(arr.join(' ')) : null);
  const n = nums.length;
  for (let debut = 0; debut <= n - 3; debut++)
    for (let i = debut + 1; i < n - 1; i++)
      for (let j = i + 1; j < n; j++) {
        const q = groupe(nums.slice(debut, i)), pu = groupe(nums.slice(i, j)), t = groupe(nums.slice(j));
        if (q > 0 && pu > 0 && t > 0 && Math.abs(q * pu - t) <= Math.max(0.05, t * 0.005)) return { q, pu, t, reste: debut };
      }
  return null;
}

// Déduit le champ manquant (HT, TVA, TTC) et vérifie la cohérence
export function completer(f) {
  const r = (n) => Math.round(n * 100) / 100;
  if (f.montant_ht != null && f.montant_ttc != null && f.tva == null) f.tva = r(f.montant_ttc - f.montant_ht);
  if (f.montant_ht != null && f.tva != null && f.montant_ttc == null) f.montant_ttc = r(f.montant_ht + f.tva);
  if (f.montant_ttc != null && f.tva != null && f.montant_ht == null) f.montant_ht = r(f.montant_ttc - f.tva);
  if (f.montant_ttc != null && f.montant_ht == null && f.taux_tva != null) { f.montant_ht = r(f.montant_ttc / (1 + f.taux_tva / 100)); f.tva = r(f.montant_ttc - f.montant_ht); }
  if (f.montant_ht > 0 && f.tva != null && f.taux_tva == null) {
    const t = (f.tva / f.montant_ht) * 100;
    const proche = [20, 14, 10, 7, 0].find((x) => Math.abs(x - t) < 0.6);
    if (proche != null) f.taux_tva = proche;
  }
  f.coherent = f.montant_ht != null && f.tva != null && f.montant_ttc != null ? Math.abs(f.montant_ht + f.tva - f.montant_ttc) <= 0.05 : null;
  return f;
}

// ---------------- Moteurs ----------------
async function texteLocal(fichier, mime) {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'sofap-lecture-'));
  try {
    if (mime === 'application/pdf') {
      const brut = await run('pdftotext', ['-layout', '-l', '3', fichier, '-']).catch(() => '');
      if (brut.replace(/\s/g, '').length > 80) return { texte: brut, moteur: 'pdf' };
      await run('pdftoppm', ['-r', '250', '-png', '-f', '1', '-l', '2', fichier, path.join(tmp, 'p')]);
      const pages = (await fs.readdir(tmp)).filter((f) => f.endsWith('.png')).sort();
      let texte = '';
      for (const p of pages) texte += await run('tesseract', [path.join(tmp, p), '-', '-l', LANGUES, '--psm', '6'], 90000) + '\n';
      return { texte, moteur: 'ocr' };
    }
    const texte = await run('tesseract', [fichier, '-', '-l', LANGUES, '--psm', '6'], 90000);
    return { texte, moteur: 'ocr' };
  } finally { fs.rm(tmp, { recursive: true, force: true }).catch(() => {}); }
}

const CONSIGNE = `Tu lis une facture fournisseur marocaine (BTP). Réponds uniquement par un objet JSON, sans texte autour, avec ces clés :
{"fournisseur": texte|null, "ice": "15 chiffres"|null, "numero": texte|null, "date": "AAAA-MM-JJ"|null, "montant_ht": nombre|null, "tva": nombre|null, "taux_tva": nombre|null, "montant_ttc": nombre|null,
 "lignes": [{"designation": texte, "quantite": nombre|null, "unite": texte|null, "prix_unitaire": nombre|null, "montant_ht": nombre|null}]}
Le fournisseur est l'émetteur de la facture, pas le client. Montants en dirhams, sans séparateur de milliers. N'invente rien : mets null si une valeur est illisible.`;

async function lectureClaude(fichier, mime) {
  const cle = process.env.ANTHROPIC_API_KEY;
  const donnees = (await fs.readFile(fichier)).toString('base64');
  const bloc = mime === 'application/pdf'
    ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: donnees } }
    : { type: 'image', source: { type: 'base64', media_type: mime === 'image/png' ? 'image/png' : mime === 'image/webp' ? 'image/webp' : 'image/jpeg', data: donnees } };
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 60000);
  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST', signal: ctrl.signal,
      headers: { 'content-type': 'application/json', 'x-api-key': cle, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: process.env.LECTURE_MODELE || 'claude-sonnet-5-5', max_tokens: 2000, messages: [{ role: 'user', content: [bloc, { type: 'text', text: CONSIGNE }] }] }),
    });
    if (!r.ok) throw new Error(`Claude : HTTP ${r.status}`);
    const j = await r.json();
    const txt = (j.content || []).map((c) => c.text || '').join('');
    const json = JSON.parse(txt.slice(txt.indexOf('{'), txt.lastIndexOf('}') + 1));
    const f = { fournisseur: json.fournisseur ?? null, ice: json.ice ? String(json.ice).replace(/\D/g, '') || null : null, numero: json.numero ?? null,
      date: /^\d{4}-\d{2}-\d{2}$/.test(json.date || '') ? json.date : lireDate(json.date), montant_ht: num(json.montant_ht), tva: num(json.tva),
      taux_tva: num(json.taux_tva), montant_ttc: num(json.montant_ttc),
      lignes: Array.isArray(json.lignes) ? json.lignes.slice(0, 100).map((l) => ({ designation: String(l.designation || '').slice(0, 200), quantite: num(l.quantite), unite: l.unite ? String(l.unite).slice(0, 20) : null,
        prix_unitaire: num(l.prix_unitaire), montant_ht: num(l.montant_ht) })).filter((l) => l.designation) : [] };
    return completer(f);
  } finally { clearTimeout(t); }
}
const num = (v) => (v == null || v === '' ? null : typeof v === 'number' ? Math.round(v * 100) / 100 : lireMontant(v));

export async function lireFacture(fichier, mime) {
  const debut = Date.now();
  if (process.env.ANTHROPIC_API_KEY && /^(image\/(jpeg|png|webp)|application\/pdf)$/.test(mime)) {
    try { return { ...(await lectureClaude(fichier, mime)), moteur: 'claude', duree_ms: Date.now() - debut }; }
    catch (e) { console.error('Lecture par Claude impossible, repli local :', e.message); }
  }
  try {
    const { texte, moteur } = await texteLocal(fichier, mime);
    return { ...analyserTexte(texte), moteur, texte: texte.slice(0, 6000), duree_ms: Date.now() - debut };
  } catch (e) {
    console.error('Lecture de facture impossible :', e.message);
    return { moteur: 'aucun', erreur: 'La facture n\'a pas pu être lue automatiquement : saisissez les montants.', lignes: [], duree_ms: Date.now() - debut };
  }
}
