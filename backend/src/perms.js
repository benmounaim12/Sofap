import { q } from './db.js';
import { forbidden, notFound, isUuid } from './util.js';

export const SALONS = ['pointage', 'echeances', 'gasoil', 'factures', 'travaux', 'plans', 'etudes', 'decomptes', 'budget', 'pv'];
export const SALON_LIBELLES = { pointage: 'Pointage', echeances: 'Échéances', gasoil: 'Gasoil', factures: 'Factures', travaux: 'Travaux',
  plans: 'Plans', etudes: 'Études techniques', decomptes: 'Décomptes', budget: 'Budget et stock', pv: 'PV de réunion', equipe: 'Équipe' };
export const ADMIN_MODULES = ['chantiers', 'equipes', 'depot', 'clients', 'fournisseurs', 'banque', 'caisse', 'rh', 'utilisateurs', 'roles', 'journal', 'parametres'];
export const MODULES = [...SALONS, ...ADMIN_MODULES];
export const ACTIONS = ['voir', 'tous', 'ajouter', 'modifier', 'valider', 'montants', 'supprimer'];

// Utilisateur, rôle, droits et chantiers ouverts, relus à chaque requête : un changement s'applique tout de suite.
export async function loadContext(userId) {
  if (!isUuid(userId)) return null;
  const u = (await q(`SELECT u.id, u.nom, u.email, u.telephone, u.actif, r.id AS role_id, r.code AS role_code, r.libelle AS role_libelle, r.verrouille,
                      e.id AS equipe_id, e.nom AS equipe_nom, e.interne AS equipe_interne, e.couleur AS equipe_couleur
                      FROM utilisateurs u JOIN roles r ON r.id = u.role_id LEFT JOIN equipes e ON e.id = u.equipe_id WHERE u.id = $1`, [userId])).rows[0];
  if (!u || !u.actif) return null;
  const rows = (await q('SELECT p.module, p.action FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE rp.role_id = $1', [u.role_id])).rows;
  const perms = {};
  for (const r of rows) (perms[r.module] ||= []).push(r.action);
  // Compte d'une équipe prestataire : limité à son équipe, quels que soient les droits du rôle sur les chantiers
  const equipe = u.equipe_id ? { id: u.equipe_id, nom: u.equipe_nom, interne: u.equipe_interne, couleur: u.equipe_couleur } : null;
  const restreint = !!(equipe && !equipe.interne);
  const tous = !restreint && !!perms.chantiers?.includes('tous');
  const chantiers = tous ? null : (await q('SELECT chantier_id FROM chantier_acces WHERE utilisateur_id = $1', [u.id])).rows.map((r) => r.chantier_id);
  return { id: u.id, nom: u.nom, email: u.email, trigramme: initiales(u.nom), role: { id: u.role_id, code: u.role_code, libelle: u.role_libelle, verrouille: u.verrouille },
    perms, tousChantiers: tous, chantiers, equipe, equipeRestreinte: restreint ? equipe.id : null };
}
export const initiales = (nom) => String(nom || '').split(/\s+/).filter(Boolean).slice(0, 2).map((m) => m[0].toUpperCase()).join('');

export const can = (ctx, module, action) => !!(ctx.perms[module] && ctx.perms[module].includes(action));
export function need(module, action) {
  return (req, _res, next) => (can(req.ctx, module, action) ? next() : next(forbidden('Vous n\'avez pas le droit d\'effectuer cette action.')));
}
export function needAny(pairs) {
  return (req, _res, next) => (pairs.some(([m, a]) => can(req.ctx, m, a)) ? next() : next(forbidden('Vous n\'avez pas le droit d\'effectuer cette action.')));
}

