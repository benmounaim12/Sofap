import { Router } from 'express';
import { q, tx } from '../db.js';
import { wrap, bad, notFound, forbidden, str, isUuid } from '../util.js';
import { need, needAny, permsSubset, normalizePerms, MODULES, ACTIONS, SALONS, SALON_LIBELLES, initiales } from '../perms.js';
import { hash, checkPassword } from '../auth.js';
import { journaliser } from '../audit.js';

export const adminRouter = Router();

const MODULE_LIBELLES = { ...SALON_LIBELLES, chantiers: 'Chantiers', equipes: 'Équipes (prestataires)', depot: 'Dépôt central', fournisseurs: 'Fournisseurs', clients: 'Clients et projets', banque: 'Banque et caisse', caisse: 'Registre de caisse', rh: 'RH et paie (personnel, bulletins)',
  utilisateurs: 'Utilisateurs', roles: 'Rôles et droits', journal: 'Journal d\'activité', parametres: 'Paramètres de la société' };
const ACTION_LIBELLES = { voir: 'Voir', tous: 'Tous les chantiers', ajouter: 'Ajouter', modifier: 'Modifier', valider: 'Valider',
  montants: 'Voir les montants', supprimer: 'Supprimer' };

async function catalogue() {
  const rows = (await q('SELECT module, action FROM permissions')).rows;
  const out = {};
  for (const r of rows) (out[r.module] ||= []).push(r.action);
  for (const m of Object.keys(out)) out[m] = ACTIONS.filter((a) => out[m].includes(a));
  return out;
}
async function rolePerms(roleId, c = { query: q }) {
  const rows = (await c.query('SELECT p.module, p.action FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE rp.role_id = $1', [roleId])).rows;
  const out = {};
  for (const r of rows) (out[r.module] ||= []).push(r.action);
  for (const m of Object.keys(out)) out[m] = ACTIONS.filter((a) => out[m].includes(a));
  return out;
}
async function setRolePerms(c, roleId, perms) {
  await c.query('DELETE FROM role_permissions WHERE role_id = $1', [roleId]);
  for (const [m, acts] of Object.entries(perms))
    await c.query('INSERT INTO role_permissions (role_id, permission_id) SELECT $1, id FROM permissions WHERE module = $2 AND action = ANY($3)', [roleId, m, acts]);
}
const aplat = (perms) => new Set(Object.entries(perms || {}).flatMap(([m, as]) => as.map((a) => `${m}:${a}`)));

// ---------------- Rôles ----------------
adminRouter.get('/roles', needAny([['roles', 'voir'], ['utilisateurs', 'voir']]), wrap(async (_req, res) => {
  const roles = (await q(`SELECT r.id, r.code, r.libelle, r.description, r.predefini, r.verrouille,
       (SELECT count(*) FROM utilisateurs u WHERE u.role_id = r.id AND u.actif) AS nb_utilisateurs
       FROM roles r ORDER BY r.predefini DESC, r.libelle`)).rows;
  for (const r of roles) r.perms = await rolePerms(r.id);
  res.json({ roles, catalogue: await catalogue(), salons: SALONS, modules: MODULES, moduleLibelles: MODULE_LIBELLES, actionLibelles: ACTION_LIBELLES });
}));

adminRouter.post('/roles', need('roles', 'ajouter'), wrap(async (req, res) => {
  const libelle = str(req.body?.libelle, 80); if (!libelle) throw bad('Indiquez le nom du rôle.');
  if ((await q('SELECT 1 FROM roles WHERE lower(libelle) = lower($1)', [libelle])).rowCount) throw bad('Ce rôle existe déjà.');
  let perms = {};
  if (req.body.copier_de) {
    if (!isUuid(req.body.copier_de)) throw bad('Rôle source invalide.');
    perms = await rolePerms(req.body.copier_de);
  } else if (req.body.perms) perms = normalizePerms(req.body.perms, await catalogue());
  if (!permsSubset(perms, req.ctx.perms)) throw forbidden('Vous ne pouvez pas donner des droits que vous n\'avez pas vous-même.');
  const id = await tx(async (c) => {
    const r = (await c.query('INSERT INTO roles (code, libelle, description) VALUES ($1,$2,$3) RETURNING id',
      ['perso_' + Math.random().toString(36).slice(2, 10), libelle, str(req.body.description, 300)])).rows[0];
    await setRolePerms(c, r.id, perms);
    return r.id;
  });
  await journaliser(req.ctx, { action: 'droits', entite: 'role', entiteId: id, libelle: `Création du rôle « ${libelle} »` });
  res.status(201).json({ id });
}));

