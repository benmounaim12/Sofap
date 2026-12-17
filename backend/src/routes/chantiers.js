import { Router } from 'express';
import fs from 'node:fs';
import { q, tx } from '../db.js';
import { wrap, bad, notFound, forbidden, str, isUuid, isDate, money } from '../util.js';
import { need, can, chantierAccessible, filtreChantiers, salonsVisibles, SALONS, SALON_LIBELLES, initiales, voitChantier,
  filtreEquipe, salonsLecture, voitSalonsEquipe, voitMessageEquipe, cleLecture } from '../perms.js';
import { upload, nomFichier, cheminFichier, supprimerFichiers } from '../uploads.js';
import { journaliser } from '../audit.js';

export const chantiersRouter = Router();

// Clés de montant dans le résumé d'un message : masquées pour qui n'a pas « voir les montants » sur le salon
const CLES_MONTANT = ['montant', 'montant_ht', 'montant_ttc', 'tva', 'cout', 'total', 'prix', 'net_a_payer'];
export function masquerMontants(ctx, salon, resume) {
  if (!resume || can(ctx, salon, 'montants')) return resume;
  const out = { ...resume };
  for (const k of CLES_MONTANT) delete out[k];
  if (Array.isArray(out.lignes)) out.lignes = out.lignes.map((l) => { const x = { ...l }; for (const k of CLES_MONTANT) delete x[k]; return x; });
  return out;
}

// Dépenses enregistrées par chantier (complété par les lots suivants : pointage, gasoil, factures)
export async function depensesParChantier(ids) {
  const out = Object.fromEntries(ids.map((id) => [id, 0]));
  const vues = (await q(`SELECT to_regclass('v_depenses_chantier') AS v`)).rows[0].v;
  if (vues && ids.length) for (const r of (await q('SELECT chantier_id, sum(montant_ht)::float AS t FROM v_depenses_chantier WHERE chantier_id = ANY($1) GROUP BY chantier_id', [ids])).rows) out[r.chantier_id] = r.t;
  return out;
}

const CLE_SQL = `CASE WHEN m.salon = 'equipe' THEN 'equipe:' || m.equipe_id ELSE m.salon END`;
async function nonLus(ctx, chantierIds) {
  const salons = salonsLecture(ctx);
  if (!chantierIds.length || !salons.length) return {};
  const [fe, pe] = filtreEquipe(ctx, 'm', 4);
  const rows = (await q(`SELECT m.chantier_id, ${CLE_SQL} AS cle, count(*)::int AS n FROM messages m
      LEFT JOIN lectures l ON l.utilisateur_id = $1 AND l.chantier_id = m.chantier_id AND l.salon = ${CLE_SQL}
      WHERE m.chantier_id = ANY($2) AND m.salon = ANY($3) AND ${fe} AND m.supprime_le IS NULL AND (m.auteur_id IS DISTINCT FROM $1)
        AND m.cree_le > COALESCE(l.lu_jusqua, '-infinity') GROUP BY 1, 2`, [ctx.id, chantierIds, salons, ...pe])).rows;
  const out = {};
  for (const r of rows) (out[r.chantier_id] ||= {})[r.cle] = r.n;
  return out;
}

// Équipes présentes sur des chantiers (un compte d'équipe ne voit que la sienne)
export async function equipesDesChantiers(ctx, ids) {
  if (!ids.length) return {};
  const rows = (await q(`SELECT ce.chantier_id, e.id, e.nom, e.couleur, e.interne FROM chantier_equipes ce JOIN equipes e ON e.id = ce.equipe_id
      WHERE ce.chantier_id = ANY($1) AND ($2::uuid IS NULL OR e.id = $2) ORDER BY e.interne DESC, e.nom`, [ids, ctx.equipeRestreinte])).rows;
  const out = {};
  for (const { chantier_id, ...e } of rows) (out[chantier_id] ||= []).push(e);
  return out;
}

