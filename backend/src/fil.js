// Messages publiés automatiquement dans le fil quand on enregistre un pointage, un bon de gasoil, une échéance…
import { nomFichier } from './uploads.js';

export async function publier(c, { chantierId, salon, auteurId, texte = null, objetType, objetId, resume, fichiers = [], equipeId = null }) {
  const m = (await c.query(`INSERT INTO messages (chantier_id, salon, auteur_id, texte, objet_type, objet_id, resume, equipe_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [chantierId, salon, auteurId, texte, objetType, objetId, resume ? JSON.stringify(resume) : null, equipeId])).rows[0];
  for (const f of fichiers)
    await c.query('INSERT INTO pieces_jointes (message_id, chantier_id, nom, type_mime, taille, fichier) VALUES ($1,$2,$3,$4,$5,$6)',
      [m.id, chantierId, nomFichier(f), f.mimetype, f.size, f.filename]);
  if (auteurId)
    await c.query(`INSERT INTO lectures (utilisateur_id, chantier_id, salon, lu_jusqua) VALUES ($1,$2,$3, now())
      ON CONFLICT (utilisateur_id, chantier_id, salon) DO UPDATE SET lu_jusqua = now()`, [auteurId, chantierId, salon === 'equipe' ? `equipe:${equipeId}` : salon]);
  return m.id;
}

export async function majResume(c, messageId, resume, texte) {
  if (!messageId) return;
  await c.query('UPDATE messages SET resume = $2, texte = COALESCE($3, texte) WHERE id = $1', [messageId, JSON.stringify(resume), texte ?? null]);
}
