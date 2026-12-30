import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { demarrer, arreter, login } from './helpers.js';
import { lireMontant, analyserTexte } from '../src/lecture-facture.js';

let ids;
test.before(async () => { ids = await demarrer(); });
test.after(arreter);

test('lecture des montants et du texte d\'une facture', () => {
  assert.equal(lireMontant('15 500,00'), 15500); assert.equal(lireMontant('15.500,00'), 15500); assert.equal(lireMontant('15,500.00'), 15500);
  const f = analyserTexte('BETON EXPRESS SARL\nICE: 001 234 567 000 089\nFacture N° BE-77/26\nDate : 3/11/2026\nTotal H.T. 10 000,00\nT.V.A 20% 2 000,00\nNet à payer 12 000,00');
  assert.equal(f.fournisseur, 'BETON EXPRESS SARL'); assert.equal(f.ice, '001234567000089'); assert.equal(f.numero, 'BE-77/26');
  assert.equal(f.date, '2026-11-03'); assert.equal(f.montant_ht, 10000); assert.equal(f.tva, 2000); assert.equal(f.montant_ttc, 12000); assert.equal(f.taux_tva, 20); assert.equal(f.coherent, true);
});

async function envoyerFacture(c, chantier, fichier = 'facture-photo.jpg', type = 'image/jpeg') {
  const fd = new FormData(); fd.append('chantier_id', chantier);
  fd.append('fichiers', new Blob([fs.readFileSync(new URL('./fixtures/' + fichier, import.meta.url))], { type }), fichier);
  return c.form('/api/factures', fd);
}

test('facture en photo : lecture, vérification, validation, échéance et budget', async () => {
  const a = await login('ahmed'), i = await login('ibrahim');
  const r = await envoyerFacture(a, ids.jnane);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const f = (await i.get('/api/factures/' + r.body.id)).body;
  assert.equal(f.statut, 'a_verifier');
  assert.equal(f.ice, '001234567000089'); assert.equal(f.numero, 'F-2412'); assert.equal(f.date_facture, '2026-12-05');
  assert.equal(f.montant_ht, 15500); assert.equal(f.montant_ttc, 18600); assert.equal(f.lignes.length, 2);
  assert.ok(f.postes.length && f.poste_id);
  // le chef ne valide pas
  assert.equal((await a.post(`/api/factures/${f.id}/valider`, {})).status, 403);
  // montants incohérents refusés
  assert.equal((await i.post(`/api/factures/${f.id}/valider`, { montant_ttc: 18000 })).status, 400);
  const avant = (await i.get(`/api/chantiers/${ids.jnane}/budget`)).body.postes.find((p) => p.code === 'materiaux').depense;
  const v = await i.post(`/api/factures/${f.id}/valider`, { fournisseur_nom: 'Matériaux du Nord SARL' });
  assert.equal(v.status, 200, JSON.stringify(v.body));
  const apres = (await i.get(`/api/chantiers/${ids.jnane}/budget`)).body.postes.find((p) => p.code === 'materiaux').depense;
  assert.equal(Math.round((apres - avant) * 100) / 100, 15500);
  const ech = (await i.get(`/api/echeances?chantier=${ids.jnane}`)).body.find((e) => e.id === v.body.echeance);
  assert.equal(ech.montant, 18600); assert.equal(ech.date_echeance, '2027-02-03', '60 jours par défaut');
  // le fournisseur est créé avec son ICE, et la même facture ne passe pas deux fois
  const r2 = await envoyerFacture(a, ids.jnane, 'facture-test.png', 'image/png');
  const f2 = (await i.get('/api/factures/' + r2.body.id)).body;
  assert.ok(f2.fournisseur_id, 'fournisseur reconnu par son ICE');
  assert.ok(f2.doublon, 'doublon signalé');
  assert.equal((await i.post(`/api/factures/${f2.id}/valider`, {})).status, 400);
  assert.equal((await i.post(`/api/factures/${f2.id}/rejeter`, { motif: 'Doublon' })).status, 200);
  // le fil montre la facture, sans montant pour qui ne les voit pas
  const fil = (await a.get(`/api/chantiers/${ids.jnane}/fil?salon=factures`)).body;
  assert.ok(fil.find((m) => m.objet_id === f.id && m.resume.statut === 'validee'));
});

