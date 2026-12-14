import test from 'node:test';
import assert from 'node:assert/strict';
import { demarrer, arreter, login, Client, base } from './helpers.js';

let ids;
test.before(async () => { ids = await demarrer(); });
test.after(arreter);

test('connexion, CSRF, profil', async () => {
  const c = new Client();
  assert.equal((await c.post('/api/auth/login', { email: 'ibrahim@demo.sofap.ma', mot_de_passe: 'faux' })).status, 401);
  assert.equal((await c.get('/api/chantiers')).status, 401);
  const i = await login('ibrahim');
  assert.equal(i.me.role.code, 'directeur');
  assert.equal(i.me.chantiers.length, 2);
  assert.equal(i.me.salons.length, 10);
  const r = await fetch(base + '/api/chantiers', { method: 'POST', headers: { 'Content-Type': 'application/json', cookie: i.cookie }, body: '{}' });
  assert.equal(r.status, 403);
});

test('un chef de chantier ne voit que son chantier', async () => {
  const a = await login('ahmed');
  assert.deepEqual(a.me.chantiers.map((x) => x.nom), ['Jnane Azzahrae']);
  const mur = (await a.get('/api/chantiers')).body;
  assert.deepEqual(mur.map((x) => x.nom), ['Jnane Azzahrae']);
  assert.equal(mur[0].budget_ht, undefined, 'pas de montants budget pour un chef');
  assert.equal((await a.get('/api/chantiers/' + ids.nawras)).status, 404);
  assert.equal((await a.get('/api/chantiers/' + ids.nawras + '/fil')).status, 404);
  // salons non visibles : décomptes, budget
  const fiche = (await a.get('/api/chantiers/' + ids.jnane)).body;
  assert.ok(!fiche.salons.find((s) => s.code === 'decomptes'));
  assert.ok(fiche.salons.find((s) => s.code === 'plans' && !s.ajouter));
});

test('la direction ouvre un second chantier au chef, effet immédiat', async () => {
  const i = await login('ibrahim'), a = await login('ahmed');
  const users = (await i.get('/api/utilisateurs')).body;
  const ahmed = users.find((u) => u.nom === 'Ahmed Chilah');
  assert.equal((await i.put('/api/utilisateurs/' + ahmed.id, { chantiers: [ids.jnane, ids.nawras] })).status, 200);
  assert.equal((await a.get('/api/chantiers')).body.length, 2);
  await i.put('/api/utilisateurs/' + ahmed.id, { chantiers: [ids.jnane] });
  assert.equal((await a.get('/api/chantiers')).body.length, 1);
});

test('fil : message avec photo, droits par salon, non lus, fichier protégé', async () => {
  const a = await login('ahmed'), b = await login('bilal'), n = await login('nourdine');
  const fd = new FormData();
  fd.append('salon', 'travaux'); fd.append('texte', 'Photo du coffrage');
  fd.append('fichiers', new Blob([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])], { type: 'image/jpeg' }), 'coffrage.jpg');
  const r = await a.form('/api/chantiers/' + ids.jnane + '/messages', fd);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.fichiers.length, 1);
  const fid = r.body.fichiers[0].id;
  // pas le droit d'écrire dans Plans
  const fd2 = new FormData(); fd2.append('salon', 'plans'); fd2.append('texte', 'x');
  assert.equal((await a.form('/api/chantiers/' + ids.jnane + '/messages', fd2)).status, 403);
  // type refusé
  const fd3 = new FormData(); fd3.append('salon', 'travaux');
  fd3.append('fichiers', new Blob(['MZ'], { type: 'application/x-msdownload' }), 'virus.exe');
  assert.equal((await a.form('/api/chantiers/' + ids.jnane + '/messages', fd3)).status, 400);
  // Bilal a des non lus dans Travaux, puis les lit
  let fiche = (await b.get('/api/chantiers/' + ids.jnane)).body;
  assert.ok(fiche.non_lus.travaux >= 1);
  await b.post('/api/chantiers/' + ids.jnane + '/lu', { salon: 'travaux' });
  fiche = (await b.get('/api/chantiers/' + ids.jnane)).body;
  assert.equal(fiche.non_lus.travaux, undefined);
  // le fichier : Bilal oui, Nourdine (autre chantier) non
  const f = await b.get('/api/fichiers/' + fid);
  assert.equal(f.status, 200); assert.equal(f.headers.get('content-type'), 'image/jpeg');
  assert.equal((await n.get('/api/fichiers/' + fid)).status, 404);
  // filtre par salon
  const fil = (await b.get('/api/chantiers/' + ids.jnane + '/fil?salon=travaux')).body;
  assert.ok(fil.every((m) => m.salon === 'travaux'));
  // suppression par l'auteur dans les 15 minutes
  assert.equal((await n.del('/api/messages/' + r.body.id)).status, 404);
  assert.equal((await a.del('/api/messages/' + r.body.id)).status, 200);
  assert.equal((await b.get('/api/fichiers/' + fid)).status, 404);
});

test('rôles libres : création, droits par salon, pas plus que soi', async () => {
  const i = await login('ibrahim'), a = await login('ahmed');
  const cat = (await i.get('/api/roles')).body;
  assert.ok(cat.catalogue.travaux.includes('montants'));
  const r = await i.post('/api/roles', { libelle: 'Contrôleur', perms: { travaux: ['voir'], factures: ['valider', 'montants'], chantiers: ['tous'] } });
  assert.equal(r.status, 201);
  const roles = (await i.get('/api/roles')).body.roles;
  const ctrl = roles.find((x) => x.libelle === 'Contrôleur');
  assert.deepEqual(ctrl.perms.factures, ['voir', 'valider', 'montants']);
  // le directeur reste verrouillé
  const dir = roles.find((x) => x.code === 'directeur');
  await i.put('/api/roles/' + dir.id, { libelle: 'Directeur', perms: {} });
  assert.ok((await i.get('/api/roles')).body.roles.find((x) => x.code === 'directeur').perms.decomptes.length > 0);
  // un chef ne gère pas les rôles
  assert.equal((await a.get('/api/roles')).status, 403);
  // création d'un utilisateur avec ce rôle
  const u = await i.post('/api/utilisateurs', { nom: 'Contrôleur Test', email: 'ctrl@demo.sofap.ma', mot_de_passe: 'Controle2026', role_id: ctrl.id });
  assert.equal(u.status, 201);
  const c = new Client(); await c.post('/api/auth/login', { email: 'ctrl@demo.sofap.ma', mot_de_passe: 'Controle2026' });
  const me = (await c.get('/api/auth/me')).body;
  assert.equal(me.chantiers.length, 2);
  assert.deepEqual(me.salons.map((s) => s.code).sort(), ['factures', 'travaux']);
});

test('chantiers : création, code suivant, il reste un directeur', async () => {
  const i = await login('ibrahim');
  const r = await i.post('/api/chantiers', { nom: 'Villa Test', budget_ht: 1000000, regle_pointage: 'heure' });
  assert.equal(r.status, 201);
  const f = (await i.get('/api/chantiers/' + r.body.id)).body;
  assert.equal(f.code, 'CH-03'); assert.equal(f.regle_pointage, 'heure');
  assert.equal((await i.del('/api/chantiers/' + r.body.id)).status, 200);
  const users = (await i.get('/api/utilisateurs')).body;
  const moi = users.find((u) => u.nom === 'Ibrahim Jalili Idrissi');
  assert.equal((await i.put('/api/utilisateurs/' + moi.id, { actif: false })).status, 403);
});