// ---------------- Mur des chantiers ----------------
chantiersRouter.get('/chantiers', wrap(async (req, res) => {
  const [w, p] = filtreChantiers(req.ctx);
  const rows = (await q(`SELECT c.*, u.nom AS chef_nom, pj.nom AS projet_nom, pj.code AS projet_code, cl.id AS client_id, cl.nom AS client_nom,
      (SELECT json_build_object('salon', m.salon, 'texte', left(m.texte, 140), 'quand', m.cree_le, 'auteur', a.nom)
         FROM messages m LEFT JOIN utilisateurs a ON a.id = m.auteur_id WHERE m.chantier_id = c.id AND m.supprime_le IS NULL AND m.salon = ANY($${p.length + 1})
           AND ${filtreEquipe(req.ctx, 'm', p.length + 2)[0]}
         ORDER BY m.cree_le DESC LIMIT 1) AS dernier
    FROM chantiers c LEFT JOIN utilisateurs u ON u.id = c.chef_id LEFT JOIN projets pj ON pj.id = c.projet_id LEFT JOIN clients cl ON cl.id = pj.client_id WHERE ${w}
    ORDER BY (c.statut = 'termine'), c.nom`, [...p, salonsLecture(req.ctx), ...filtreEquipe(req.ctx, 'm', p.length + 2)[1]])).rows;
  const ids = rows.map((r) => r.id);
  const nl = await nonLus(req.ctx, ids);
  const dep = await depensesParChantier(ids);
  const voitBudget = can(req.ctx, 'budget', 'montants');
  const extra = await statsJour(ids);
  const eq = await equipesDesChantiers(req.ctx, ids);
  if (can(req.ctx, 'echeances', 'voir') && ids.length)
    for (const r of (await q(`SELECT chantier_id, count(*) FILTER (WHERE date_echeance < current_date)::int AS retard,
        count(*) FILTER (WHERE date_echeance BETWEEN current_date AND current_date + 7)::int AS semaine
        FROM echeances WHERE statut = 'a_venir' AND chantier_id = ANY($1) GROUP BY 1`, [ids])).rows)
      Object.assign(extra[r.chantier_id], { echeances_retard: r.retard, echeances_7j: r.semaine });
  res.json(rows.map((c) => ({
    ...c,
    montant_marche_ht: voitBudget ? c.montant_marche_ht : undefined,
    budget_ht: voitBudget ? c.budget_ht : undefined,
    depenses_ht: voitBudget ? dep[c.id] : undefined,
    budget_consomme: c.budget_ht > 0 ? Math.round((dep[c.id] / c.budget_ht) * 1000) / 10 : null,
    non_lus: nl[c.id] || {},
    equipes: eq[c.id] || [],
    ...extra[c.id],
  })));
}));

// Indicateurs du jour par chantier (le pointage arrive au lot 2)
async function statsJour(ids) {
  const out = Object.fromEntries(ids.map((id) => [id, { pointe_aujourdhui: null }]));
  const existe = (await q(`SELECT to_regclass('pointages') AS t`)).rows[0].t;
  if (existe && ids.length) {
    for (const r of (await q(`SELECT p.chantier_id, count(*) FILTER (WHERE l.etat <> 'absent')::int AS presents
        FROM pointages p JOIN pointage_lignes l ON l.pointage_id = p.id WHERE p.chantier_id = ANY($1) AND p.jour = current_date GROUP BY 1`, [ids])).rows)
      out[r.chantier_id].pointe_aujourdhui = r.presents;
  }
  return out;
}

