// Données de démonstration : l'équipe SOFAP et les deux chantiers en cours.
// Les noms des personnes et des chantiers sont réels ; les montants, ouvriers et messages sont fictifs.
import { fileURLToPath } from 'node:url';
import { pool } from '../src/db.js';
import { hash } from '../src/auth.js';
import { migrate } from './migrate.js';
import { calculerDecompte } from '../src/routes/decomptes.js';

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
    // Clients et projets (fictifs) : un promoteur, deux projets
    const client = (await c.query(`INSERT INTO clients (code, nom, type, ville, telephone, delai_paiement_jours) VALUES ('CL-01', 'Promoteur Démo SA', 'prive', 'Tanger', '05 39 00 00 00', 60) RETURNING id`)).rows[0].id;
    const projet = async (code, nom) => (await c.query('INSERT INTO projets (code, client_id, nom, ville) VALUES ($1,$2,$3,\'Tanger\') RETURNING id', [code, client, nom])).rows[0].id;
    await c.query('UPDATE chantiers SET projet_id = $2, maitre_ouvrage = $3 WHERE id = $1', [jnane, await projet('PR-01', 'Résidence Jnane Azzahrae'), 'Promoteur Démo SA']);
    await c.query('UPDATE chantiers SET projet_id = $2, maitre_ouvrage = $3 WHERE id = $1', [nawras, await projet('PR-02', 'Lotissement Nawras Hills'), 'Promoteur Démo SA']);
    await c.query(`INSERT INTO comptes_bancaires (type, nom, banque, solde_initial, date_solde_initial, principal) VALUES
      ('banque', 'Banque Démo — compte courant', 'Banque Démo', 850000, '2026-01-01', true), ('caisse', 'Caisse du siège', NULL, 20000, '2026-01-01', false)`);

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
    await seedAchats(c, { jnane, nawras, ahmed, nourdine, bilal, ibrahim });
    await seedDecomptes(c, { jnane, nawras, ibrahim });
    await c.query('UPDATE echeances e SET fournisseur_id = f.fournisseur_id FROM factures f WHERE f.echeance_id = e.id AND e.fournisseur_id IS NULL');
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

