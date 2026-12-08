// Données de démonstration : l'équipe SOFAP et les deux chantiers en cours.
// Les noms des personnes et des chantiers sont réels ; les montants, ouvriers et messages sont fictifs.
import { fileURLToPath } from 'node:url';
import { pool } from '../src/db.js';
import { hash } from '../src/auth.js';
import { migrate } from './migrate.js';

export const MOT_DE_PASSE_DEMO = 'Sofap2026!';

export async function seedDemo() {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const role = async (code) => (await c.query('SELECT id FROM roles WHERE code = $1', [code])).rows[0].id;
    const pw = await hash(MOT_DE_PASSE_DEMO);
    const user = async (nom, email, code) => (await c.query(
      'INSERT INTO utilisateurs (nom, email, mot_de_passe, role_id) VALUES ($1,$2,$3,$4) RETURNING id', [nom, email, pw, await role(code)])).rows[0].id;
    const ibrahim = await user('Ibrahim Jalili Idrissi', 'ibrahim@demo.sofap.ma', 'directeur');
    const bilal = await user('Bilal El Aoufi', 'bilal@demo.sofap.ma', 'co_gerant');
    const ahmed = await user('Ahmed Chilah', 'ahmed@demo.sofap.ma', 'chef_chantier');
    const nourdine = await user('Nourdine El Maedouri', 'nourdine@demo.sofap.ma', 'chef_chantier');

    const chantier = async (code, nom, o) => (await c.query(
      `INSERT INTO chantiers (code, nom, maitre_ouvrage, ville, type_marche, montant_marche_ht, budget_ht, date_debut, date_fin_prevue, avancement, chef_id, regle_pointage, periodicite_paie)
       VALUES ($1,$2,$3,$4,'prive',$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
      [code, nom, o.mo, o.ville, o.marche, o.budget, o.debut, o.fin, o.avancement, o.chef, o.regle, o.paie])).rows[0].id;
    const jnane = await chantier('CH-01', 'Jnane Azzahrae', { mo: 'Maître d\'ouvrage (à renseigner)', ville: 'Tanger', marche: 9800000, budget: 8300000,
      debut: '2026-03-02', fin: '2027-06-30', avancement: 62, chef: ahmed, regle: 'journee', paie: 'quinzaine' });
    const nawras = await chantier('CH-02', 'Nawras Hills', { mo: 'Maître d\'ouvrage (à renseigner)', ville: 'Tanger', marche: 6200000, budget: 5300000,
      debut: '2026-06-15', fin: '2027-09-30', avancement: 41, chef: nourdine, regle: 'journee', paie: 'semaine' });
    await c.query('INSERT INTO chantier_acces (chantier_id, utilisateur_id) VALUES ($1,$2), ($3,$4)', [jnane, ahmed, nawras, nourdine]);

    const msg = (ch, salon, auteur, texte, ilYaMin) => c.query(
      `INSERT INTO messages (chantier_id, salon, auteur_id, texte, cree_le) VALUES ($1,$2,$3,$4, now() - ($5 || ' minutes')::interval)`, [ch, salon, auteur, texte, String(ilYaMin)]);
    await msg(jnane, 'travaux', ahmed, 'Ferraillage des poteaux du bloc B terminé, coulage prévu demain matin.', 60 * 26);
    await msg(jnane, 'plans', ibrahim, 'Nouvelle version du plan de coffrage du bloc C à suivre à partir de lundi.', 60 * 24);
    await msg(jnane, 'travaux', ahmed, 'Coulage de la dalle du bloc B terminé.', 70);
    await msg(jnane, 'echeances', bilal, 'Traite du fournisseur d\'acier à régler avant vendredi.', 50);
    await msg(nawras, 'travaux', nourdine, 'Terrassement de la plateforme Est terminé. Début des fouilles en rigole.', 60 * 30);
    await msg(nawras, 'etudes', ibrahim, 'Rapport du laboratoire sur les sols reçu : contrainte admissible confirmée.', 60 * 5);
    await msg(nawras, 'travaux', nourdine, 'Livraison du béton retardée d\'une heure, l\'équipe avance sur le ferraillage.', 35);
    await c.query('COMMIT');
    return { ibrahim, bilal, ahmed, nourdine, jnane, nawras };
  } catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  migrate(() => {}).then(async () => {
    const n = (await pool.query('SELECT count(*)::int AS n FROM utilisateurs')).rows[0].n;
    if (n) { console.log('La base contient déjà des utilisateurs : rien à faire.'); return; }
    await seedDemo(); console.log(`Démonstration chargée. Mot de passe de tous les comptes : ${MOT_DE_PASSE_DEMO}`);
  }).then(() => pool.end()).catch((e) => { console.error(e.message); process.exit(1); });
}
