import test from 'node:test';
import assert from 'node:assert/strict';
import { demarrer, arreter, login } from './helpers.js';

let ids;
test.before(async () => { ids = await demarrer(); });
test.after(arreter);
const auj = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);

test('RH : personnel, présence, ouvriers déclarés, paie marocaine, charges à la validation, règlements en caisse', async () => {
  const i = await login('ibrahim');
  const mois = auj().slice(0, 7), debut = mois + '-01';
  // Personnel : comptable au siège (frais généraux) et conducteur de travaux affecté à Nawras
  const c1 = await i.post('/api/rh/personnel', { nom: 'Alaoui', prenom: 'Karim', fonction: 'Comptable', date_embauche: '2025-06-01', salaire_base: 12000, nb_charges: 3 });
  assert.equal(c1.status, 201, JSON.stringify(c1.body));
  const c2 = await i.post('/api/rh/personnel', { nom: 'Tazi', prenom: 'Omar', fonction: 'Conducteur de travaux', date_embauche: '2015-01-01', salaire_base: 9000, chantier_id: ids.nawras });
  assert.equal(c2.status, 201);
  // Présence : 2 jours d'absence pour le conducteur
  const j1 = debut, j2 = mois + '-02';
  assert.equal((await i.put('/api/rh/presences', { personnel_id: c2.body.id, jour: j1, etat: 'absent' })).status, 200);
  assert.equal((await i.put('/api/rh/presences', { personnel_id: c2.body.id, jour: j2, etat: 'absent' })).status, 200);
  assert.equal((await i.get(`/api/rh/presences?mois=${mois}`)).body.presences.length, 2);

  // Ouvrier SOFAP déclaré, pointé aujourd'hui à 300 Dhs/jour
  const sofap = (await i.get('/api/equipes')).body.find((e) => e.interne);
  const o = (await i.post(`/api/chantiers/${ids.nawras}/ouvriers`, { nom: 'Bennis', equipe_id: sofap.id, tarif_jour: 300 })).body;
  assert.equal((await i.put('/api/rh/ouvriers/' + o.id, { declare_cnss: true })).status, 400, 'date d\'embauche obligatoire');
  assert.equal((await i.put('/api/rh/ouvriers/' + o.id, { declare_cnss: true, date_embauche: '2026-01-01', num_cnss: '998877' })).status, 200);
  assert.equal((await i.put(`/api/chantiers/${ids.nawras}/pointage/${auj()}`, { equipe_id: sofap.id, lignes: [{ ouvrier_id: o.id, etat: 'present' }] })).status, 200);

  const budgetAvant = (await i.get(`/api/chantiers/${ids.nawras}/budget`)).body.postes.find((p) => p.code === 'main_oeuvre')?.depense || 0;
  const p = await i.post('/api/rh/paies', { periode: mois });
  assert.equal(p.status, 201, JSON.stringify(p.body));
  let d = (await i.get('/api/rh/paies/' + p.body.paie_id)).body;
  const bk = d.bulletins.find((b) => b.employe.nom === 'Alaoui'), bt = d.bulletins.find((b) => b.employe.nom === 'Tazi'), bo = d.bulletins.find((b) => b.ouvrier_id === o.id);
  assert.equal(bk.calcul.sni, 8595); assert.equal(bk.calcul.ir, 938.97); assert.equal(Number(bk.net), 10521.03);
  assert.equal(bt.calcul.jours, 24, '26 jours – 2 absences'); assert.equal(bt.calcul.taux_anciennete, 10, '11 ans de service → 10 %');
  assert.ok(bo, 'ouvrier déclaré pointé dans le mois'); assert.equal(bo.calcul.salaire_base, 300);
  assert.equal(Number(bo.a_verser), 0); assert.ok(Number(bo.a_retenir) > 0, 'retenues CNSS/AMO de l\'ouvrier');

  assert.equal((await i.post(`/api/rh/paies/${p.body.paie_id}/valider`)).status, 200);
  d = (await i.get('/api/rh/paies/' + p.body.paie_id)).body;
  const budgetApres = (await i.get(`/api/chantiers/${ids.nawras}/budget`)).body.postes.find((p) => p.code === 'main_oeuvre')?.depense || 0;
  const attendu = Number(bt.charge) + Number(bo.charge);
  assert.ok(Math.abs((budgetApres - budgetAvant) - attendu) < 0.02, `charge imputée au chantier : ${budgetApres - budgetAvant} vs ${attendu}`);
  assert.ok(Math.abs(d.charge_frais_generaux - Number(bk.cout_total)) < 0.02, 'comptable : frais généraux');
  // Retenues de l'ouvrier : avance déduite à sa prochaine paie de chantier
  const fiche = (await i.get('/api/ouvriers/' + o.id)).body;
  assert.equal(fiche.avances_a_deduire, Number(bo.a_retenir));

  // Règlement du salaire du comptable en caisse : frais généraux, catégorie salaires, ne compte pas deux fois au budget
  const dus = (await i.get('/api/rh/dus')).body;
  const ligne = dus.find((x) => x.bulletin_id === bk.id); assert.ok(ligne);
  assert.ok(dus.some((x) => x.poste === 'cnss') && dus.some((x) => x.poste === 'ir'));
  const r = await i.post('/api/caisse', { date_ecriture: auj(), sens: 'depense', montant: 10521.03, libelle: ligne.libelle, rh_paie_id: p.body.paie_id, rh_poste: 'salaires', rh_bulletin_id: bk.id, chantier_id: ids.nawras });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal((await i.post('/api/caisse', { date_ecriture: auj(), sens: 'depense', montant: 1, libelle: 'Trop', rh_paie_id: p.body.paie_id, rh_poste: 'salaires', rh_bulletin_id: bk.id })).status, 400);
  const budgetFin = (await i.get(`/api/chantiers/${ids.nawras}/budget`)).body.postes.find((p) => p.code === 'main_oeuvre')?.depense || 0;
  assert.ok(Math.abs(budgetFin - budgetApres) < 0.02, 'le règlement ne recompte pas la charge');

  // Remise en préparation refusée tant qu'un règlement existe ; possible ensuite, l'avance de retenue est retirée
  assert.equal((await i.post(`/api/rh/paies/${p.body.paie_id}/devalider`)).status, 400);
  assert.equal((await i.del('/api/caisse/' + r.body.id)).status, 200);
  assert.equal((await i.post(`/api/rh/paies/${p.body.paie_id}/devalider`)).status, 200);
  assert.equal((await i.get('/api/ouvriers/' + o.id)).body.avances_a_deduire, 0);
  const budgetDev = (await i.get(`/api/chantiers/${ids.nawras}/budget`)).body.postes.find((p) => p.code === 'main_oeuvre')?.depense || 0;
  assert.ok(Math.abs(budgetDev - budgetAvant) < 0.02);

  // Droits : le chef de chantier n'a pas accès à la RH
  const chef = await login('ahmed');
  assert.equal((await chef.get('/api/rh/paies')).status, 403);
});