test('facture pour le dépôt : entrée en stock au coût de la ligne, coût moyen', async () => {
  const i = await login('ibrahim');
  const art0 = (await i.get('/api/depot/articles?q=Ciment')).body[0];
  const r = await envoyerFacture(i, ids.nawras);
  const f = (await i.get('/api/factures/' + r.body.id)).body;
  const lignes = f.lignes.map((l) => ({ ...l, designation: l.designation.startsWith('Ciment') ? art0.designation : l.designation, unite: l.designation.startsWith('Ciment') ? 'sac' : 'm³' }));
  const v = await i.post(`/api/factures/${f.id}/valider`, { destination: 'depot', numero: 'F-2412-B', lignes, fournisseur_nom: 'Matériaux du Nord SARL' });
  assert.equal(v.status, 200, JSON.stringify(v.body));
  const art = (await i.get('/api/depot/articles?q=Ciment')).body[0];
  assert.equal(art.stock, art0.stock + 200);
  const attendu = (art0.stock * art0.cmup + 200 * 65) / (art0.stock + 200);
  assert.ok(Math.abs(art.cmup - attendu) < 0.001);
  const sable = lignes.find((l) => l.unite === 'm³');
  assert.ok((await i.get('/api/depot/articles?q=Sable')).body.some((a) => a.designation.toLowerCase() === sable.designation.toLowerCase() && a.unite === 'm³' && a.stock > 0), 'article créé ou complété');
});

test('demande de matériel : le chef demande, le dépôt livre, coût sur le chantier', async () => {
  const a = await login('ahmed'), i = await login('ibrahim');
  const arts = (await a.get('/api/depot/articles')).body;
  assert.equal(arts[0].cmup, undefined, 'le chef ne voit pas les coûts');
  const casque = arts.find((x) => x.designation.startsWith('Casque'));
  const r = await a.post(`/api/chantiers/${ids.jnane}/demandes`, { lignes: [{ article_id: casque.id, quantite: 2 }], note: 'Nouveaux ouvriers' });
  assert.equal(r.status, 201);
  assert.equal((await a.post(`/api/depot/demandes/${r.body.id}/livrer`, {})).status, 403);
  const avant = (await i.get(`/api/chantiers/${ids.jnane}`)).body.depenses_ht;
  const l = await i.post(`/api/depot/demandes/${r.body.id}/livrer`, {});
  assert.equal(l.status, 200); assert.equal(l.body.valeur, 90);
  assert.equal(Math.round(((await i.get(`/api/chantiers/${ids.jnane}`)).body.depenses_ht - avant) * 100) / 100, 90);
  // stock insuffisant
  const r2 = await a.post(`/api/chantiers/${ids.jnane}/demandes`, { lignes: [{ article_id: casque.id, quantite: 500 }] });
  assert.equal((await i.post(`/api/depot/demandes/${r2.body.id}/livrer`, {})).status, 400);
  // un chef ne demande pas pour un chantier qui ne lui est pas ouvert
  assert.equal((await a.post(`/api/chantiers/${ids.nawras}/demandes`, { lignes: [{ article_id: casque.id, quantite: 1 }] })).status, 404);
});

test('budget par poste : réglage par la direction, chef sans accès', async () => {
  const i = await login('ibrahim'), a = await login('ahmed');
  const b = (await i.get(`/api/chantiers/${ids.nawras}/budget`)).body;
  assert.equal(b.postes.length, 8);
  const postes = b.postes.map((p) => ({ id: p.id, montant_ht: p.code === 'divers' ? 50000 : p.montant_ht }));
  postes.push({ libelle: 'Études et laboratoire', montant_ht: 30000 });
  assert.equal((await i.put(`/api/chantiers/${ids.nawras}/budget`, { postes })).status, 200);
  const b2 = (await i.get(`/api/chantiers/${ids.nawras}/budget`)).body;
  assert.equal(b2.postes.length, 9);
  assert.equal(b2.budget_ht, b2.postes.reduce((s, p) => s + p.montant_ht, 0));
  assert.equal((await a.get(`/api/chantiers/${ids.jnane}/budget`)).status, 403);
});