adminRouter.put('/roles/:id', need('roles', 'modifier'), wrap(async (req, res) => {
  if (!isUuid(req.params.id)) throw notFound();
  const role = (await q('SELECT id, code, verrouille FROM roles WHERE id = $1', [req.params.id])).rows[0];
  if (!role) throw notFound();
  const libelle = str(req.body?.libelle, 80); if (!libelle) throw bad('Indiquez le nom du rôle.');
  if ((await q('SELECT 1 FROM roles WHERE lower(libelle) = lower($1) AND id <> $2', [libelle, role.id])).rowCount) throw bad('Ce nom est déjà pris.');
  if (role.verrouille) {
    await q('UPDATE roles SET libelle = $2, description = $3 WHERE id = $1', [role.id, libelle, str(req.body.description, 300)]);
    return res.json({ ok: true, note: 'Le rôle directeur garde toujours tous les droits.' });
  }
  if (role.id === req.ctx.role.id) throw forbidden('Vous ne pouvez pas modifier les droits de votre propre rôle.');
  const perms = normalizePerms(req.body.perms, await catalogue());
  if (!permsSubset(perms, req.ctx.perms)) throw forbidden('Vous ne pouvez pas donner des droits que vous n\'avez pas vous-même.');
  const avant = aplat(await rolePerms(role.id));
  await tx(async (c) => {
    await c.query('UPDATE roles SET libelle = $2, description = $3 WHERE id = $1', [role.id, libelle, str(req.body.description, 300)]);
    await setRolePerms(c, role.id, perms);
  });
  const apres = aplat(perms), ajoutes = [...apres].filter((x) => !avant.has(x)), retires = [...avant].filter((x) => !apres.has(x));
  if (ajoutes.length || retires.length)
    await journaliser(req.ctx, { action: 'droits', entite: 'role', entiteId: role.id, libelle: `Rôle « ${libelle} » : ${ajoutes.length} droit(s) ajouté(s), ${retires.length} retiré(s)`, details: { ajoutes, retires } });
  res.json({ ok: true });
}));

adminRouter.delete('/roles/:id', need('roles', 'supprimer'), wrap(async (req, res) => {
  if (!isUuid(req.params.id)) throw notFound();
  const role = (await q('SELECT id, libelle, verrouille, predefini FROM roles WHERE id = $1', [req.params.id])).rows[0];
  if (!role) throw notFound();
  if (role.verrouille) throw forbidden('Le rôle directeur ne peut pas être supprimé.');
  const n = (await q('SELECT count(*)::int AS n FROM utilisateurs WHERE role_id = $1', [role.id])).rows[0].n;
  if (n) throw bad(`Ce rôle est attribué à ${n} utilisateur(s). Changez leur rôle d'abord.`);
  await q('DELETE FROM roles WHERE id = $1', [role.id]);
  await journaliser(req.ctx, { action: 'suppression', entite: 'role', entiteId: role.id, libelle: `Suppression du rôle « ${role.libelle} »` });
  res.json({ ok: true });
}));

// ---------------- Utilisateurs ----------------
adminRouter.get('/utilisateurs', need('utilisateurs', 'voir'), wrap(async (_req, res) => {
  const rows = (await q(`SELECT u.id, u.nom, u.email, u.telephone, u.actif, u.derniere_connexion, u.role_id, r.libelle AS role_libelle, r.verrouille,
      u.equipe_id, e.nom AS equipe_nom, e.couleur AS equipe_couleur, e.interne AS equipe_interne,
      EXISTS (SELECT 1 FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE rp.role_id = r.id AND p.module = 'chantiers' AND p.action = 'tous') AS tous_chantiers,
      COALESCE((SELECT json_agg(json_build_object('id', c.id, 'nom', c.nom) ORDER BY c.nom) FROM chantier_acces a JOIN chantiers c ON c.id = a.chantier_id WHERE a.utilisateur_id = u.id), '[]') AS chantiers
    FROM utilisateurs u JOIN roles r ON r.id = u.role_id LEFT JOIN equipes e ON e.id = u.equipe_id ORDER BY u.actif DESC, r.verrouille DESC, tous_chantiers DESC, u.nom`)).rows;
  for (const u of rows) u.initiales = initiales(u.nom);
  res.json(rows);
}));

