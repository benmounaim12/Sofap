import test from 'node:test';
import assert from 'node:assert/strict';
import { demarrer, arreter, login } from './helpers.js';

let ids;
test.before(async () => { ids = await demarrer(); });
test.after(arreter);
const auj = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);

test('budget paramétrable : postes par défaut, budget à la création, poste à chaque saisie, stock initial', async () => {
  const i = await login('ibrahim');
  assert.equal((await i.post('/api/postes-modele', { libelle: 'Étanchéité' })).status, 201);
  assert.equal((await i.put('/api/postes-modele/gasoil', { actif: false })).status, 400);
  const modele = (await i.get('/api/postes-modele')).body;
  const etanch = modele.find((p) => p.libelle === 'Étanchéité');
  const c = await i.post('/api/chantiers', { nom: 'Chantier budget test', type_marche: 'prive', regle_pointage: 'journee', periodicite_paie: 'quinzaine',
    postes: [{ code: 'materiaux', montant_ht: 500000 }, { code: etanch.code, montant_ht: 80000 }, { libelle: 'Clôture', montant_ht: 20000 }] });
  assert.equal(c.status, 201, JSON.stringify(c.body));
  const b = (await i.get(`/api/chantiers/${c.body.id}/budget`)).body;
  assert.equal(Number(b.budget_ht), 600000);
  assert.ok(b.postes.some((p) => p.libelle === 'Étanchéité' && p.montant_ht === 80000));
  assert.ok(b.postes.some((p) => p.libelle === 'Clôture'));
  // poste choisi sur un bon de gasoil
  const postes = (await i.get(`/api/chantiers/${ids.jnane}/postes`)).body;
  const location = postes.find((p) => p.code === 'location');
  const fd = new FormData(); fd.append('engin', 'Pelle louée'); fd.append('litres', '100'); fd.append('montant', '1100'); fd.append('poste_id', location.id);
  assert.equal((await i.form(`/api/chantiers/${ids.jnane}/gasoil`, fd)).status, 201);
  const fdx = new FormData(); fdx.append('engin', 'X'); fdx.append('litres', '10'); fdx.append('poste_id', (await i.get(`/api/chantiers/${ids.nawras}/postes`)).body[0].id);
  assert.equal((await i.form(`/api/chantiers/${ids.jnane}/gasoil`, fdx)).status, 400, 'poste d\'un autre chantier');
  const apres = (await i.get(`/api/chantiers/${ids.jnane}/budget`)).body.postes.find((p) => p.code === 'location');
  assert.ok(apres.depense >= 1000);
  // stock initial
  const a = (await i.post('/api/depot/articles', { designation: 'Fil à ligature', unite: 'kg', stock_initial: 40, cout_unitaire: 18 })).body.id;
  const art = (await i.get('/api/depot/articles')).body.find((x) => x.id === a);
  assert.equal(Number(art.stock), 40); assert.equal(Number(art.cmup), 18);
  // demande sur le poste « Second œuvre » : la sortie y est imputée
  const so = postes.find((p) => p.code === 'second_oeuvre');
  const dmd = (await i.post(`/api/chantiers/${ids.jnane}/demandes`, { lignes: [{ article_id: a, quantite: 10 }], poste_id: so.id })).body.id;
  assert.equal((await i.post(`/api/depot/demandes/${dmd}/livrer`, {})).status, 200);
  const so2 = (await i.get(`/api/chantiers/${ids.jnane}/budget`)).body.postes.find((p) => p.code === 'second_oeuvre');
  assert.ok(so2.depense >= 180);
});
