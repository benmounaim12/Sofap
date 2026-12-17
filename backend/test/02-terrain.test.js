import test from 'node:test';
import assert from 'node:assert/strict';
import { demarrer, arreter, login } from './helpers.js';

let ids;
test.before(async () => { ids = await demarrer(); });
test.after(arreter);
const auj = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);

test('pointage du jour par le chef, montants masqués, modification, validation', async () => {
  const a = await login('ahmed'), i = await login('ibrahim');
  const g = (await a.get(`/api/chantiers/${ids.jnane}/pointage`)).body;
  assert.equal(g.pointage, null);
  assert.ok(g.ouvriers.length > 10);
  assert.equal(g.ouvriers[0].tarif_jour, undefined, 'le chef ne voit pas les tarifs');
  const lignes = g.ouvriers.map((o, k) => ({ ouvrier_id: o.id, etat: k === 0 ? 'absent' : k === 1 ? 'demi' : 'present' }));
  const r = await a.put(`/api/chantiers/${ids.jnane}/pointage/${auj()}`, { lignes });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.resume.montant, undefined);
  // le directeur voit le montant
  const vi = (await i.get(`/api/chantiers/${ids.jnane}/pointage`)).body;
  const attendu = vi.ouvriers.reduce((s, o, k) => s + (k === 0 ? 0 : k === 1 ? o.tarif_jour / 2 : o.tarif_jour), 0);
  assert.equal(vi.pointage.total, Math.round(attendu * 100) / 100);
  // message dans le fil, montant masqué pour le chef
  const filA = (await a.get(`/api/chantiers/${ids.jnane}/fil?salon=pointage`)).body;
  assert.equal(filA[0].objet_type, 'pointage'); assert.equal(filA[0].resume.montant, undefined); assert.equal(filA[0].resume.absents, 1);
  const filI = (await i.get(`/api/chantiers/${ids.jnane}/fil?salon=pointage`)).body;
  assert.ok(filI[0].resume.montant > 0);
  // le mur montre le pointage du jour
  const mur = (await i.get('/api/chantiers')).body.find((c) => c.id === ids.jnane);
  assert.equal(mur.pointe_aujourdhui, lignes.length - 1);
  // modification puis validation : le chef ne peut plus modifier
  lignes[0].etat = 'present';
  assert.equal((await a.put(`/api/chantiers/${ids.jnane}/pointage/${auj()}`, { lignes })).status, 200);
  assert.equal((await a.get(`/api/chantiers/${ids.jnane}/fil?salon=pointage`)).body.filter((m) => m.objet_type === 'pointage' && m.resume.jour === auj()).length, 1, 'un seul message par jour');
  assert.equal((await i.post(`/api/pointages/${vi.pointage.id}/valider`)).status, 200);
  assert.equal((await a.put(`/api/chantiers/${ids.jnane}/pointage/${auj()}`, { lignes })).status, 403);
  // jour futur refusé, ouvrier d'un autre chantier refusé
  const demain = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  assert.equal((await a.put(`/api/chantiers/${ids.jnane}/pointage/${demain}`, { lignes })).status, 400);
  const autres = (await i.get(`/api/chantiers/${ids.nawras}/ouvriers`)).body;
  assert.equal((await a.put(`/api/chantiers/${ids.jnane}/pointage/${auj()}`, { lignes: [{ ouvrier_id: autres[0].id, etat: 'present' }] })).status, 400);
});

test('pointage à l\'heure selon la règle du chantier', async () => {
  const i = await login('ibrahim');
  await i.put(`/api/chantiers/${ids.nawras}`, { regle_pointage: 'heure' });
  const g = (await i.get(`/api/chantiers/${ids.nawras}/pointage`)).body;
  assert.equal(g.regle, 'heure');
  const o = g.ouvriers[0];
  const r = await i.put(`/api/chantiers/${ids.nawras}/pointage/${auj()}`, { lignes: [{ ouvrier_id: o.id, etat: 'present', heures: 10 }] });
  assert.equal(r.status, 200);
  assert.equal(r.body.resume.montant, Math.round(10 * o.tarif_heure * 100) / 100);
  await i.put(`/api/chantiers/${ids.nawras}`, { regle_pointage: 'journee' });
});

test('paie de la période : avances, échéance créée, jours verrouillés', async () => {
  const i = await login('ibrahim'), a = await login('ahmed');
  const fin = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const debut = new Date(Date.now() - 20 * 86400000).toISOString().slice(0, 10);
  assert.equal((await a.get(`/api/chantiers/${ids.jnane}/paie?debut=${debut}&fin=${fin}`)).status, 403);
  const calc = (await i.get(`/api/chantiers/${ids.jnane}/paie?debut=${debut}&fin=${fin}`)).body;
  assert.equal(calc.jours_pointes, 10);
  const premier = calc.lignes[0];
  // avance versée pendant la période : déduite automatiquement à la clôture
  assert.equal((await i.post(`/api/ouvriers/${premier.ouvrier_id}/avances`, { montant: 200, date_avance: debut })).status, 201);
  const r = await i.post(`/api/chantiers/${ids.jnane}/paies`, { debut, fin });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.total, Math.round((calc.total - 200) * 100) / 100);
  assert.equal((await i.post(`/api/chantiers/${ids.jnane}/paies`, { debut, fin })).status, 400, 'pas deux paies sur la même période');
  const ech = (await i.get(`/api/echeances?chantier=${ids.jnane}&statut=a_venir`)).body.find((e) => e.type === 'paie');
  assert.equal(ech.montant, r.body.total);
  // réglée → paie payée
  assert.equal((await i.post(`/api/echeances/${ech.id}/regler`, { mode: 'espèces' })).status, 200);
  const paie = (await i.get(`/api/paies/${r.body.id}`)).body;
  assert.equal(paie.statut, 'payee'); assert.equal(paie.lignes.find((l) => l.ouvrier_id === premier.ouvrier_id).avance, 200);
  // un jour payé ne se modifie plus, même par la direction
  const jourPaye = String((await i.get(`/api/chantiers/${ids.jnane}/pointage`)).body.recents.find((x) => x.paye).jour).slice(0, 10);
  const g = (await i.get(`/api/chantiers/${ids.jnane}/pointage?jour=${jourPaye}`)).body;
  assert.equal((await i.put(`/api/chantiers/${ids.jnane}/pointage/${jourPaye}`, { lignes: g.pointage.lignes.map((l) => ({ ouvrier_id: l.ouvrier_id, etat: 'present' })) })).status, 400);
});

