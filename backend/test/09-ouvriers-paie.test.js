import test from 'node:test';
import assert from 'node:assert/strict';
import { demarrer, arreter, login } from './helpers.js';

let ids;
test.before(async () => { ids = await demarrer(); });
test.after(arreter);
const auj = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);

test('fiche ouvrier : CIN, copie, type de paie ; paie au mois, au forfait, avances déduites et reportées', async () => {
  const i = await login('ibrahim');
  const types = (await i.get('/api/types-paie')).body;
  assert.deepEqual(types.map((t) => t.base), ['jour', 'mois', 'heure', 'forfait']);
  const T = Object.fromEntries(types.map((t) => [t.base, t.id]));
  const sofap = (await i.get('/api/equipes')).body.find((e) => e.interne);
  const m = (await i.post(`/api/chantiers/${ids.nawras}/ouvriers`, { nom: 'Alami', prenom: 'Said', cin: 'ab 123456', metier: 'Chef d\'équipe', equipe_id: sofap.id, type_paie_id: T.mois, salaire_mensuel: 5200 })).body;
  assert.equal(m.cin, 'AB123456');
  assert.equal((await i.post(`/api/chantiers/${ids.nawras}/ouvriers`, { nom: 'X', cin: '12-34' })).status, 400, 'CIN invalide');
  const f = (await i.post(`/api/chantiers/${ids.nawras}/ouvriers`, { nom: 'Bennani', equipe_id: sofap.id, type_paie_id: T.forfait, forfait: 1000 })).body;
  // copie de la CIN
  const fd = new FormData(); fd.append('fichiers', new Blob([Buffer.from([0xff, 0xd8, 0xff])], { type: 'image/jpeg' }), 'cin-recto.jpg');
  assert.equal((await i.form(`/api/ouvriers/${m.id}/documents`, fd)).status, 201);
  let fiche = (await i.get(`/api/ouvriers/${m.id}`)).body;
  assert.equal(fiche.documents.length, 1); assert.equal(fiche.type_paie_base, 'mois'); assert.equal(fiche.prenom, 'Said');
  assert.equal((await i.get(`/api/fichiers/${fiche.documents[0].id}`)).status, 200);
  // le chef de chantier ne voit pas les montants de la fiche
  const chef = await login('ahmed');
  const vueChef = await chef.get(`/api/ouvriers/${m.id}`);
  if (vueChef.status === 200) { assert.equal(vueChef.body.salaire_mensuel, undefined); assert.equal(vueChef.body.avances, undefined); }
  // pointage du jour : mensuel = 5200 / 26 = 200 ; forfait = 0 au pointage
  assert.equal((await i.put(`/api/chantiers/${ids.nawras}/pointage/${auj()}`, { equipe_id: sofap.id, lignes: [{ ouvrier_id: m.id, etat: 'present' }, { ouvrier_id: f.id, etat: 'present' }] })).status, 200);
  // avances
  assert.equal((await i.post(`/api/ouvriers/${m.id}/avances`, { montant: 150, note: 'Transport' })).status, 201);
  assert.equal((await i.post(`/api/ouvriers/${f.id}/avances`, { montant: 1500 })).status, 201);
  const calc = (await i.get(`/api/chantiers/${ids.nawras}/paie?debut=${auj()}&fin=${auj()}`)).body;
  const lm = calc.lignes.find((l) => l.ouvrier_id === m.id), lf = calc.lignes.find((l) => l.ouvrier_id === f.id);
  assert.equal(lm.montant, 200); assert.equal(lm.avances, 150); assert.equal(lf.base, 'forfait'); assert.equal(lf.avances, 1500);
  const p = await i.post(`/api/chantiers/${ids.nawras}/paies`, { debut: auj(), fin: auj(), forfaits: { [f.id]: 1000 } });
  assert.equal(p.status, 201, JSON.stringify(p.body));
  const det = (await i.get(`/api/paies/${p.body.id}`)).body;
  const dm = det.lignes.find((l) => l.ouvrier_id === m.id), df = det.lignes.find((l) => l.ouvrier_id === f.id);
  assert.equal(Number(dm.montant), 200); assert.equal(Number(dm.avance), 150); assert.equal(Number(dm.net), 50);
  assert.equal(Number(df.montant), 1000); assert.equal(Number(df.avance), 1000); assert.equal(Number(df.net), 0);
  fiche = (await i.get(`/api/ouvriers/${f.id}`)).body;
  assert.equal(fiche.avances_a_deduire, 500, 'reste reporté sur la paie suivante');
  // annulation de la paie : avances à nouveau à déduire, report supprimé
  assert.equal((await i.del(`/api/paies/${p.body.id}`)).status, 200);
  fiche = (await i.get(`/api/ouvriers/${f.id}`)).body;
  assert.equal(fiche.avances_a_deduire, 1500); assert.equal(fiche.avances.length, 1);
  const av = fiche.avances[0];
  assert.equal((await i.del(`/api/avances/${av.id}`)).status, 200);
  // types de paie paramétrables
  const t = await i.post('/api/types-paie', { libelle: 'Hebdomadaire', base: 'jour' });
  assert.equal(t.status, 201);
  assert.equal((await i.put(`/api/types-paie/${T.mois}`, { actif: false })).status, 400, 'utilisé par un ouvrier actif');
});

test('rôles des ouvriers : liste réglable, ajout, renommage répercuté', async () => {
  const i = await login('ibrahim');
  const liste = (await i.get('/api/metiers')).body;
  assert.ok(liste.some((m) => m.libelle === 'Maçon'));
  const r = await i.post('/api/metiers', { libelle: 'Étancheur' });
  assert.equal(r.status, 201);
  assert.equal((await i.post('/api/metiers', { libelle: 'étancheur' })).status, 200, 'pas de doublon');
  const sofap = (await i.get('/api/equipes')).body.find((e) => e.interne);
  const o = (await i.post(`/api/chantiers/${ids.nawras}/ouvriers`, { nom: 'Test rôle', metier: 'Étancheur', equipe_id: sofap.id })).body;
  assert.equal((await i.put(`/api/metiers/${r.body.id}`, { libelle: 'Étancheur bitume' })).status, 200);
  assert.equal((await i.get(`/api/ouvriers/${o.id}`)).body.metier, 'Étancheur bitume');
  assert.equal((await i.put(`/api/metiers/${r.body.id}`, { actif: false })).status, 200);
  assert.ok(!(await i.get('/api/metiers')).body.some((m) => m.id === r.body.id));
});