export const voitChantier = (ctx, id) => ctx.tousChantiers || ctx.chantiers.includes(id);
// Filtre SQL des chantiers visibles : renvoie [clause, params]
export function filtreChantiers(ctx, col = 'c.id', idx = 1) {
  if (ctx.tousChantiers) return ['TRUE', []];
  return [`${col} = ANY($${idx})`, [ctx.chantiers]];
}
// Vérifie l'accès au chantier :id (404 si inconnu ou fermé à l'utilisateur, pour ne rien révéler)
export async function chantierAccessible(ctx, id) {
  if (!isUuid(id) || !voitChantier(ctx, id)) throw notFound('Chantier introuvable.');
  const c = (await q('SELECT * FROM chantiers WHERE id = $1', [id])).rows[0];
  if (!c) throw notFound('Chantier introuvable.');
  return c;
}
export const salonsVisibles = (ctx) => SALONS.filter((s) => can(ctx, s, 'voir'));

export const permsSubset = (sub, sup) => Object.entries(sub).every(([m, acts]) => acts.every((a) => sup[m] && sup[m].includes(a)));

// Normalise des droits envoyés par l'écran : seules les paires du catalogue ; tout droit d'un salon suppose « voir ».
export function normalizePerms(input, catalogue) {
  const out = {};
  for (const m of MODULES) {
    const permis = catalogue[m] || [];
    let acts = Array.isArray(input?.[m]) ? input[m].filter((a) => permis.includes(a)) : [];
    if (!acts.length) continue;
    if (permis.includes('voir') && !acts.includes('voir')) acts.push('voir');
    out[m] = ACTIONS.filter((a) => acts.includes(a));
  }
  return out;
}

// ---------------- Équipes ----------------
// Un compte d'équipe prestataire ne voit que les messages sans équipe et ceux de son équipe ;
// le personnel SOFAP voit les salons d'équipe s'il a « équipes : voir ».
export const voitSalonsEquipe = (ctx) => !!ctx.equipeRestreinte || can(ctx, 'equipes', 'voir');
export function filtreEquipe(ctx, alias = 'm', idx = 1) {
  if (ctx.equipeRestreinte) return [`(${alias}.equipe_id IS NULL OR ${alias}.equipe_id = $${idx})`, [ctx.equipeRestreinte]];
  if (!can(ctx, 'equipes', 'voir')) return [`${alias}.salon <> 'equipe'`, []];
  return ['TRUE', []];
}
export function voitMessageEquipe(ctx, salon, equipeId) {
  if (ctx.equipeRestreinte) return !equipeId || equipeId === ctx.equipeRestreinte;
  return salon !== 'equipe' || can(ctx, 'equipes', 'voir');
}
// Clé de lecture (pastilles « non lus ») : le salon, ou « equipe:<id> » pour le salon d'une équipe
export const cleLecture = (salon, equipeId) => (salon === 'equipe' ? `equipe:${equipeId}` : salon);
// Salons lisibles (codes de messages) : ceux du rôle, plus le salon d'équipe
export const salonsLecture = (ctx) => [...salonsVisibles(ctx), ...(voitSalonsEquipe(ctx) ? ['equipe'] : [])];
// Équipe imposée pour un compte d'équipe ; sinon celle demandée, ou l'équipe SOFAP par défaut
export async function equipeDemandee(ctx, demandee, chantierId) {
  if (ctx.equipeRestreinte) {
    if (demandee && demandee !== ctx.equipeRestreinte) throw forbidden('Vous ne pouvez agir que pour votre équipe.');
    return ctx.equipeRestreinte;
  }
  if (demandee) {
    if (!isUuid(demandee)) throw notFound('Équipe introuvable.');
    const e = (await q(`SELECT e.id FROM equipes e WHERE e.id = $1 AND (e.interne OR $2::uuid IS NULL OR EXISTS (SELECT 1 FROM chantier_equipes ce WHERE ce.equipe_id = e.id AND ce.chantier_id = $2))`,
      [demandee, chantierId || null])).rows[0];
    if (!e) throw notFound('Cette équipe ne travaille pas sur ce chantier.');
    return e.id;
  }
  return (await q('SELECT id FROM equipes WHERE interne')).rows[0].id;
}
export const equipeInterneId = async () => (await q('SELECT id FROM equipes WHERE interne')).rows[0].id;
