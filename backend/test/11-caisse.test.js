import test from 'node:test';
import assert from 'node:assert/strict';
import { demarrer, arreter, login } from './helpers.js';

let ids;
test.before(async () => { ids = await demarrer(); });
test.after(arreter);
const auj = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);

test('registre de caisse : recettes et dépenses, affectation chantier ou frais généraux, budget, visa, droits', async () => {
  const i = await login('ibrahim'), a = await login('ahmed');
  const debut = auj().slice(0, 8) + '01';
  assert.equal((await i.put('/api/caisse/ouverture', { solde: 5000, date: debut })).status, 200);
  const cats = (await i.get('/api/caisse/categories')).body;
  const carburant = cats.find((x) => x.libelle === 'Carburant');
  const postes = (await i.get(`/api/chantiers/${ids.jnane}/postes`)).body;
  const location = postes.find((p) => p.code === 'location');
  const avant = (await i.get(`/api/chantiers/${ids.jnane}/budget`)).body.postes.find((p) => p.code === 'location').depense;
  const r1 = await i.post('/api/caisse', { date_ecriture: auj(), sens: 'depense', montant: 800, libelle: 'Location bétonnière', chantier_id: ids.jnane, poste_id: location.id });
  assert.equal(r1.status, 201, JSON.stringify(r1.body));
  const r2 = await i.post('/api/caisse', { date_ecriture: auj(), sens: 'depense', montant: 200, libelle: 'Gasoil voiture direction', categorie_id: carburant.id });
  assert.equal(r2.status, 201);
  assert.equal((await i.post('/api/caisse', { date_ecriture: auj(), sens: 'recette', montant: 3000, libelle: 'Alimentation caisse' })).status, 201);
  const apres = (await i.get(`/api/chantiers/${ids.jnane}/budget`)).body.postes.find((p) => p.code === 'location').depense;
  assert.equal(Math.round(apres - avant), 800, 'dépense de caisse comptée au budget du chantier');
  const reg = (await i.get('/api/caisse')).body;
  assert.equal(reg.solde_actuel, 7000);
  const fg = (await i.get('/api/caisse?chantier=fg')).body.ecritures;
  assert.ok(fg.every((e) => !e.chantier_id) && fg.length === 2);
  assert.equal((await i.post('/api/caisse', { date_ecriture: auj(), sens: 'depense', montant: 10, libelle: 'X', chantier_id: ids.jnane, poste_id: (await i.get(`/api/chantiers/${ids.nawras}/postes`)).body[0].id })).status, 400);
  assert.equal((await a.get('/api/caisse')).status, 403, 'chef de chantier sans droit par défaut');
  assert.equal((await i.post('/api/caisse/valider', { ids: [r1.body.id] })).status, 200);
  assert.equal((await i.del('/api/caisse/' + r1.body.id)).status, 400);
});
