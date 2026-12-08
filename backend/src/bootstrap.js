// Premier démarrage : crée le compte du directeur (ADMIN_EMAIL / ADMIN_PASSWORD)
// et, avec SEED_DEMO=true, charge aussi la démonstration. Ne fait rien si des utilisateurs existent déjà.
import { q } from './db.js';

export async function bootstrap(log = console.log) {
  const n = (await q('SELECT count(*)::int AS n FROM utilisateurs')).rows[0].n;
  if (n > 0) return;
  if (process.env.SEED_DEMO === 'true') {
    const { seedDemo } = await import('../scripts/seed-demo.js');
    await seedDemo();
    log('Données de démonstration chargées.');
  }
  const { ADMIN_EMAIL, ADMIN_PASSWORD, ADMIN_NOM } = process.env;
  if (ADMIN_EMAIL && ADMIN_PASSWORD) {
    const { createAdmin } = await import('../scripts/create-admin.js');
    await createAdmin({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD, nom: ADMIN_NOM || 'Directeur' });
    log('Compte directeur créé :', ADMIN_EMAIL);
  } else if (process.env.SEED_DEMO !== 'true') {
    log('Aucun utilisateur : définissez ADMIN_EMAIL et ADMIN_PASSWORD, puis redémarrez.');
  }
}
