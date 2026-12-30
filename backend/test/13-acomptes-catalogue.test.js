import test from 'node:test';
import assert from 'node:assert/strict';
import { demarrer, arreter, login, Client } from './helpers.js';

let ids;
test.before(async () => { ids = await demarrer(); });
test.after(arreter);

test('acompte demandé par l\'équipe, accordé, versé puis retenu ; matériel hors catalogue', async () => {
  const i = await login('ibrahim');
  const cap = (await i.get('/api/equipes')).body.find((e) => e.nom === 'Cap Construction');
  assert.equal((await i.put(`/api/chantiers/${ids.jnane}/equipes`, { equipes: [cap.id] })).status, 200);
  const role = (await i.get('/api/roles')).body.roles.find((r) => r.code === 'chef_equipe');
  assert.equal((await i.post('/api/utilisateurs', { nom: 'Saïd Cap', email: 'said@cap.ma', mot_de_passe: 'CapConstruction2026!', role_id: role.id, equipe_id: cap.id, chantiers: [ids.jnane] })).status, 201);
  const chef = new Client();
  assert.equal((await chef.post('/api/auth/login', { email: 'said@cap.ma', mot_de_passe: 'CapConstruction2026!' })).status, 200);

  // catalogue prédéfini
  const arts = (await chef.get('/api/depot/articles')).body;
  assert.ok(arts.some((a) => a.designation.startsWith('Fer à béton HA 12')), 'catalogue prédéfini');
  // demande de l'équipe avec un matériel hors liste : ajouté au catalogue, imputé à l'équipe
  const ciment = arts.find((a) => a.designation.startsWith('Ciment CPJ 45'));
  const dm = await chef.post(`/api/chantiers/${ids.jnane}/demandes`, { lignes: [{ article_id: ciment.id, quantite: 5 }, { designation: 'Grillage avertisseur rouge', unite: 'rouleau', categorie: 'Réseaux', quantite: 2 }] });
  assert.equal(dm.status, 201, JSON.stringify(dm.body));
  const d = (await i.get('/api/depot/demandes')).body.find((x) => x.id === dm.body.id);
  assert.equal(d.equipe_nom, 'Cap Construction');
  assert.ok(d.lignes.some((l) => l.designation === 'Grillage avertisseur rouge'));
  assert.ok((await i.get('/api/depot/articles')).body.some((a) => a.designation === 'Grillage avertisseur rouge' && a.categorie === 'Réseaux'));

  // acompte demandé par le chef d'équipe
  assert.equal((await chef.post(`/api/equipes/${cap.id}/acomptes`, { chantier_id: ids.jnane, montant: 0 })).status, 400);
  const a = await chef.post(`/api/equipes/${cap.id}/acomptes`, { chantier_id: ids.jnane, montant: 5000, motif: 'Paie des ouvriers' });
  assert.equal(a.status, 201, JSON.stringify(a.body));
  assert.equal((await chef.post(`/api/acomptes/${a.body.id}/accorder`, {})).status, 403, 'l\'équipe ne s\'accorde pas son acompte');
  let fc = (await chef.get(`/api/equipes/${cap.id}`)).body;
  assert.equal(fc.acomptes.length, 1); assert.equal(fc.acomptes[0].etat, 'demande'); assert.equal(fc.peut_decider_acompte, false);
  assert.ok((await i.get('/api/acomptes')).body.some((x) => x.id === a.body.id));
  // accordé (montant ajusté) → échéance de versement
  const acc = await i.post(`/api/acomptes/${a.body.id}/accorder`, { montant: 4000, mode: 'especes' });
  assert.equal(acc.status, 200, JSON.stringify(acc.body));
  let fiche = (await i.get(`/api/equipes/${cap.id}`)).body;
  assert.equal(fiche.acomptes[0].etat, 'a_verser');
  assert.ok(!fiche.achats.some((x) => x.type === 'acompte'), 'pas retenu avant d\'être versé');
  assert.ok(!fiche.paiements.echeances.some((x) => x.id === acc.body.echeance_id), 'le versement n\'est pas proposé pour une retenue');
  // versé
  assert.equal((await i.post(`/api/echeances/${acc.body.echeance_id}/regler`, { mode: 'espèces' })).status, 200);
  fiche = (await i.get(`/api/equipes/${cap.id}`)).body;
  assert.equal(fiche.acomptes[0].etat, 'verse');
  const ac = fiche.achats.find((x) => x.type === 'acompte');
  assert.ok(ac && ac.montant === 4000 && !ac.retenue_id);
  // retenu sur la situation suivante
  const ech = await i.post(`/api/chantiers/${ids.jnane}/echeances`, { sens: 'payer', type: 'fournisseur', libelle: 'Situation n° 2 Cap', montant: 30000, date_echeance: '2027-02-15', fournisseur_id: fiche.fournisseur_id });
  assert.equal(ech.status, 201);
  assert.equal((await i.post(`/api/equipes/${cap.id}/retenues`, { echeance_id: acc.body.echeance_id })).status, 400);
  const r = await i.post(`/api/equipes/${cap.id}/retenues`, { echeance_id: ech.body.id });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  fiche = (await i.get(`/api/equipes/${cap.id}`)).body;
  assert.ok(fiche.acomptes[0].retenue_id);
  const e2 = (await i.get('/api/echeances?statut=a_venir')).body.find((x) => x.id === ech.body.id);
  assert.equal(Number(e2.montant), 30000 - r.body.montant);
  assert.ok(r.body.montant >= 4000);
  // annulation de la retenue : l'acompte redevient à retenir
  assert.equal((await i.del(`/api/retenues/${r.body.id}`)).status, 200);
  assert.ok(!(await i.get(`/api/equipes/${cap.id}`)).body.acomptes[0].retenue_id);

  // demande annulée par l'équipe ; demande refusée ; versement supprimé → acompte annulé
  const b = (await chef.post(`/api/equipes/${cap.id}/acomptes`, { chantier_id: ids.jnane, montant: 1000 })).body.id;
  assert.equal((await chef.post(`/api/acomptes/${b}/refuser`, {})).status, 200);
  const c = (await chef.post(`/api/equipes/${cap.id}/acomptes`, { chantier_id: ids.jnane, montant: 2000 })).body.id;
  assert.equal((await i.post(`/api/acomptes/${c}/refuser`, { motif: 'Trop tôt' })).status, 200);
  const e = (await chef.post(`/api/equipes/${cap.id}/acomptes`, { chantier_id: ids.jnane, montant: 3000 })).body.id;
  const ech3 = (await i.post(`/api/acomptes/${e}/accorder`, {})).body.echeance_id;
  assert.equal((await i.del(`/api/echeances/${ech3}`)).status, 200);
  const etats = Object.fromEntries((await chef.get(`/api/equipes/${cap.id}`)).body.acomptes.map((x) => [x.montant, x.etat]));
  assert.deepEqual([etats[1000], etats[2000], etats[3000]], ['annule', 'refuse', 'annule']);
});
