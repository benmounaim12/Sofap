import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { q } from '../db.js';
import { wrap, bad, HttpError } from '../util.js';
import { verify, hash, checkPassword, setSession, clearSession, requireAuth } from '../auth.js';
import { loadContext, SALON_LIBELLES, salonsVisibles, filtreChantiers } from '../perms.js';

export const authRouter = Router();

const limiter = rateLimit({ windowMs: 60_000, limit: Number(process.env.LOGIN_RATE_LIMIT) || 10, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Trop de tentatives. Réessayez dans une minute.' } });

export async function meView(ctx) {
  const societe = (await q('SELECT raison_sociale, ville FROM parametres_societe WHERE id = 1')).rows[0];
  const [w, p] = filtreChantiers(ctx);
  const chantiers = (await q(`SELECT c.id, c.code, c.nom, c.statut FROM chantiers c WHERE ${w}
    ORDER BY (c.statut = 'termine'), c.nom`, p)).rows;
  return {
    user: { id: ctx.id, nom: ctx.nom, initiales: ctx.trigramme, email: ctx.email },
    role: ctx.role, perms: ctx.perms, tousChantiers: ctx.tousChantiers, equipe: ctx.equipe, equipeRestreinte: ctx.equipeRestreinte,
    salons: salonsVisibles(ctx).map((s) => ({ code: s, libelle: SALON_LIBELLES[s] })),
    chantiers, societe,
  };
}

authRouter.post('/login', limiter, wrap(async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const pw = String(req.body?.mot_de_passe || '');
  if (!email || !pw) throw bad('Indiquez votre email et votre mot de passe.');
  const u = (await q('SELECT id, mot_de_passe, actif FROM utilisateurs WHERE lower(email) = $1', [email])).rows[0];
  if (!u || !u.actif || !(await verify(pw, u.mot_de_passe))) throw new HttpError(401, 'Email ou mot de passe incorrect.');
  const ctx = await loadContext(u.id);
  if (!ctx) throw new HttpError(401, 'Ce compte n\'a aucun accès configuré.');
  await q('UPDATE utilisateurs SET derniere_connexion = now() WHERE id = $1', [u.id]);
  setSession(res, u.id, req.body?.rester_connecte === true);
  res.json(await meView(ctx));
}));

authRouter.post('/logout', (_req, res) => { clearSession(res); res.json({ ok: true }); });
authRouter.get('/me', requireAuth, wrap(async (req, res) => res.json(await meView(req.ctx))));

authRouter.post('/me/password', requireAuth, wrap(async (req, res) => {
  const { ancien, nouveau } = req.body || {};
  const u = (await q('SELECT mot_de_passe FROM utilisateurs WHERE id = $1', [req.ctx.id])).rows[0];
  if (!(await verify(String(ancien || ''), u.mot_de_passe))) throw bad('Ancien mot de passe incorrect.');
  const err = checkPassword(nouveau); if (err) throw bad(err);
  await q('UPDATE utilisateurs SET mot_de_passe = $1 WHERE id = $2', [await hash(nouveau), req.ctx.id]);
  res.json({ ok: true });
}));