// Budget par poste, fournisseurs, factures, dépôt central (montants fictifs)
async function seedAchats(c, { jnane, nawras, ahmed, nourdine, bilal, ibrahim }) {
  const budgets = { [jnane]: { materiaux: 3900000, second_oeuvre: 1500000, main_oeuvre: 1700000, gasoil: 260000, location: 300000, sous_traitance: 400000, depot: 180000, divers: 60000 },
    [nawras]: { materiaux: 2500000, second_oeuvre: 900000, main_oeuvre: 1100000, gasoil: 180000, location: 250000, sous_traitance: 220000, depot: 110000, divers: 40000 } };
  for (const [ch, b] of Object.entries(budgets)) for (const [code, m] of Object.entries(b)) await c.query('UPDATE postes_budget SET montant_ht = $3 WHERE chantier_id = $1 AND code = $2', [ch, code, m]);
  const fo = async (nom, ice, delai) => (await c.query('INSERT INTO fournisseurs (nom, ice, delai_paiement_jours) VALUES ($1,$2,$3) RETURNING id', [nom, ice, delai])).rows[0].id;
  const acier = await fo('Aciers du Détroit (fictif)', '002345678000011', 60);
  const beton = await fo('Béton Plus Tanger (fictif)', '003456789000022', 30);
  const quinc = await fo('Quincaillerie Al Amal (fictif)', null, 0);
  const poste = async (ch, code) => (await c.query('SELECT id FROM postes_budget WHERE chantier_id = $1 AND code = $2', [ch, code])).rows[0].id;
  const factures = [
    [jnane, acier, 'Aciers du Détroit (fictif)', 'AD-2026-0418', 18, 'materiaux', 412500, ahmed],
    [jnane, beton, 'Béton Plus Tanger (fictif)', 'BP-7712', 9, 'materiaux', 186000, ahmed],
    [nawras, acier, 'Aciers du Détroit (fictif)', 'AD-2026-0431', 6, 'materiaux', 238000, nourdine],
    [nawras, quinc, 'Quincaillerie Al Amal (fictif)', 'Q-551', 4, 'divers', 6400, nourdine],
  ];
  for (const [ch, foId, nom, numero, ilYa, code, ht, auteur] of factures) {
    const d = new Date(Date.now() - ilYa * 86400000).toISOString().slice(0, 10);
    const tva = Math.round(ht * 0.2 * 100) / 100, ttc = Math.round(ht * 1.2 * 100) / 100;
    const pid = await poste(ch, code);
    const f = (await c.query(`INSERT INTO factures (chantier_id, fournisseur_id, fournisseur_nom, numero, date_facture, montant_ht, tva, taux_tva, montant_ttc, poste_id, statut, auteur_id, valide_par, valide_le, date_paiement, cree_le)
      VALUES ($1,$2,$3,$4,$5,$6,$7,20,$8,$9,'validee',$10,$11, now() - interval '1 day', $5::date + 60, $5::date + time '11:00') RETURNING id`, [ch, foId, nom, numero, d, ht, tva, ttc, pid, auteur, bilal])).rows[0];
    const libPoste = (await c.query('SELECT libelle FROM postes_budget WHERE id = $1', [pid])).rows[0].libelle;
    const mid = (await c.query(`INSERT INTO messages (chantier_id, salon, auteur_id, objet_type, objet_id, resume, cree_le) VALUES ($1,'factures',$2,'facture',$3,$4, $5::date + time '11:00') RETURNING id`,
      [ch, auteur, f.id, JSON.stringify({ fournisseur: nom, numero, date: d, montant_ttc: ttc, statut: 'validee', poste: libPoste, destination: 'chantier' }), d])).rows[0].id;
    const e = (await c.query(`INSERT INTO echeances (chantier_id, type, sens, libelle, beneficiaire, montant, date_echeance, objet_type, objet_id, auteur_id) VALUES ($1,'fournisseur','payer',$2,$3,$4,$5::date + 60,'facture',$6,$7) RETURNING id`,
      [ch, `Facture ${nom} n° ${numero}`, nom, ttc, d, f.id, bilal])).rows[0];
    await c.query('UPDATE factures SET message_id = $2, echeance_id = $3 WHERE id = $1', [f.id, mid, e.id]);
  }
  // Dépôt central
  const articles = [['Ciment CPJ 45 (sac 50 kg)', 'sac', 'Liants', 380, 66], ['Fer à béton HA 12', 'barre', 'Aciers', 240, 78], ['Fer à béton HA 8', 'barre', 'Aciers', 300, 34],
    ['Fil à ligaturer', 'kg', 'Aciers', 45, 19], ['Agglos 20 cm', 'u', 'Maçonnerie', 1800, 6.2], ['Planche de coffrage 4 m', 'u', 'Coffrage', 120, 85],
    ['Clous 70 mm', 'kg', 'Quincaillerie', 30, 22], ['Gants de chantier', 'paire', 'Sécurité', 60, 12], ['Casque de chantier', 'u', 'Sécurité', 14, 45]];
  const ids = {};
  for (const [designation, unite, cat, qte, cout] of articles) {
    // le catalogue prédéfini peut déjà contenir l'article : on le complète
    const a = (await c.query(`INSERT INTO articles (designation, unite, categorie, cmup, seuil_alerte) VALUES ($1,$2,$3,$4,$5)
      ON CONFLICT (lower(designation), unite) DO UPDATE SET cmup = EXCLUDED.cmup, seuil_alerte = EXCLUDED.seuil_alerte RETURNING id`, [designation, unite, cat, cout, Math.round(qte / 4)])).rows[0];
    ids[designation] = a.id;
    await c.query(`INSERT INTO mouvements_depot (article_id, type, quantite, cout_unitaire, note, auteur_id, jour) VALUES ($1,'entree',$2,$3,'Stock initial',$4, current_date - 30)`, [a.id, qte, cout, ibrahim]);
  }
  // une livraison passée et une demande en attente
  await c.query(`INSERT INTO mouvements_depot (article_id, type, quantite, cout_unitaire, chantier_id, auteur_id, jour) VALUES ($1,'sortie',-80,66,$2,$3, current_date - 6), ($4,'sortie',-10,45,$2,$3, current_date - 6)`,
    [ids['Ciment CPJ 45 (sac 50 kg)'], jnane, bilal, ids['Casque de chantier']]);
  const d = (await c.query(`INSERT INTO demandes_materiel (chantier_id, note, auteur_id, cree_le) VALUES ($1,'Pour le coffrage du bloc C', $2, now() - interval '2 hours') RETURNING id`, [jnane, ahmed])).rows[0];
  await c.query('INSERT INTO demande_lignes (demande_id, article_id, quantite) VALUES ($1,$2,40), ($1,$3,10)', [d.id, ids['Planche de coffrage 4 m'], ids['Clous 70 mm']]);
  const mid = (await c.query(`INSERT INTO messages (chantier_id, salon, auteur_id, texte, objet_type, objet_id, resume, cree_le) VALUES ($1,'budget',$2,'Pour le coffrage du bloc C','mouvement',$3,$4, now() - interval '2 hours') RETURNING id`,
    [jnane, ahmed, d.id, JSON.stringify({ libelle: 'Demande de matériel au dépôt', lignes: [{ article: 'Planche de coffrage 4 m', unite: 'u', quantite: 40 }, { article: 'Clous 70 mm', unite: 'kg', quantite: 10 }] })])).rows[0].id;
  await c.query('UPDATE demandes_materiel SET message_id = $2 WHERE id = $1', [d.id, mid]);
}

