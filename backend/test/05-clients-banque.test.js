import test from 'node:test';
import assert from 'node:assert/strict';
import { demarrer, arreter, login } from './helpers.js';

let ids;
test.before(async () => { ids = await demarrer(); });
test.after(arreter);

test('clients → projets → chantiers : compte client, synthèse par projet, droits', async () => {
  const i = await login('ibrahim'), a = await login('ahmed');
  assert.equal((await a.get('/api/clients')).status, 403);
  const cls = (await i.get('/api/clients')).body;
  assert.equal(cls.length, 1); assert.equal(cls[0].nb_projets, 2);
  const c = (await i.get('/api/clients/' + cls[0].id)).body;
  assert.equal(c.projets.length, 2);
  const nawras = c.projets.find((p) => p.nom.includes('Nawras'));
  assert.equal(nawras.chantiers[0].id, ids.nawras);
  assert.ok(nawras.synthese.marche_ht > 0);
  // décomptes envoyés et payés du client
  assert.ok(c.compte.facture > 0);
  assert.equal(c.compte.reste, Math.round((c.compte.facture - c.compte.encaisse) * 100) / 100);
  assert.ok(c.releve.length >= 2);
  // nouveau client + projet + chantier rattaché : le maître d'ouvrage suit le client
  const nc = await i.post('/api/clients', { nom: 'Al Omrane Nord', type: 'public', ice: '001122334455667' });
  assert.equal(nc.status, 201);
  assert.ok([400, 409].includes((await i.post('/api/clients', { nom: 'Doublon', ice: '001122334455667' })).status));
  const pr = await i.post('/api/projets', { client_id: nc.body.id, nom: 'Voirie lot 3' });
  assert.equal(pr.status, 201);
  const ch = await i.post('/api/chantiers', { nom: 'Voirie lot 3 — tranche 1', projet_id: pr.body.id });
  assert.equal(ch.status, 201);
  assert.equal((await i.get('/api/chantiers/' + ch.body.id)).body.maitre_ouvrage, 'Al Omrane Nord');
  await i.put('/api/clients/' + nc.body.id, { nom: 'Al Omrane Tanger', type: 'public', ice: '001122334455667' });
  const chv = (await i.get('/api/chantiers/' + ch.body.id)).body;
  assert.equal(chv.maitre_ouvrage, 'Al Omrane Tanger'); assert.equal(chv.client_nom, 'Al Omrane Tanger');
});

test('banque : règlement d\'échéance sur un compte, frais, virement vers la caisse, rapprochement, compte fournisseur', async () => {
  const i = await login('ibrahim'), a = await login('ahmed');
  assert.equal((await a.get('/api/banque/comptes')).status, 403);
  const comptes = (await i.get('/api/banque/comptes')).body;
  const bq = comptes.find((c) => c.type === 'banque'), caisse = comptes.find((c) => c.type === 'caisse');
  assert.equal(bq.solde, 850000);
  // une facture fournisseur à payer : réglée par chèque sur le compte
  const ech = (await i.get('/api/echeances?statut=a_venir')).body.find((e) => e.sens === 'payer' && e.objet_type === 'facture');
  assert.ok(ech, 'échéance fournisseur de démonstration');
  assert.equal((await i.post(`/api/echeances/${ech.id}/regler`, { compte_id: bq.id, mode: 'chèque', reference: '0045871' })).status, 200);
  let ops = (await i.get(`/api/banque/operations?compte=${bq.id}`)).body;
  const op = ops.operations.find((o) => o.echeance_id === ech.id);
  assert.equal(op.sens, 'debit'); assert.equal(op.nature, 'reglement_fournisseur'); assert.equal(op.reference, '0045871');
  assert.equal(ops.cloture, Math.round((850000 - ech.montant) * 100) / 100);
  assert.equal((await i.del('/api/banque/operations/' + op.id)).status, 400);       // vient d'une échéance
  // frais de tenue de compte et virement vers la caisse
  assert.equal((await i.post('/api/banque/operations', { compte_id: bq.id, nature: 'frais_bancaires', libelle: 'Frais de tenue de compte novembre', montant: 75, date_operation: '2026-11-30' })).status, 201);
  const v = await i.post('/api/banque/operations', { compte_id: bq.id, nature: 'virement_interne', compte_destination_id: caisse.id, montant: 5000, date_operation: '2026-12-01' });
  assert.equal(v.status, 201); assert.equal(v.body.ids.length, 2);
  const apres = (await i.get('/api/banque/comptes')).body;
  assert.equal(apres.find((c) => c.id === bq.id).solde, Math.round((850000 - ech.montant - 75 - 5000) * 100) / 100);
  assert.equal(apres.find((c) => c.id === caisse.id).solde, 25000);
  // rapprochement : solde rapproché et opération figée
  ops = (await i.get(`/api/banque/operations?compte=${bq.id}&rapproche=0`)).body.operations;
  const frais = ops.find((o) => o.nature === 'frais_bancaires');
  assert.equal((await i.post('/api/banque/rapprocher', { ids: [frais.id, op.id], releve: 'Relevé 11/2026' })).status, 200);
  const r = (await i.get('/api/banque/comptes')).body.find((c) => c.id === bq.id);
  assert.equal(r.solde_rapproche, Math.round((850000 - ech.montant - 75) * 100) / 100);
  assert.equal((await i.put('/api/banque/operations/' + frais.id, { nature: 'frais_bancaires', montant: 80, date_operation: '2026-11-30' })).status, 400);
  // le virement s'annule sur les deux comptes
  const vir = (await i.get(`/api/banque/operations?compte=${bq.id}`)).body.operations.find((o) => o.nature === 'virement_interne');
  assert.equal((await i.del('/api/banque/operations/' + vir.id)).status, 200);
  assert.equal((await i.get('/api/banque/comptes')).body.find((c) => c.id === caisse.id).solde, 20000);
  // compte fournisseur : facture réglée
  const f = (await i.get('/api/fournisseurs-comptes')).body.find((x) => x.compte && x.compte.paye > 0);
  assert.ok(f);
  const fiche = (await i.get('/api/fournisseurs/' + f.id)).body;
  assert.ok(fiche.releve.some((l) => l.type === 'reglement'));
  assert.equal(fiche.compte.reste, Math.round((fiche.compte.facture - fiche.compte.paye) * 100) / 100);
});