test('gasoil : bon avec photo du ticket, prix calculé, annulation, dépenses du chantier', async () => {
  const a = await login('ahmed'), i = await login('ibrahim');
  const avant = (await i.get(`/api/chantiers/${ids.jnane}`)).body.depenses_ht;
  const fd = new FormData();
  fd.append('engin', 'Pelle hydraulique'); fd.append('litres', '100'); fd.append('montant', '1160'); fd.append('compteur', '4 900 h');
  fd.append('fichiers', new Blob([Buffer.from([0xff, 0xd8, 0xff])], { type: 'image/jpeg' }), 'ticket.jpg');
  const r = await a.form(`/api/chantiers/${ids.jnane}/gasoil`, fd);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const liste = (await i.get(`/api/chantiers/${ids.jnane}/gasoil`)).body;
  const bon = liste.bons.find((b) => b.id === r.body.id);
  assert.equal(bon.prix_litre, 11.6);
  assert.ok(liste.engins.includes('Pelle hydraulique'));
  const apres = (await i.get(`/api/chantiers/${ids.jnane}`)).body.depenses_ht;
  assert.equal(Math.round((apres - avant) * 100) / 100, Math.round(1160 / 1.1 * 100) / 100, 'gasoil compté HT (TVA 10 %)');
  const fil = (await a.get(`/api/chantiers/${ids.jnane}/fil?salon=gasoil`)).body;
  assert.equal(fil[0].fichiers.length, 1); assert.equal(fil[0].resume.litres, 100);
  assert.equal((await a.del(`/api/gasoil/${r.body.id}`)).status, 200);
  assert.equal((await i.get(`/api/chantiers/${ids.jnane}`)).body.depenses_ht, avant);
});

test('échéances : création, retard sur le mur, droits', async () => {
  const i = await login('ibrahim'), a = await login('ahmed');
  const hier = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const r = await i.post(`/api/chantiers/${ids.nawras}/echeances`, { libelle: 'Facture ferraillage', beneficiaire: 'Fournisseur', montant: 15000, date_echeance: hier, mode: 'chèque' });
  assert.equal(r.status, 201);
  const mur = (await i.get('/api/chantiers')).body.find((c) => c.id === ids.nawras);
  assert.ok(mur.echeances_retard >= 1);
  assert.equal((await a.post(`/api/chantiers/${ids.jnane}/echeances`, { libelle: 'x', montant: 1, date_echeance: hier })).status, 403);
  const vuesChef = (await a.get('/api/echeances')).body;
  assert.ok(vuesChef.every((e) => e.chantier_id === ids.jnane && e.montant === undefined));
  assert.equal((await i.del(`/api/echeances/${r.body.id}`)).status, 200);
});

test('gestion des ouvriers : modifier, retirer, réactiver, supprimer seulement si jamais pointé', async () => {
  const i = await login('ibrahim');
  const nouveau = (await i.post(`/api/chantiers/${ids.jnane}/ouvriers`, { nom: 'Doublon Test', metier: 'Maçon', tarif_jour: 150 })).body;
  assert.equal((await i.put(`/api/ouvriers/${nouveau.id}`, { nom: 'Ouvrier Renommé', tarif_jour: 180 })).status, 200);
  let liste = (await i.get(`/api/chantiers/${ids.jnane}/ouvriers?tous=1`)).body;
  const o = liste.find((x) => x.id === nouveau.id);
  assert.equal(o.nom, 'Ouvrier Renommé'); assert.equal(Number(o.tarif_jour), 180); assert.equal(o.nb_pointages, 0);
  // retiré : absent du pointage, toujours listé avec tous=1, puis réactivé
  await i.put(`/api/ouvriers/${nouveau.id}`, { actif: false });
  assert.ok(!(await i.get(`/api/chantiers/${ids.jnane}/pointage`)).body.ouvriers.some((x) => x.id === nouveau.id));
  assert.ok((await i.get(`/api/chantiers/${ids.jnane}/ouvriers?tous=1`)).body.some((x) => x.id === nouveau.id && !x.actif));
  await i.put(`/api/ouvriers/${nouveau.id}`, { actif: true });
  // un ouvrier déjà pointé ne se supprime pas
  liste = (await i.get(`/api/chantiers/${ids.jnane}/ouvriers`)).body;
  const pointe = liste.find((x) => x.nb_pointages > 0);
  assert.equal((await i.del(`/api/ouvriers/${pointe.id}`)).status, 400);
  assert.equal((await i.del(`/api/ouvriers/${nouveau.id}`)).status, 200);
  assert.ok(!(await i.get(`/api/chantiers/${ids.jnane}/ouvriers?tous=1`)).body.some((x) => x.id === nouveau.id));
});
