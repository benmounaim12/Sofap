import test from 'node:test';
import assert from 'node:assert/strict';
import { demarrer, arreter, login } from './helpers.js';

let ids;
test.before(async () => { ids = await demarrer(); });
test.after(arreter);
const auj = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);

test('clients, projets, fournisseurs : supprimés s\'ils sont vierges, archivés sinon', async () => {
  const i = await login('ibrahim');
  const neuf = (await i.post('/api/clients', { nom: 'Client en double' })).body.id;
  assert.deepEqual((await i.del(`/api/clients/${neuf}`)).body, { supprime: true, archive: false });
  const avecProjet = (await i.get('/api/clients')).body.find((c) => c.nb_projets > 0);
  assert.equal((await i.del(`/api/clients/${avecProjet.id}`)).body.archive, true);
  assert.equal((await i.get(`/api/clients/${avecProjet.id}`)).body.actif, false);
  assert.equal((await i.put(`/api/clients/${avecProjet.id}`, { nom: avecProjet.nom, actif: true })).status, 200, 'réactivation');
  // projet avec chantiers : refusé ; projet vide : supprimé
  const fiche = (await i.get(`/api/clients/${avecProjet.id}`)).body;
  assert.equal((await i.del(`/api/projets/${fiche.projets[0].id}`)).status, 400);
  const p = (await i.post('/api/projets', { client_id: avecProjet.id, nom: 'Projet abandonné' })).body.id;
  assert.equal((await i.del(`/api/projets/${p}`)).status, 200);
  // fournisseur avec factures : archivé et conservé ; l'édition sans « actif » ne le réactive pas
  const f = (await i.get('/api/fournisseurs')).body.find((x) => x.nb_factures > 0);
  assert.equal((await i.del(`/api/fournisseurs/${f.id}`)).body.archive, true);
  await i.put(`/api/fournisseurs/${f.id}`, { telephone: '0600000000' });
  assert.equal((await i.get('/api/fournisseurs')).body.find((x) => x.id === f.id).actif, false);
  const fn = (await i.post('/api/fournisseurs', { nom: 'Fournisseur test' })).body.id;
  assert.equal((await i.del(`/api/fournisseurs/${fn}`)).body.supprime, true);
  assert.equal((await (await login('ahmed')).del(`/api/fournisseurs/${f.id}`)).status, 403);
});

test('dépôt : article supprimé seulement sans stock, demande annulée par son auteur', async () => {
  const i = await login('ibrahim'), a = await login('ahmed');
  const casque = (await i.get('/api/depot/articles')).body.find((x) => x.designation.startsWith('Casque'));
  assert.equal((await i.del(`/api/depot/articles/${casque.id}`)).status, 400, 'reste du stock');
  const art = (await i.post('/api/depot/articles', { designation: 'Article erroné', unite: 'u' })).body.id;
  assert.equal((await i.del(`/api/depot/articles/${art}`)).body.supprime, true);
  const d = (await a.post(`/api/chantiers/${ids.jnane}/demandes`, { lignes: [{ article_id: casque.id, quantite: 1 }] })).body.id;
  assert.equal((await a.post(`/api/depot/demandes/${d}/annuler`)).status, 200);
  const dem = (await i.get('/api/depot/demandes')).body.find((x) => x.id === d);
  assert.equal(dem.statut, 'refusee'); assert.match(dem.motif_refus, /Annulée/);
  assert.equal((await a.post(`/api/depot/demandes/${d}/annuler`)).status, 400, 'déjà traitée');
});

test('pointage du jour supprimé ; paie annulée tant qu\'elle n\'est pas réglée', async () => {
  const i = await login('ibrahim');
  const g = (await i.get(`/api/chantiers/${ids.nawras}/pointage`)).body;
  await i.put(`/api/chantiers/${ids.nawras}/pointage/${auj()}`, { lignes: g.ouvriers.map((o) => ({ ouvrier_id: o.id, etat: 'present' })) });
  assert.equal((await i.del(`/api/chantiers/${ids.nawras}/pointage/${auj()}`)).status, 200);
  assert.equal((await i.get(`/api/chantiers/${ids.nawras}/pointage`)).body.pointage, null);

  const fin = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const debut = new Date(Date.now() - 20 * 86400000).toISOString().slice(0, 10);
  const r = await i.post(`/api/chantiers/${ids.jnane}/paies`, { debut, fin });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const jour = String((await i.get(`/api/chantiers/${ids.jnane}/pointage`)).body.recents.find((x) => x.paye).jour).slice(0, 10);
  assert.equal((await i.del(`/api/chantiers/${ids.jnane}/pointage/${jour}`)).status, 400, 'jour payé');
  assert.equal((await i.del(`/api/paies/${r.body.id}`)).status, 200);
  assert.ok(!(await i.get(`/api/echeances?chantier=${ids.jnane}&statut=a_venir`)).body.some((e) => e.id === r.body.echeance));
  assert.ok(!(await i.get(`/api/chantiers/${ids.jnane}/pointage`)).body.recents.some((x) => x.paye), 'jours libérés');
  const r2 = await i.post(`/api/chantiers/${ids.jnane}/paies`, { debut, fin });
  assert.equal(r2.status, 201, 'la paie peut être refaite');
  await i.post(`/api/echeances/${r2.body.echeance}/regler`, { mode: 'espèces' });
  assert.equal((await i.del(`/api/paies/${r2.body.id}`)).status, 400, 'paie réglée');
});

test('suivi de tâche supprimé : l\'avancement revient au suivi précédent', async () => {
  const i = await login('ibrahim');
  const pv = (await i.post(`/api/chantiers/${ids.jnane}/reunions`, { date_reunion: auj(), objet: 'Réunion test' })).body.id;
  const sofap = (await i.get('/api/equipes')).body.find((e) => e.interne);
  const t = (await i.post(`/api/reunions/${pv}/taches`, { titre: 'Ferraillage', equipe_id: sofap.id })).body.id;
  await i.post(`/api/reunions/${pv}/diffuser`);
  const envoi = async (av) => { const fd = new FormData(); fd.append('avancement', String(av)); return (await i.form(`/api/taches/${t}/suivis`, fd)).body.id; };
  await envoi(30); const s2 = await envoi(70);
  assert.equal((await i.get(`/api/taches/${t}`)).body.avancement, 70);
  assert.equal((await i.del(`/api/suivis/${s2}`)).status, 200);
  const apres = (await i.get(`/api/taches/${t}`)).body;
  assert.equal(apres.avancement, 30); assert.equal(apres.suivis.length, 1);
});
