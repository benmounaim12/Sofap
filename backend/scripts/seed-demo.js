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
    await seedTerrain(c, { jnane, nawras, ahmed, nourdine, bilal });
    await c.query('COMMIT');
    return { ibrahim, bilal, ahmed, nourdine, jnane, nawras };
  } catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
}

// Ouvriers fictifs, pointages des 10 derniers jours ouvrés, bons de gasoil et échéances
async function seedTerrain(c, { jnane, nawras, ahmed, nourdine, bilal }) {
  const metiers = [['Maçon', 180, 6], ['Ferrailleur', 170, 4], ['Coffreur', 175, 3], ['Manœuvre', 120, 6], ['Conducteur d\'engin', 250, 1]];
  const prenoms = ['Mohamed', 'Abdelilah', 'Rachid', 'Hassan', 'Driss', 'Mustapha', 'Aziz', 'Khalid', 'Said', 'Youssef', 'Omar', 'Hicham', 'Jamal', 'Karim', 'Mehdi',
    'Abdellah', 'Noureddine', 'Brahim', 'Larbi', 'Hamid', 'Ayoub', 'Adil', 'Tarik', 'Samir', 'Anouar', 'Redouane', 'Fouad', 'Hamza', 'Ilyas', 'Zakaria'];
  const lettres = 'ABDEFHKLMNORST';
  let k = 0;
  const ouvriers = { [jnane]: [], [nawras]: [] };
  for (const [ch, facteur] of [[jnane, 1], [nawras, 0.7]])
    for (const [metier, tarif, n] of metiers)
      for (let i = 0; i < Math.max(1, Math.round(n * facteur)); i++) {
        const nom = `${prenoms[k % prenoms.length]} ${lettres[(k * 5) % lettres.length]}.`; k++;
        ouvriers[ch].push((await c.query('INSERT INTO ouvriers (nom, metier, chantier_id, tarif_jour, tarif_heure) VALUES ($1,$2,$3,$4,$5) RETURNING id, tarif_jour',
          [nom, metier, ch, tarif, Math.round(tarif / 8 * 100) / 100])).rows[0]);
      }
  const jours = [];
  for (let d = 1; jours.length < 10; d++) { const x = new Date(Date.now() - d * 86400000); if (x.getDay() !== 0) jours.push(x.toISOString().slice(0, 10)); }
  let alea = 7;
  const hasard = () => { alea = (alea * 9301 + 49297) % 233280; return alea / 233280; };
  for (const [ch, auteur] of [[jnane, ahmed], [nawras, nourdine]])
    for (const jour of jours) {
      const p = (await c.query(`INSERT INTO pointages (chantier_id, jour, regle, auteur_id, cree_le, valide_le, valide_par) VALUES ($1,$2,'journee',$3, $2::date + time '08:10', $2::date + time '18:00', $4) RETURNING id`, [ch, jour, auteur, bilal])).rows[0];
      let presents = 0, demis = 0, absents = 0, total = 0;
      for (const o of ouvriers[ch]) {
        const r = hasard(); const etat = r < 0.08 ? 'absent' : r < 0.14 ? 'demi' : 'present';
        const m = etat === 'present' ? Number(o.tarif_jour) : etat === 'demi' ? Number(o.tarif_jour) / 2 : 0;
        if (etat === 'present') presents++; else if (etat === 'demi') demis++; else absents++; total += m;
        await c.query('INSERT INTO pointage_lignes (pointage_id, ouvrier_id, etat, tarif, montant) VALUES ($1,$2,$3,$4,$5)', [p.id, o.id, etat, o.tarif_jour, m]);
      }
      const mid = (await c.query(`INSERT INTO messages (chantier_id, salon, auteur_id, objet_type, objet_id, resume, cree_le) VALUES ($1,'pointage',$2,'pointage',$3,$4, $5::date + time '08:10') RETURNING id`,
        [ch, auteur, p.id, JSON.stringify({ jour, presents, demis, absents, montant: total, valide: true }), jour])).rows[0].id;
      await c.query('UPDATE pointages SET message_id = $2 WHERE id = $1', [p.id, mid]);
    }
  const gasoil = [[jnane, ahmed, 'Pelle hydraulique', 180, '4 812 h'], [jnane, ahmed, 'Bétonnière', 40, null], [jnane, ahmed, 'Camion benne', 120, '182 340 km'],
    [nawras, nourdine, 'Chargeuse', 150, '2 214 h'], [nawras, nourdine, 'Compacteur', 60, '980 h']];
  for (const [i, [ch, auteur, engin, litres, compteur]] of gasoil.entries()) {
    const jour = jours[i * 2]; const montant = Math.round(litres * 11.6 * 100) / 100;
    const b = (await c.query(`INSERT INTO bons_gasoil (chantier_id, jour, engin, litres, prix_litre, montant, compteur, station, auteur_id, cree_le) VALUES ($1,$2,$3,$4,11.6,$5,$6,'Station du chantier',$7, $2::date + time '16:30') RETURNING id`,
      [ch, jour, engin, litres, montant, compteur, auteur])).rows[0];
    const mid = (await c.query(`INSERT INTO messages (chantier_id, salon, auteur_id, objet_type, objet_id, resume, cree_le) VALUES ($1,'gasoil',$2,'gasoil',$3,$4, $5::date + time '16:30') RETURNING id`,
      [ch, auteur, b.id, JSON.stringify({ jour, engin, litres, montant, compteur }), jour])).rows[0].id;
    await c.query('UPDATE bons_gasoil SET message_id = $2 WHERE id = $1', [b.id, mid]);
  }
  const ech = [[jnane, 'fournisseur', 'payer', 'Traite fournisseur acier', 'Fournisseur acier (fictif)', 86400, 3, 'traite'],
    [jnane, 'fournisseur', 'payer', 'Chèque fournisseur béton prêt à l\'emploi', 'Centrale à béton (fictif)', 42800, -2, 'chèque'],
    [nawras, 'decompte', 'encaisser', 'Encaissement du décompte n° 2', 'Maître d\'ouvrage', 512000, 10, 'virement'],
    [nawras, 'caution', 'payer', 'Renouvellement de la caution de bonne exécution', 'Banque', 3500, 21, null]];
  for (const [ch, type, sens, libelle, benef, montant, dans, mode] of ech) {
    const d = new Date(Date.now() + dans * 86400000).toISOString().slice(0, 10);
    const e = (await c.query(`INSERT INTO echeances (chantier_id, type, sens, libelle, beneficiaire, montant, date_echeance, mode, auteur_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [ch, type, sens, libelle, benef, montant, d, mode, bilal])).rows[0];
    const mid = (await c.query(`INSERT INTO messages (chantier_id, salon, auteur_id, objet_type, objet_id, resume, cree_le) VALUES ($1,'echeances',$2,'echeance',$3,$4, now() - interval '3 days') RETURNING id`,
      [ch, bilal, e.id, JSON.stringify({ libelle, beneficiaire: benef, montant, date_echeance: d, sens, mode })])).rows[0].id;
    await c.query('UPDATE echeances SET message_id = $2 WHERE id = $1', [e.id, mid]);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  migrate(() => {}).then(async () => {
    const n = (await pool.query('SELECT count(*)::int AS n FROM utilisateurs')).rows[0].n;
    if (n) { console.log('La base contient déjà des utilisateurs : rien à faire.'); return; }
    await seedDemo(); console.log(`Démonstration chargée. Mot de passe de tous les comptes : ${MOT_DE_PASSE_DEMO}`);
  }).then(() => pool.end()).catch((e) => { console.error(e.message); process.exit(1); });
}
