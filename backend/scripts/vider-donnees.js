// Vide les données de SOFAP pour démarrer avec les données réelles du client.
//
// CONSERVÉ : comptes utilisateurs (sauf les comptes de démonstration @demo.sofap.ma), rôles et droits,
//            informations de la société, équipes (SOFAP et sous-traitants) et leur fiche fournisseur,
//            types de paie, rôles des ouvriers, postes de budget par défaut, catégories du registre de caisse.
// SUPPRIMÉ : chantiers, clients, projets, fournisseurs (hors équipes), factures, échéances, banque, dépôt,
//            ouvriers, pointages, paies, avances, gasoil, PV et tâches, messages, journal, fichiers envoyés.
//
// Usage (dans le conteneur) : node scripts/vider-donnees.js              → aperçu, ne supprime rien
//                             node scripts/vider-donnees.js --confirmer  → supprime définitivement
import fs from 'node:fs';
import path from 'node:path';
import { pool } from '../src/db.js';
import { UPLOAD_DIR } from '../src/uploads.js';
import { migrate } from './migrate.js';

const GARDER = new Set(['schema_migrations', 'roles', 'permissions', 'role_permissions', 'utilisateurs', 'parametres_societe',
  'equipes', 'fournisseurs', 'types_paie', 'metiers', 'postes_modele', 'caisse_categories', 'caisse_ouverture']);

async function main() {
  const confirmer = process.argv.includes('--confirmer');
  await migrate(() => {});
  const tables = (await pool.query(`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1`)).rows.map((r) => r.t);
  const aVider = tables.filter((t) => !GARDER.has(t));
  const compte = async (sql) => Number((await pool.query(sql)).rows[0].n);
  console.log('Données actuelles :');
  for (const [lib, t] of [['Chantiers', 'chantiers'], ['Clients', 'clients'], ['Factures', 'factures'], ['Échéances', 'echeances'], ['Ouvriers', 'ouvriers'],
    ['Pointages', 'pointages'], ['Articles du dépôt', 'articles'], ['Comptes bancaires', 'comptes_bancaires'], ['Messages', 'messages']])
    console.log(`  ${lib.padEnd(20)} ${await compte(`SELECT count(*) AS n FROM ${t}`)}`);
  const fournisseursHorsEquipes = await compte('SELECT count(*) AS n FROM fournisseurs f WHERE NOT EXISTS (SELECT 1 FROM equipes e WHERE e.fournisseur_id = f.id)');
  const demo = (await pool.query(`SELECT email FROM utilisateurs WHERE email LIKE '%@demo.sofap.ma'`)).rows.map((r) => r.email);
  const gardes = (await pool.query(`SELECT nom, email FROM utilisateurs WHERE email NOT LIKE '%@demo.sofap.ma' ORDER BY nom`)).rows;
  console.log(`  ${'Fournisseurs'.padEnd(20)} ${fournisseursHorsEquipes} (hors fiches des équipes, conservées)`);
  console.log(`\nComptes de démonstration supprimés : ${demo.length ? demo.join(', ') : 'aucun'}`);
  console.log(`Comptes conservés : ${gardes.map((u) => `${u.nom} <${u.email}>`).join(', ') || 'AUCUN'}`);
  if (!gardes.length) { console.error('\nArrêt : aucun compte réel ne resterait. Créez d\'abord le compte du directeur (ADMIN_EMAIL dans .env).'); process.exit(1); }

  if (!confirmer) { console.log('\nAperçu seulement : rien n\'a été supprimé. Relancez avec --confirmer pour vider.'); return; }

  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query(`TRUNCATE ${aVider.map((t) => `"${t}"`).join(', ')} RESTART IDENTITY`);
    await c.query('DELETE FROM fournisseurs f WHERE NOT EXISTS (SELECT 1 FROM equipes e WHERE e.fournisseur_id = f.id)');
    await c.query(`DELETE FROM utilisateurs WHERE email LIKE '%@demo.sofap.ma'`);
    // Registre de caisse : catégories gardées, solde d'ouverture remis à zéro à la date du jour
    if (tables.includes('caisse_ouverture')) await c.query('UPDATE caisse_ouverture SET solde = 0, date_ouverture = current_date');
    await c.query('COMMIT');
  } catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }

  // Fichiers envoyés (photos, factures, plans…) : plus aucune donnée n'y renvoie
  let n = 0;
  if (fs.existsSync(UPLOAD_DIR)) for (const f of fs.readdirSync(UPLOAD_DIR)) { fs.rmSync(path.join(UPLOAD_DIR, f), { recursive: true, force: true }); n++; }
  console.log(`\nBase vidée : ${aVider.length} tables, ${n} fichier(s) envoyé(s) supprimé(s). L'application est prête pour les données réelles.`);
}

main().then(() => pool.end()).catch((e) => { console.error('Erreur :', e.message); process.exit(1); });