// Bordereaux des prix et décomptes (quantités et prix fictifs)
async function seedDecomptes(c, { jnane, nawras, ibrahim }) {
  const bordereaux = {
    [nawras]: [['Terrassement', '1.1', 'Terrassements généraux', 'm³', 1200, 45, [800, 1200, 1200]], ['Gros œuvre', '2.1', 'Béton armé en fondations', 'm³', 320, 1450, [200, 320, 320]],
      ['Gros œuvre', '2.2', 'Béton armé poteaux et poutres', 'm³', 260, 1650, [40, 140, 200]], ['Gros œuvre', '2.3', 'Dalles et planchers', 'm²', 2400, 240, [0, 600, 1000]],
      ['Maçonnerie', '3.1', 'Maçonnerie d\'agglos 20 cm', 'm²', 3100, 120, [0, 0, 500]], ['Maçonnerie', '3.2', 'Enduits intérieurs', 'm²', 6200, 55, [0, 0, 0]]],
    [jnane]: [['Terrassement', '1.1', 'Décapage et terrassements', 'm³', 2600, 42, [2600, 2600]], ['Gros œuvre', '2.1', 'Béton armé en fondations', 'm³', 540, 1420, [540, 540]],
      ['Gros œuvre', '2.2', 'Béton armé poteaux et poutres', 'm³', 610, 1620, [300, 420]], ['Gros œuvre', '2.3', 'Dalles et planchers', 'm²', 5200, 235, [1800, 3100]],
      ['Maçonnerie', '3.1', 'Maçonnerie d\'agglos 20 cm', 'm²', 7400, 118, [900, 2600]], ['Second œuvre', '4.1', 'Carrelage et revêtements', 'm²', 4800, 190, [0, 0]]],
  };
  for (const [ch, lignes] of Object.entries(bordereaux)) {
    const ids = [];
    for (const [k, [chap, num, des, u, qte, pu]] of lignes.entries())
      ids.push((await c.query('INSERT INTO prix_marche (chantier_id, ordre, numero, chapitre, designation, unite, quantite_marche, prix_unitaire_ht) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id', [ch, k, num, chap, des, u, qte, pu])).rows[0].id);
    const total = lignes.reduce((s, l) => s + l[4] * l[5], 0);
    await c.query('UPDATE chantiers SET montant_marche_ht = $2 WHERE id = $1', [ch, total]);
    const nb = lignes[0][6].length; let deja = 0;
    const dernierEnvoye = ch === nawras ? nb - 2 : nb - 1;
    for (let n = 0; n < nb; n++) {
      const brouillon = ch === nawras && n === nb - 1;
      const date = new Date(Date.now() - (nb - n) * 30 * 86400000 + (brouillon ? 28 : 0) * 86400000).toISOString().slice(0, 10);
      const ls = lignes.map((l, k) => ({ prix_id: ids[k], quantite_precedente: n ? l[6][n - 1] : 0, quantite_cumulee: l[6][n], prix_unitaire_ht: l[5] }));
      const r = calculerDecompte({ lignes: ls, retenuePct: 7, tauxTva: 20, dejaHt: deja });
      const d = (await c.query(`INSERT INTO decomptes (chantier_id, numero, date_situation, statut, retenue_garantie_pct, taux_tva, travaux_cumules_ht, retenue, net_cumule_ht, deja_decompte_ht, ce_decompte_ht, tva, net_a_payer_ttc, envoye_le, paye_le, auteur_id)
        VALUES ($1,$2,$3,$4,7,20,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
        [ch, n + 1, date, brouillon ? 'brouillon' : (n < dernierEnvoye ? 'paye' : 'envoye'), r.travaux_cumules_ht, r.retenue, r.net_cumule_ht, r.deja_decompte_ht, r.ce_decompte_ht, r.tva, r.net_a_payer_ttc,
          brouillon ? null : date, !brouillon && n < dernierEnvoye ? date : null, ibrahim])).rows[0];
      for (const l of ls) await c.query('INSERT INTO decompte_lignes (decompte_id, prix_id, quantite_precedente, quantite_cumulee, prix_unitaire_ht, montant_cumule_ht) VALUES ($1,$2,$3,$4,$5,$6)',
        [d.id, l.prix_id, l.quantite_precedente, l.quantite_cumulee, l.prix_unitaire_ht, Math.round(l.quantite_cumulee * l.prix_unitaire_ht * 100) / 100]);
      if (!brouillon) {
        deja = Math.round((deja + r.ce_decompte_ht) * 100) / 100;
        const paye = n < dernierEnvoye;
        const mid = (await c.query(`INSERT INTO messages (chantier_id, salon, auteur_id, objet_type, objet_id, resume, cree_le) VALUES ($1,'decomptes',$2,'decompte',$3,$4, $5::date + time '17:00') RETURNING id`,
          [ch, ibrahim, d.id, JSON.stringify({ numero: n + 1, date, statut: paye ? 'paye' : 'envoye', net_a_payer: r.net_a_payer_ttc, travaux_cumules: r.travaux_cumules_ht }), date])).rows[0].id;
        const echeance = new Date(new Date(date).getTime() + 60 * 86400000).toISOString().slice(0, 10);
        const e = (await c.query(`INSERT INTO echeances (chantier_id, type, sens, libelle, beneficiaire, montant, date_echeance, mode, statut, reglee_le, objet_type, objet_id, auteur_id)
          VALUES ($1,'decompte','encaisser',$2,'Maître d''ouvrage',$3,$4,'virement',$5,$6,'decompte',$7,$8) RETURNING id`,
          [ch, `Encaissement du décompte n° ${n + 1}`, r.net_a_payer_ttc, echeance, paye ? 'reglee' : 'a_venir', paye ? echeance : null, d.id, ibrahim])).rows[0];
        await c.query('UPDATE decomptes SET message_id = $2, echeance_id = $3 WHERE id = $1', [d.id, mid, e.id]);
        await c.query('UPDATE chantiers SET avancement = round($2 / montant_marche_ht * 100, 2) WHERE id = $1', [ch, r.travaux_cumules_ht]);
      }
    }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  migrate(() => {}).then(async () => {
    const n = (await pool.query('SELECT count(*)::int AS n FROM utilisateurs')).rows[0].n;
    if (n) { console.log('La base contient déjà des utilisateurs : rien à faire.'); return; }
    await seedDemo(); console.log(`Démonstration chargée. Mot de passe de tous les comptes : ${MOT_DE_PASSE_DEMO}`);
  }).then(() => pool.end()).catch((e) => { console.error(e.message); process.exit(1); });
}
