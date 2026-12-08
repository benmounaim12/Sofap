import test from 'node:test';
import assert from 'node:assert/strict';
import { demarrer, arreter, login } from './helpers.js';
import { calculerDecompte } from '../src/routes/decomptes.js';

let ids;
test.before(async () => { ids = await demarrer(); });
test.after(arreter);

test('calcul d\'un décompte (exemple de la maquette)', () => {
  const lignes = [[1200, 45], [320, 1450], [200, 1650], [1000, 240], [500, 120]].map(([q, p]) => ({ quantite_cumulee: q, prix_unitaire_ht: p }));
  const r = calculerDecompte({ lignes, retenuePct: 7, tauxTva: 20, dejaHt: 688800 });
  assert.deepEqual(r, { travaux_cumules_ht: 1148000, retenue: 80360, net_cumule_ht: 1067640, deja_decompte_ht: 688800, ce_decompte_ht: 378840, tva: 75768, net_a_payer_ttc: 454608 });
});

test('décompte n° 3 de Nawras Hills : saisie, contrôle des cumuls, envoi, encaissement', async () => {
  const i = await login('ibrahim'), n = await login('nourdine');
  const liste = (await i.get(`/api/chantiers/${ids.nawras}/decomptes`)).body;
  assert.deepEqual(liste.map((d) => d.statut), ['brouillon', 'envoye', 'paye']);
  const brouillon = (await i.get(`/api/decomptes/${liste[0].id}`)).body;
  assert.equal(brouillon.deja_decompte_ht, 830490);
  assert.equal(brouillon.net_a_payer_ttc, 284580);
  // un seul brouillon à la fois
  assert.equal((await i.post(`/api/chantiers/${ids.nawras}/decomptes`, {})).status, 400);
  // cumul inférieur au précédent refusé
  const l = brouillon.lignes.find((x) => x.quantite_precedente > 0);
  assert.equal((await i.put(`/api/decomptes/${brouillon.id}`, { lignes: [{ prix_id: l.prix_id, quantite_cumulee: l.quantite_precedente - 1 }] })).status, 400);
  // enduits : 1000 m² × 55 = 55 000 HT de plus
  const enduits = brouillon.lignes.find((x) => x.designation.startsWith('Enduits'));
  const r = (await i.put(`/api/decomptes/${brouillon.id}`, { lignes: [{ prix_id: enduits.prix_id, quantite_cumulee: 1000 }] })).body;
  assert.equal(r.travaux_cumules_ht, 1203000);
  assert.equal(r.ce_decompte_ht, Math.round((1203000 * 0.93 - 830490) * 100) / 100);
  // le chef de chantier n'a pas accès aux décomptes
  assert.equal((await n.get(`/api/chantiers/${ids.nawras}/decomptes`)).status, 403);
  // PDF
  const pdf = await i.get(`/api/decomptes/${brouillon.id}/pdf`);
  assert.equal(pdf.status, 200); assert.equal(pdf.body.subarray(0, 4).toString(), '%PDF');
  // envoi : échéance à encaisser, avancement recalculé, brouillon figé
  const e = await i.post(`/api/decomptes/${brouillon.id}/envoyer`, {});
  assert.equal(e.status, 200, JSON.stringify(e.body));
  const ch = (await i.get(`/api/chantiers/${ids.nawras}`)).body;
  assert.equal(Math.round(ch.avancement * 100) / 100, Math.round(1203000 / ch.montant_marche_ht * 10000) / 100);
  assert.equal((await i.put(`/api/decomptes/${brouillon.id}`, { date_situation: '2026-12-31' })).status, 400);
  const ech = (await i.get(`/api/echeances?chantier=${ids.nawras}&statut=a_venir`)).body.find((x) => x.objet_id === brouillon.id);
  assert.equal(ech.sens, 'encaisser'); assert.equal(ech.montant, e.body.net_a_payer_ttc);
  assert.equal((await i.post(`/api/echeances/${ech.id}/regler`, {})).status, 200);
  assert.equal((await i.get(`/api/decomptes/${brouillon.id}`)).body.statut, 'paye');
  // le n° 4 repart des cumuls du n° 3
  const d4 = await i.post(`/api/chantiers/${ids.nawras}/decomptes`, {});
  const v4 = (await i.get(`/api/decomptes/${d4.body.id}`)).body;
  assert.equal(v4.numero, 4); assert.equal(v4.lignes.find((x) => x.prix_id === enduits.prix_id).quantite_precedente, 1000); assert.equal(v4.ce_decompte_ht, 0);
  assert.equal((await i.post(`/api/decomptes/${d4.body.id}/envoyer`, {})).status, 400, 'rien de nouveau à envoyer');
});

test('bordereau : prix d\'une ligne décomptée verrouillé, total du marché mis à jour', async () => {
  const i = await login('ibrahim');
  const b = (await i.get(`/api/chantiers/${ids.jnane}/bordereau`)).body;
  const prix = b.prix.map((p) => ({ ...p }));
  prix[0].prix_unitaire_ht = 50;
  assert.equal((await i.put(`/api/chantiers/${ids.jnane}/bordereau`, { prix })).status, 400);
  prix[0].prix_unitaire_ht = b.prix[0].prix_unitaire_ht;
  prix.push({ chapitre: 'Second œuvre', numero: '4.2', designation: 'Peinture', unite: 'm²', quantite_marche: 9000, prix_unitaire_ht: 35 });
  assert.equal((await i.put(`/api/chantiers/${ids.jnane}/bordereau`, { prix })).status, 200);
  const b2 = (await i.get(`/api/chantiers/${ids.jnane}/bordereau`)).body;
  assert.equal(b2.total_ht, b.total_ht + 315000);
  assert.equal((await i.get(`/api/chantiers/${ids.jnane}`)).body.montant_marche_ht, b2.total_ht);
});