function lireChantier(b, avant = {}) {
  const v = (k, max) => (Object.prototype.hasOwnProperty.call(b, k) ? str(b[k], max) : avant[k] ?? null);
  const num = (k) => {
    if (!Object.prototype.hasOwnProperty.call(b, k)) return avant[k] ?? null;
    if (b[k] === '' || b[k] == null) return null;
    const n = money(b[k]); if (!Number.isFinite(n) || n < 0) throw bad('Montant invalide.'); return n;
  };
  const date = (k) => {
    if (!Object.prototype.hasOwnProperty.call(b, k)) return avant[k] ?? null;
    if (!b[k]) return null; if (!isDate(b[k])) throw bad('Date invalide.'); return b[k];
  };
  const c = {
    nom: v('nom', 120), maitre_ouvrage: v('maitre_ouvrage', 200), adresse: v('adresse', 300), ville: v('ville', 80),
    type_marche: v('type_marche', 10) || 'prive', montant_marche_ht: num('montant_marche_ht'), budget_ht: num('budget_ht'),
    date_debut: date('date_debut'), date_fin_prevue: date('date_fin_prevue'), statut: v('statut', 20) || 'en_cours',
    avancement: Object.prototype.hasOwnProperty.call(b, 'avancement') ? Number(b.avancement) : (avant.avancement ?? 0),
    regle_pointage: v('regle_pointage', 10) || 'journee', periodicite_paie: v('periodicite_paie', 10) || 'quinzaine',
    retenue_garantie_pct: Object.prototype.hasOwnProperty.call(b, 'retenue_garantie_pct') ? Number(b.retenue_garantie_pct) : (avant.retenue_garantie_pct ?? 7),
    chef_id: Object.prototype.hasOwnProperty.call(b, 'chef_id') ? (b.chef_id || null) : (avant.chef_id ?? null),
    projet_id: Object.prototype.hasOwnProperty.call(b, 'projet_id') ? (b.projet_id || null) : (avant.projet_id ?? null),
  };
  if (c.projet_id && !isUuid(c.projet_id)) throw bad('Projet invalide.');
  if (!c.nom) throw bad('Indiquez le nom du chantier.');
  if (!Number.isFinite(c.avancement) || c.avancement < 0 || c.avancement > 100) throw bad('L\'avancement doit être entre 0 et 100 %.');
  if (!Number.isFinite(c.retenue_garantie_pct) || c.retenue_garantie_pct < 0 || c.retenue_garantie_pct > 20) throw bad('Retenue de garantie invalide.');
  if (c.chef_id && !isUuid(c.chef_id)) throw bad('Chef de chantier invalide.');
  return c;
}
const COLS = ['nom', 'maitre_ouvrage', 'adresse', 'ville', 'type_marche', 'montant_marche_ht', 'budget_ht', 'date_debut', 'date_fin_prevue', 'statut',
  'avancement', 'regle_pointage', 'periodicite_paie', 'retenue_garantie_pct', 'chef_id', 'projet_id'];

// Le maître d'ouvrage d'un chantier est le client de son projet (repris sur les décomptes)
async function rattacherProjet(c) {
  if (!c.projet_id) return c;
  const p = (await q('SELECT cl.nom FROM projets p JOIN clients cl ON cl.id = p.client_id WHERE p.id = $1', [c.projet_id])).rows[0];
  if (!p) throw bad('Projet introuvable.');
  return { ...c, maitre_ouvrage: p.nom };
}

