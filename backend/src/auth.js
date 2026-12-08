import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { loadContext } from './perms.js';
import { HttpError } from './util.js';

const SECRET = process.env.JWT_SECRET || (process.env.NODE_ENV === 'production' ? null : 'dev-secret-a-changer');
if (!SECRET) throw new Error('JWT_SECRET est obligatoire en production.');
const COOKIE = 'sofap_token';
// Session glissante : expire après SESSION_IDLE_MIN minutes sans activité (120 par défaut).
// « Rester connecté » (téléphone du chef de chantier) : 30 jours, cookie conservé à la fermeture du navigateur.
export const IDLE_MIN = Number(process.env.SESSION_IDLE_MIN) > 0 ? Number(process.env.SESSION_IDLE_MIN) : 120;
const PERSIST_JOURS = Number(process.env.SESSION_PERSIST_JOURS) > 0 ? Number(process.env.SESSION_PERSIST_JOURS) : 30;
const RENOUVELLEMENT_S = 60;

export const hash = (pw) => bcrypt.hash(pw, 10);
export const verify = (pw, h) => bcrypt.compare(pw, h);

export function checkPassword(pw) {
  if (typeof pw !== 'string' || pw.length < 8) return 'Le mot de passe doit contenir au moins 8 caractères.';
  return null;
}

export function setSession(res, userId, persist = false) {
  const duree = persist ? PERSIST_JOURS * 86400 : IDLE_MIN * 60;
  const token = jwt.sign({ sub: userId, p: persist ? 1 : 0 }, SECRET, { expiresIn: duree });
  const secure = process.env.COOKIE_SECURE ? process.env.COOKIE_SECURE === 'true' : process.env.NODE_ENV === 'production';
  res.cookie(COOKIE, token, { httpOnly: true, sameSite: 'lax', secure, path: '/', ...(persist ? { maxAge: duree * 1000 } : {}) });
}
export const clearSession = (res) => res.clearCookie(COOKIE, { path: '/' });

export async function requireAuth(req, res, next) {
  try {
    const token = req.cookies?.[COOKIE];
    if (!token) throw new HttpError(401, 'Connexion requise.');
    let payload;
    try { payload = jwt.verify(token, SECRET); } catch { throw new HttpError(401, 'Session expirée.'); }
    const ctx = await loadContext(payload.sub);
    if (!ctx) throw new HttpError(401, 'Compte inactif ou introuvable.');
    if (Date.now() / 1000 - (payload.iat || 0) > RENOUVELLEMENT_S) setSession(res, payload.sub, payload.p === 1);
    req.ctx = ctx;
    next();
  } catch (e) { next(e); }
}

// Défense CSRF : les requêtes qui modifient des données portent un en-tête qu'un formulaire d'un autre site ne peut pas envoyer.
export function csrfGuard(req, _res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.get('x-requested-with') !== 'fetch') return next(new HttpError(403, 'Requête refusée.'));
  next();
}