async function verifierRole(ctx, roleId) {
  if (!isUuid(roleId)) throw bad('Choisissez un rôle.');
  const r = (await q('SELECT id, libelle FROM roles WHERE id = $1', [roleId])).rows[0];
  if (!r) throw bad('Rôle introuvable.');
  if (!permsSubset(await rolePerms(r.id), ctx.perms)) throw forbidden('Vous ne pouvez pas attribuer un rôle qui a plus de droits que vous.');
  return r;
}
// Équipe d'un compte : vide = personnel SOFAP ; une équipe prestataire limite le compte à son équipe
async function lireEquipeCompte(v, avant = null) {
  if (v === undefined) return avant;
  if (v === '' || v == null) return null;
  if (!isUuid(v) || !(await q('SELECT 1 FROM equipes WHERE id = $1', [v])).rowCount) throw bad('Équipe introuvable.');
  return v;
}
async function majChantiers(c, userId, ids) {
  if (!Array.isArray(ids)) return;
  if (ids.some((x) => !isUuid(x))) throw bad('Chantier invalide.');
  await c.query('DELETE FROM chantier_acces WHERE utilisateur_id = $1', [userId]);
  if (ids.length) await c.query('INSERT INTO chantier_acces (chantier_id, utilisateur_id) SELECT id, $1 FROM chantiers WHERE id = ANY($2)', [userId, ids]);
}

adminRouter.post('/utilisateurs', need('utilisateurs', 'ajouter'), wrap(async (req, res) => {
  const b = req.body || {};
  const nom = str(b.nom, 120), email = str(b.email, 200)?.toLowerCase();
  if (!nom) throw bad('Indiquez le nom.');
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw bad('Email invalide.');
  const err = checkPassword(b.mot_de_passe); if (err) throw bad(err);
  const role = await verifierRole(req.ctx, b.role_id);
  const equipe = await lireEquipeCompte(b.equipe_id);
  if ((await q('SELECT 1 FROM utilisateurs WHERE lower(email) = $1', [email])).rowCount) throw bad('Un utilisateur a déjà cet email.');
  const id = await tx(async (c) => {
    const u = (await c.query('INSERT INTO utilisateurs (nom, email, telephone, mot_de_passe, role_id, equipe_id) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id',
      [nom, email, str(b.telephone, 40), await hash(b.mot_de_passe), role.id, equipe])).rows[0];
    await majChantiers(c, u.id, b.chantiers || []);
    return u.id;
  });
  await journaliser(req.ctx, { action: 'creation', entite: 'utilisateur', entiteId: id, libelle: `Création de l'utilisateur ${nom} (${role.libelle})` });
  res.status(201).json({ id });
}));