chantiersRouter.post('/chantiers', need('chantiers', 'ajouter'), wrap(async (req, res) => {
  const c = await rattacherProjet(lireChantier(req.body || {}));
  const id = await tx(async (cl) => {
    await cl.query('LOCK TABLE chantiers IN SHARE ROW EXCLUSIVE MODE');
    const n = (await cl.query(`SELECT COALESCE(max(substring(code from 'CH-(\\d+)')::int), 0) + 1 AS n FROM chantiers`)).rows[0].n;
    const r = (await cl.query(`INSERT INTO chantiers (code, ${COLS.join(', ')}) VALUES ($1, ${COLS.map((_, i) => '$' + (i + 2)).join(', ')}) RETURNING id`,
      ['CH-' + String(n).padStart(2, '0'), ...COLS.map((k) => c[k])])).rows[0];
    if (c.chef_id) await cl.query('INSERT INTO chantier_acces (chantier_id, utilisateur_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [r.id, c.chef_id]);
    await cl.query('INSERT INTO chantier_equipes (chantier_id, equipe_id) SELECT $1, id FROM equipes WHERE interne ON CONFLICT DO NOTHING', [r.id]);
    // Budget saisi dès la création : montant par poste (postes par défaut) et postes ajoutés
    const postes = Array.isArray(req.body?.postes) && can(req.ctx, 'budget', 'montants') ? req.body.postes : [];
    for (const p of postes) {
      const montant = money(p.montant_ht ?? 0);
      if (!Number.isFinite(montant) || montant < 0) throw bad('Montant de budget invalide.');
      if (p.code) await cl.query('UPDATE postes_budget SET montant_ht = $3 WHERE chantier_id = $1 AND code = $2', [r.id, String(p.code).slice(0, 40), montant]);
      else if (str(p.libelle, 80)) await cl.query(`INSERT INTO postes_budget (chantier_id, code, libelle, montant_ht, ordre) VALUES ($1,$2,$3,$4,50)`, [r.id, 'p_' + Math.random().toString(36).slice(2, 8), str(p.libelle, 80), montant]);
    }
    if (postes.length) {
      const total = (await cl.query('SELECT COALESCE(sum(montant_ht), 0)::float AS t FROM postes_budget WHERE chantier_id = $1', [r.id])).rows[0].t;
      if (total > 0) await cl.query('UPDATE chantiers SET budget_ht = $2 WHERE id = $1', [r.id, total]);
    }
    return r.id;
  });
  await journaliser(req.ctx, { action: 'creation', entite: 'chantier', entiteId: id, libelle: `Création du chantier ${c.nom}` });
  res.status(201).json({ id });
}));

chantiersRouter.get('/chantiers/:id', wrap(async (req, res) => {
  const c = await chantierAccessible(req.ctx, req.params.id);
  const equipe = (await q(`SELECT u.id, u.nom, r.libelle AS role FROM utilisateurs u JOIN roles r ON r.id = u.role_id
      WHERE u.actif AND (u.id IN (SELECT utilisateur_id FROM chantier_acces WHERE chantier_id = $1)
        OR EXISTS (SELECT 1 FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE rp.role_id = r.id AND p.module = 'chantiers' AND p.action = 'tous'))
      ORDER BY r.verrouille DESC, r.libelle, u.nom`, [c.id])).rows.map((u) => ({ ...u, initiales: initiales(u.nom) }));
  const voitBudget = can(req.ctx, 'budget', 'montants');
  const dep = (await depensesParChantier([c.id]))[c.id];
  if (c.projet_id) Object.assign(c, (await q(`SELECT p.nom AS projet_nom, p.code AS projet_code, cl.id AS client_id, cl.nom AS client_nom
    FROM projets p JOIN clients cl ON cl.id = p.client_id WHERE p.id = $1`, [c.projet_id])).rows[0]);
  if (!voitBudget) { delete c.montant_marche_ht; delete c.budget_ht; }
  res.json({ ...c, depenses_ht: voitBudget ? dep : undefined, budget_consomme: c.budget_ht > 0 ? Math.round((dep / c.budget_ht) * 1000) / 10 : null,
    equipe, non_lus: (await nonLus(req.ctx, [c.id]))[c.id] || {},
    equipes: voitSalonsEquipe(req.ctx) ? (await equipesDesChantiers(req.ctx, [c.id]))[c.id] || [] : [],
    mon_equipe: req.ctx.equipe,
    salons: salonsVisibles(req.ctx).map((s) => ({ code: s, libelle: SALON_LIBELLES[s], ajouter: can(req.ctx, s, 'ajouter') })) });
}));

chantiersRouter.put('/chantiers/:id', need('chantiers', 'modifier'), wrap(async (req, res) => {
  const avant = await chantierAccessible(req.ctx, req.params.id);
  const c = await rattacherProjet(lireChantier(req.body || {}, avant));
  await q(`UPDATE chantiers SET ${COLS.map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE id = $1`, [avant.id, ...COLS.map((k) => c[k])]);
  if (c.chef_id) await q('INSERT INTO chantier_acces (chantier_id, utilisateur_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [avant.id, c.chef_id]);
  await journaliser(req.ctx, { action: 'modification', entite: 'chantier', entiteId: avant.id, libelle: `Chantier ${c.nom} modifié` });
  res.json({ ok: true });
}));

chantiersRouter.delete('/chantiers/:id', need('chantiers', 'supprimer'), wrap(async (req, res) => {
  const c = await chantierAccessible(req.ctx, req.params.id);
  const n = (await q('SELECT count(*)::int AS n FROM messages WHERE chantier_id = $1', [c.id])).rows[0].n;
  if (n) throw bad('Ce chantier a déjà un historique : passez-le au statut « Terminé » plutôt que de le supprimer.');
  await q('DELETE FROM chantiers WHERE id = $1', [c.id]);
  await journaliser(req.ctx, { action: 'suppression', entite: 'chantier', entiteId: c.id, libelle: `Suppression du chantier ${c.nom}` });
  res.json({ ok: true });
}));

// ---------------- Fil du chantier ----------------
const auteurVue = (r) => ({ id: r.auteur_id, nom: r.auteur_nom, initiales: initiales(r.auteur_nom), role: r.auteur_role });

export async function lireMessages(ctx, where, params, limite = 40) {
  const rows = (await q(`SELECT m.*, a.nom AS auteur_nom, ro.libelle AS auteur_role, eq.nom AS equipe_nom, eq.couleur AS equipe_couleur,
      COALESCE((SELECT json_agg(json_build_object('id', pj.id, 'nom', pj.nom, 'type_mime', pj.type_mime, 'taille', pj.taille) ORDER BY pj.cree_le)
                FROM pieces_jointes pj WHERE pj.message_id = m.id), '[]') AS fichiers
    FROM messages m LEFT JOIN utilisateurs a ON a.id = m.auteur_id LEFT JOIN roles ro ON ro.id = a.role_id LEFT JOIN equipes eq ON eq.id = m.equipe_id
    WHERE ${where} ORDER BY m.cree_le DESC LIMIT ${Number(limite)}`, params)).rows;
  return rows.map((m) => ({
    id: m.id, chantier_id: m.chantier_id, salon: m.salon, salon_libelle: m.salon === 'equipe' ? m.equipe_nom : SALON_LIBELLES[m.salon], texte: m.supprime_le ? null : m.texte,
    equipe: m.equipe_id ? { id: m.equipe_id, nom: m.equipe_nom, couleur: m.equipe_couleur } : null,
    supprime: !!m.supprime_le, objet_type: m.objet_type, objet_id: m.objet_id, resume: m.supprime_le ? null : masquerMontants(ctx, m.salon, m.resume),
    cree_le: m.cree_le, auteur: auteurVue(m), fichiers: m.supprime_le ? [] : m.fichiers,
    peut_supprimer: !m.supprime_le && !m.objet_type && (can(ctx, m.salon === 'equipe' ? 'equipes' : m.salon, m.salon === 'equipe' ? 'modifier' : 'supprimer')
      || (m.auteur_id === ctx.id && Date.now() - new Date(m.cree_le) < 15 * 60_000)),
  }));
}

chantiersRouter.get('/chantiers/:id/fil', wrap(async (req, res) => {
  const c = await chantierAccessible(req.ctx, req.params.id);
  let salons = salonsLecture(req.ctx);
  if (req.query.salon) { if (!salons.includes(req.query.salon) || req.query.salon === 'equipe') throw notFound('Salon introuvable.'); salons = [req.query.salon]; }
  const params = [c.id, salons]; let where = 'm.chantier_id = $1 AND m.salon = ANY($2)';
  if (req.query.equipe) {
    // Vue d'une équipe : son salon et tout ce qui la concerne (pointage, gasoil, suivi de ses tâches…)
    if (!isUuid(req.query.equipe) || !voitSalonsEquipe(req.ctx) || !voitMessageEquipe(req.ctx, 'equipe', req.query.equipe)) throw notFound('Équipe introuvable.');
    params.push(req.query.equipe); where += ` AND m.equipe_id = $${params.length}`;
  } else {
    const [fe, pe] = filtreEquipe(req.ctx, 'm', params.length + 1); params.push(...pe); where += ` AND ${fe}`;
  }
  if (req.query.avant) { const d = new Date(String(req.query.avant)); if (isNaN(d)) throw bad('Date invalide.'); params.push(d.toISOString()); where += ` AND m.cree_le < $${params.length}`; }
  if (req.query.medias === '1') where += ' AND EXISTS (SELECT 1 FROM pieces_jointes pj WHERE pj.message_id = m.id)';
  res.json(await lireMessages(req.ctx, where, params, Math.min(Number(req.query.limite) || 40, 200)));
}));

// Message simple (texte + photos/vidéos/documents) dans un salon
chantiersRouter.post('/chantiers/:id/messages', (req, res, next) => upload.array('fichiers', 12)(req, res, (e) => {
  if (e?.code === 'LIMIT_FILE_SIZE') return next(bad('Fichier trop volumineux.'));
  if (e?.code === 'LIMIT_FILE_COUNT') return next(bad('12 fichiers au maximum par envoi.'));
  next(e);
}), wrap(async (req, res) => {
  const files = req.files || [];
  try {
    const c = await chantierAccessible(req.ctx, req.params.id);
    const salon = String(req.body?.salon || '');
    let equipeId = req.ctx.equipeRestreinte || null;
    if (salon === 'equipe') {
      const demandee = req.ctx.equipeRestreinte || req.body?.equipe_id;
      if (!isUuid(demandee) || !voitSalonsEquipe(req.ctx)) throw bad('Choisissez une équipe.');
      if (!(await q('SELECT 1 FROM chantier_equipes WHERE chantier_id = $1 AND equipe_id = $2', [c.id, demandee])).rowCount) throw bad('Cette équipe ne travaille pas sur ce chantier.');
      equipeId = demandee;
    } else {
      if (!SALONS.includes(salon)) throw bad('Choisissez un salon.');
      if (!can(req.ctx, salon, 'ajouter')) throw forbidden(`Vous ne pouvez pas écrire dans le salon ${SALON_LIBELLES[salon]}.`);
    }
    const texte = str(req.body?.texte, 4000);
    if (!texte && !files.length) throw bad('Écrivez un message ou joignez un fichier.');
    const id = await tx(async (cl) => {
      const m = (await cl.query('INSERT INTO messages (chantier_id, salon, auteur_id, texte, equipe_id) VALUES ($1,$2,$3,$4,$5) RETURNING id', [c.id, salon, req.ctx.id, texte, equipeId])).rows[0];
      for (const f of files)
        await cl.query('INSERT INTO pieces_jointes (message_id, chantier_id, nom, type_mime, taille, fichier) VALUES ($1,$2,$3,$4,$5,$6)',
          [m.id, c.id, nomFichier(f), f.mimetype, f.size, f.filename]);
      await cl.query(`INSERT INTO lectures (utilisateur_id, chantier_id, salon, lu_jusqua) VALUES ($1,$2,$3, now())
        ON CONFLICT (utilisateur_id, chantier_id, salon) DO UPDATE SET lu_jusqua = now()`, [req.ctx.id, c.id, cleLecture(salon, equipeId)]);
      return m.id;
    });
    res.status(201).json((await lireMessages(req.ctx, 'm.id = $1', [id], 1))[0]);
  } catch (e) { supprimerFichiers(files); throw e; }
}));

chantiersRouter.delete('/messages/:id', wrap(async (req, res) => {
  if (!isUuid(req.params.id)) throw notFound();
  const m = (await q('SELECT * FROM messages WHERE id = $1 AND supprime_le IS NULL', [req.params.id])).rows[0];
  if (!m || !voitChantier(req.ctx, m.chantier_id) || !voitMessageEquipe(req.ctx, m.salon, m.equipe_id)
    || (m.salon === 'equipe' ? !voitSalonsEquipe(req.ctx) : !can(req.ctx, m.salon, 'voir'))) throw notFound();
  if (m.objet_type) throw bad('Ce message vient d\'un enregistrement (pointage, facture…) : annulez l\'enregistrement lui-même.');
  const auteurRecent = m.auteur_id === req.ctx.id && Date.now() - new Date(m.cree_le) < 15 * 60_000;
  if (!auteurRecent && !(m.salon === 'equipe' ? can(req.ctx, 'equipes', 'modifier') : can(req.ctx, m.salon, 'supprimer'))) throw forbidden('Vous ne pouvez plus supprimer ce message.');
  const pj = (await q('SELECT fichier FROM pieces_jointes WHERE message_id = $1', [m.id])).rows;
  await tx(async (cl) => {
    await cl.query('UPDATE messages SET supprime_le = now() WHERE id = $1', [m.id]);
    await cl.query('DELETE FROM pieces_jointes WHERE message_id = $1', [m.id]);
  });
  supprimerFichiers(pj);
  await journaliser(req.ctx, { action: 'suppression', entite: 'message', entiteId: m.id, libelle: `Message supprimé (salon ${SALON_LIBELLES[m.salon] || m.salon})` });
  res.json({ ok: true });
}));

chantiersRouter.post('/chantiers/:id/lu', wrap(async (req, res) => {
  const c = await chantierAccessible(req.ctx, req.params.id);
  const demande = req.body?.salon ? String(req.body.salon) : null;
  let salons;
  if (demande?.startsWith('equipe:')) {
    const eid = demande.slice(7);
    salons = isUuid(eid) && voitSalonsEquipe(req.ctx) && voitMessageEquipe(req.ctx, 'equipe', eid) ? [demande] : [];
  } else if (demande) salons = [demande].filter((s) => salonsVisibles(req.ctx).includes(s));
  else {
    const eqs = voitSalonsEquipe(req.ctx) ? ((await equipesDesChantiers(req.ctx, [c.id]))[c.id] || []).map((e) => `equipe:${e.id}`) : [];
    salons = [...salonsVisibles(req.ctx), ...eqs];
  }
  for (const s of salons)
    await q(`INSERT INTO lectures (utilisateur_id, chantier_id, salon, lu_jusqua) VALUES ($1,$2,$3, now())
      ON CONFLICT (utilisateur_id, chantier_id, salon) DO UPDATE SET lu_jusqua = now()`, [req.ctx.id, c.id, s]);
  res.json({ ok: true });
}));

// Fichier joint : seulement pour qui voit le chantier et le salon (lecture partielle prise en charge pour les vidéos)
chantiersRouter.get('/fichiers/:id', wrap(async (req, res) => {
  if (!isUuid(req.params.id)) throw notFound();
  const f = (await q(`SELECT pj.*, m.salon, m.equipe_id, o.equipe_id AS ouvrier_equipe FROM pieces_jointes pj LEFT JOIN messages m ON m.id = pj.message_id
    LEFT JOIN ouvriers o ON o.id = pj.ouvrier_id WHERE pj.id = $1`, [req.params.id])).rows[0];
  // Copie de CIN d'un ouvrier : réservée à qui voit le pointage (et, pour un compte d'équipe, à ses propres ouvriers)
  if (f?.ouvrier_id && (!can(req.ctx, 'pointage', 'voir') || (req.ctx.equipeRestreinte && f.ouvrier_equipe !== req.ctx.equipeRestreinte))) throw notFound('Fichier introuvable.');
  if (!f || !voitChantier(req.ctx, f.chantier_id) || (f.salon && (!voitMessageEquipe(req.ctx, f.salon, f.equipe_id)
    || (f.salon === 'equipe' ? !voitSalonsEquipe(req.ctx) : !can(req.ctx, f.salon, 'voir'))))) throw notFound('Fichier introuvable.');
  const p = cheminFichier(f.fichier);
  if (!fs.existsSync(p)) throw notFound('Fichier introuvable.');
  const inline = /^(image|video)\/|application\/pdf/.test(f.type_mime) && req.query.telecharger !== '1';
  res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.nom)}`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.type(f.type_mime);
  res.sendFile(p);
}));

// ---------------- Accès au chantier ----------------
chantiersRouter.put('/chantiers/:id/acces', need('utilisateurs', 'modifier'), wrap(async (req, res) => {
  const c = await chantierAccessible(req.ctx, req.params.id);
  const ids = req.body?.utilisateurs;
  if (!Array.isArray(ids) || ids.some((x) => !isUuid(x))) throw bad('Liste d\'utilisateurs invalide.');
  await tx(async (cl) => {
    await cl.query('DELETE FROM chantier_acces WHERE chantier_id = $1', [c.id]);
    if (ids.length) await cl.query('INSERT INTO chantier_acces (chantier_id, utilisateur_id) SELECT $1, id FROM utilisateurs WHERE id = ANY($2)', [c.id, ids]);
  });
  await journaliser(req.ctx, { action: 'droits', entite: 'chantier', entiteId: c.id, libelle: `Accès au chantier ${c.nom} mis à jour (${ids.length} personne(s))` });
  res.json({ ok: true });
}));
