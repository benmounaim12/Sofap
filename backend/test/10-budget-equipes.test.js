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

test('achats pour un sous-traitant : imputés à l\'équipe puis retenus sur son échéance', async () => {
  const i = await login('ibrahim');
  const cap0 = (await i.get('/api/equipes')).body.find((e) => e.nom === 'Cap Construction');
  assert.equal((await i.put(`/api/chantiers/${ids.jnane}/equipes`, { equipes: [cap0.id] })).status, 200);
  const equipes = (await i.get(`/api/chantiers/${ids.jnane}/equipes`)).body;
  const cap = equipes.find((e) => e.nom === 'Cap Construction');
  assert.ok(cap, 'Cap Construction sur Jnane');
  // gasoil et sortie de dépôt pour l'équipe
  const fd = new FormData(); fd.append('engin', 'Bétonnière Cap'); fd.append('litres', '50'); fd.append('montant', '660'); fd.append('equipe_id', cap.id);
  assert.equal((await i.form(`/api/chantiers/${ids.jnane}/gasoil`, fd)).status, 201);
  const art = (await i.get('/api/depot/articles')).body.find((x) => x.designation.startsWith('Casque'));
  const d = (await i.post(`/api/chantiers/${ids.jnane}/demandes`, { lignes: [{ article_id: art.id, quantite: 2 }], equipe_id: cap.id })).body.id;
  assert.equal((await i.post(`/api/depot/demandes/${d}/livrer`, {})).status, 200);
  let fiche = (await i.get(`/api/equipes/${cap.id}`)).body;
  assert.equal(fiche.achats.filter((a) => !a.retenue_id).length, 2);
  const aRetenir = fiche.a_retenir;
  assert.ok(aRetenir >= 660);
  // échéance du sous-traitant
  const ech = await i.post(`/api/chantiers/${ids.jnane}/echeances`, { sens: 'payer', type: 'fournisseur', libelle: 'Situation n° 1 Cap', montant: 50000, date_echeance: '2027-01-15', fournisseur_id: fiche.fournisseur_id });
  assert.equal(ech.status, 201, JSON.stringify(ech.body));
  const r = await i.post(`/api/equipes/${cap.id}/retenues`, { echeance_id: ech.body.id });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const e2 = (await i.get('/api/echeances?statut=a_venir')).body.find((x) => x.id === ech.body.id);
  assert.equal(Number(e2.montant), Math.round((50000 - aRetenir) * 100) / 100);
  fiche = (await i.get(`/api/equipes/${cap.id}`)).body;
  assert.equal(fiche.a_retenir, 0); assert.equal(fiche.retenues.length, 1);
  assert.equal((await i.post(`/api/equipes/${cap.id}/retenues`, { echeance_id: ech.body.id })).status, 400, 'plus rien à retenir');
  // annulation : l'échéance retrouve son montant
  assert.equal((await i.del(`/api/retenues/${r.body.id}`)).status, 200);
  const e3 = (await i.get('/api/echeances?statut=a_venir')).body.find((x) => x.id === ech.body.id);
  assert.equal(Number(e3.montant), 50000);
});
