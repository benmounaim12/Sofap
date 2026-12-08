// Envois de fichiers (photos, vidéos, PDF) : rangés sur disque, servis seulement à qui voit le chantier.
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { bad } from './util.js';

export const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'uploads'));
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const MAX_MO = Number(process.env.UPLOAD_MAX_MO) > 0 ? Number(process.env.UPLOAD_MAX_MO) : 200;   // vidéos de chantier
const TYPES = /^(image\/(jpeg|png|webp|heic|heif|gif)|video\/(mp4|quicktime|webm|3gpp)|application\/pdf|application\/vnd\.openxmlformats-officedocument\.(wordprocessingml\.document|spreadsheetml\.sheet)|application\/msword|application\/vnd\.ms-excel|image\/vnd\.dwg|application\/acad|application\/dwg|application\/x-dwg|application\/octet-stream)$/;
const EXT_OK = /\.(jpe?g|png|webp|heic|heif|gif|mp4|mov|webm|3gp|pdf|docx?|xlsx?|dwg)$/i;

export const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOAD_DIR,
    filename: (_req, file, cb) => cb(null, crypto.randomUUID() + (path.extname(file.originalname).toLowerCase().replace(/[^.a-z0-9]/g, '').slice(0, 6))),
  }),
  limits: { fileSize: MAX_MO * 1024 * 1024, files: 12 },
  fileFilter: (_req, file, cb) => {
    if (!TYPES.test(file.mimetype) || !EXT_OK.test(file.originalname)) return cb(bad(`Type de fichier non accepté : ${file.originalname}. Photos, vidéos, PDF, Word, Excel ou plans DWG.`));
    cb(null, true);
  },
});

// Nom d'origine lisible (multer le lit en latin1)
export const nomFichier = (f) => { try { return Buffer.from(f.originalname, 'latin1').toString('utf8').slice(0, 200); } catch { return f.originalname.slice(0, 200); } };
export const cheminFichier = (fichier) => {
  const p = path.join(UPLOAD_DIR, path.basename(fichier));
  return p;
};
export function supprimerFichiers(files = []) {
  for (const f of files) fs.promises.unlink(f.path || cheminFichier(f.fichier)).catch(() => {});
}
export const MAX_UPLOAD_MO = MAX_MO;