adminRouter.put('/utilisateurs/:id', need('utilisateurs', 'modifier'), wrap(async (req, res) => {
  if (!isUuid(req.params.id)) throw notFound();
  const u = (await q('SELECT u.*, r.verrouille FROM utilisateurs u JOIN roles r ON r.id = u.role_id WHERE u.id = $1', [req.params.id])).rows[0];
  if (!u) throw notFound();
  const b = req.body || {};
  const nom = str(b.nom, 120) || u.nom, email = (str(b.email, 200) || u.email).toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw bad('Email invalide.');
  if ((await q('SELECT 1 FROM utilisateurs WHERE lower(email) = $1 AND id <> $2', [email, u.id])).rowCount) throw bad('Un utilisateur a déjà cet email.');
  const roleId = b.role_id || u.role_id;
  const actif = b.actif === undefined ? u.actif : !!b.actif;
  if (u.id === req.ctx.id && (roleId !== u.role_id || !actif)) throw forbidden('Vous ne pouvez pas changer votre propre rôle ni désactiver votre compte.');
  if (roleId !== u.role_id) await verifierRole(req.ctx, roleId);
  if (u.verrouille && (roleId !== u.role_id || !actif)) {
    const restants = (await q(`SELECT count(*)::int AS n FROM utilisateurs x JOIN roles r ON r.id = x.role_id WHERE r.verrouille AND x.actif AND x.id <> $1`, [u.id])).rows[0].n;
    if (!restants) throw bad('Il doit rester au moins un directeur actif.');
  }
  if (b.mot_de_passe) { const err = checkPassword(b.mot_de_passe); if (err) throw bad(err); }
  const equipe = await lireEquipeCompte(b.equipe_id, u.equipe_id);
  if (u.id === req.ctx.id && equipe !== u.equipe_id) throw forbidden('Vous ne pouvez pas changer votre propre équipe.');
  if (equipe && u.verrouille) {
    const ext = (await q('SELECT NOT interne AS ext FROM equipes WHERE id = $1', [equipe])).rows[0].ext;
    if (ext) throw bad('Un directeur ne peut pas être rattaché à une équipe prestataire.');
  }
  await tx(async (c) => {
    await c.query('UPDATE utilisateurs SET nom = $2, email = $3, telephone = $4, role_id = $5, actif = $6, equipe_id = $7 WHERE id = $1',
      [u.id, nom, email, b.telephone === undefined ? u.telephone : str(b.telephone, 40), roleId, actif, equipe]);
    if (b.mot_de_passe) await c.query('UPDATE utilisateurs SET mot_de_passe = $2 WHERE id = $1', [u.id, await hash(b.mot_de_passe)]);
    await majChantiers(c, u.id, b.chantiers);
  });
  await journaliser(req.ctx, { action: 'modification', entite: 'utilisateur', entiteId: u.id,
    libelle: `Utilisateur ${nom} modifié${!actif && u.actif ? ' (désactivé)' : ''}${Array.isArray(b.chantiers) ? ' — chantiers ouverts mis à jour' : ''}` });
  res.json({ ok: true });
}));

// Liste courte pour les menus (chef de chantier d'un chantier)
adminRouter.get('/utilisateurs/options', needAny([['utilisateurs', 'voir'], ['chantiers', 'ajouter'], ['chantiers', 'modifier']]), wrap(async (_req, res) => {
  res.json((await q(`SELECT u.id, u.nom, r.libelle AS role FROM utilisateurs u JOIN roles r ON r.id = u.role_id WHERE u.actif ORDER BY u.nom`)).rows);
}));

// ---------------- Journal et paramètres ----------------
adminRouter.get('/journal', need('journal', 'voir'), wrap(async (req, res) => {
  const lim = Math.min(Number(req.query.limite) || 200, 1000);
  res.json((await q('SELECT * FROM journal_activite ORDER BY quand DESC LIMIT $1', [lim])).rows);
}));

const CHAMPS_SOCIETE = { raison_sociale: 200, ice: 30, rc: 30, if_fiscal: 30, patente: 30, cnss: 30, adresse: 300, ville: 80, telephone: 40, email: 120 };
adminRouter.get('/parametres', need('parametres', 'voir'), wrap(async (_req, res) => {
  res.json((await q('SELECT * FROM parametres_societe WHERE id = 1')).rows[0]);
}));
adminRouter.put('/parametres', need('parametres', 'modifier'), wrap(async (req, res) => {
  const cols = Object.keys(CHAMPS_SOCIETE).filter((k) => Object.prototype.hasOwnProperty.call(req.body || {}, k));
  if (cols.includes('raison_sociale') && !str(req.body.raison_sociale, 200)) throw bad('La raison sociale est obligatoire.');
  if (cols.length) await q(`UPDATE parametres_societe SET ${cols.map((k, i) => `${k} = $${i + 1}`).join(', ')} WHERE id = 1`,
    cols.map((k) => str(req.body[k], CHAMPS_SOCIETE[k])));
  await journaliser(req.ctx, { action: 'modification', entite: 'parametres', libelle: 'Paramètres de la société modifiés' });
  res.json({ ok: true });
}));
