import test from 'node:test';
import assert from 'node:assert/strict';
import { demarrer, arreter, login, Client } from './helpers.js';

let ids;
test.before(async () => { ids = await demarrer(); });
test.after(arreter);
const auj = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const photo = () => new Blob([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])], { type: 'image/jpeg' });

let cap, mesk, chef, roleChefEquipe;

test('équipes : SOFAP et trois prestataires, ajoutées à un chantier, compte de chef d\'équipe', async () => {
  const i = await login('ibrahim');
  const eqs = (await i.get('/api/equipes')).body;
  assert.deepEqual(eqs.map((e) => e.nom).sort(), ['Benaabid Construction', 'Cap Construction', 'Mesk Al Boughaz', 'SOFAP']);
  assert.ok(eqs.find((e) => e.interne).nom === 'SOFAP');
  cap = eqs.find((e) => e.nom === 'Cap Construction'); mesk = eqs.find((e) => e.nom === 'Mesk Al Boughaz');
  assert.ok(cap.fournisseur_id, 'chaque prestataire a sa fiche fournisseur');
  // Cap et Mesk sur Jnane ; SOFAP y reste toujours
  assert.equal((await i.put(`/api/chantiers/${ids.jnane}/equipes`, { equipes: [cap.id, mesk.id] })).status, 200);
  const c = (await i.get(`/api/chantiers/${ids.jnane}`)).body;
  assert.equal(c.equipes.length, 3);
  assert.ok(c.salons.some((s) => s.code === 'pv'));
  // compte du chef de Cap Construction
  roleChefEquipe = (await i.get('/api/roles')).body.roles.find((r) => r.code === 'chef_equipe');
  assert.ok(roleChefEquipe);
  const r = await i.post('/api/utilisateurs', { nom: 'Karim Cap', email: 'karim@cap.ma', mot_de_passe: 'CapConstruction2026!', role_id: roleChefEquipe.id, equipe_id: cap.id, chantiers: [ids.jnane, ids.nawras] });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  chef = new Client();
  assert.equal((await chef.post('/api/auth/login', { email: 'karim@cap.ma', mot_de_passe: 'CapConstruction2026!' })).status, 200);
  const me = (await chef.get('/api/auth/me')).body;
  assert.equal(me.equipe.nom, 'Cap Construction'); assert.equal(me.equipeRestreinte, cap.id);
  assert.deepEqual((await chef.get('/api/equipes')).body.map((e) => e.nom), ['Cap Construction'], 'un chef d\'équipe ne voit que son équipe');
  assert.equal((await chef.get(`/api/equipes/${mesk.id}`)).status, 404);
  const fiche = (await i.get(`/api/equipes/${cap.id}`)).body;
  assert.ok(fiche.chantiers.some((x) => x.id === ids.jnane));
  assert.ok(fiche.paiements, 'la direction voit les paiements');
  assert.equal((await chef.get(`/api/equipes/${cap.id}`)).body.paiements, undefined, 'le prestataire ne voit pas les montants');
});

test('ouvriers, pointage et gasoil par équipe ; un prestataire ne voit que son équipe', async () => {
  const i = await login('ibrahim');
  const sofap = (await i.get(`/api/chantiers/${ids.jnane}/pointage`)).body;
  assert.ok(sofap.equipe_interne); assert.ok(sofap.ouvriers.length > 10);
  assert.equal(sofap.equipes.length, 3);
  // la direction ajoute deux ouvriers à Cap ; le chef de Cap en ajoute un
  for (const nom of ['Ali Cap', 'Omar Cap']) assert.equal((await i.post(`/api/chantiers/${ids.jnane}/ouvriers`, { nom, metier: 'Coffreur', equipe_id: cap.id })).status, 201);
  assert.equal((await chef.post(`/api/chantiers/${ids.jnane}/ouvriers`, { nom: 'Saïd Cap', metier: 'Ferrailleur' })).status, 201);
  assert.equal((await chef.post(`/api/chantiers/${ids.jnane}/ouvriers`, { nom: 'X', equipe_id: mesk.id })).status, 403);
  const g = (await chef.get(`/api/chantiers/${ids.jnane}/pointage`)).body;
  assert.equal(g.equipe, cap.id); assert.equal(g.equipes.length, 1); assert.equal(g.ouvriers.length, 3);
  assert.equal((await chef.get(`/api/chantiers/${ids.jnane}/pointage?equipe=${(sofap.equipe)}`)).status, 403);
  const p = await chef.put(`/api/chantiers/${ids.jnane}/pointage/${auj()}`, { lignes: g.ouvriers.map((o) => ({ ouvrier_id: o.id, etat: 'present' })) });
  assert.equal(p.status, 200, JSON.stringify(p.body));
  // le pointage SOFAP du jour reste distinct
  assert.equal((await i.get(`/api/chantiers/${ids.jnane}/pointage`)).body.pointage, null);
  // gasoil de Cap
  const fd = new FormData(); fd.append('engin', 'Pelle Cap'); fd.append('litres', '80');
  assert.equal((await chef.form(`/api/chantiers/${ids.jnane}/gasoil`, fd)).status, 201);
  const gas = (await chef.get(`/api/chantiers/${ids.jnane}/gasoil`)).body;
  assert.ok(gas.bons.length >= 1 && gas.bons.every((b) => b.equipe_id === cap.id), 'seulement les bons de son équipe');
  // fil : le prestataire voit ses messages, pas ceux de SOFAP rattachés à une équipe
  const fil = (await chef.get(`/api/chantiers/${ids.jnane}/fil?limite=200`)).body;
  assert.ok(fil.every((m) => !m.equipe || m.equipe.id === cap.id));
  assert.ok(fil.some((m) => m.objet_type === 'pointage' && m.equipe?.id === cap.id));
  // salon de l'équipe et suivi
  const fdm = new FormData(); fdm.append('salon', 'equipe'); fdm.append('texte', 'Besoin de 2 coffreurs en plus demain'); fdm.append('fichiers', photo(), 'zone.jpg');
  const m = await chef.form(`/api/chantiers/${ids.jnane}/messages`, fdm);
  assert.equal(m.status, 201, JSON.stringify(m.body)); assert.equal(m.body.equipe.id, cap.id);
  const vue = (await i.get(`/api/chantiers/${ids.jnane}/fil?equipe=${cap.id}`)).body;
  assert.ok(vue.some((x) => x.id === m.body.id)); assert.ok(vue.every((x) => x.equipe?.id === cap.id));
  assert.equal((await chef.get(`/api/chantiers/${ids.jnane}/fil?equipe=${mesk.id}`)).status, 404);
  const nl = (await i.get(`/api/chantiers/${ids.jnane}`)).body.non_lus;
  assert.ok(nl[`equipe:${cap.id}`] >= 1, 'non lus du salon de l\'équipe');
  const suivi = (await i.get(`/api/chantiers/${ids.jnane}/equipes/${cap.id}/suivi`)).body;
  assert.equal(suivi.ouvriers, 3); assert.equal(suivi.presents_aujourdhui, 3); assert.equal(suivi.gasoil.litres, 80);
  // la paie ne reprend que les ouvriers SOFAP
  const fin = auj(), debut = new Date(Date.now() - 20 * 86400000).toISOString().slice(0, 10);
  const paie = (await i.get(`/api/chantiers/${ids.jnane}/paie?debut=${debut}&fin=${fin}`)).body;
  assert.ok(paie.lignes.every((l) => !/Cap$/.test(l.nom)));
});

let pv1, t1, t2;
test('PV de réunion : participants, tâches confiées aux équipes, diffusion, suivi en photos, reprise et PDF', async () => {
  const i = await login('ibrahim');
  assert.equal((await chef.post(`/api/chantiers/${ids.jnane}/reunions`, {})).status, 403, 'seule SOFAP rédige les PV');
  const r = await i.post(`/api/chantiers/${ids.jnane}/reunions`, { date_reunion: auj(), objet: 'Réunion hebdomadaire n° 1' });
  assert.equal(r.status, 201); pv1 = r.body.id;
  let d = (await i.get(`/api/reunions/${pv1}`)).body;
  assert.equal(d.numero, 1); assert.ok(d.participants.some((p) => p.qualite === 'Cap Construction'));
  assert.equal((await chef.get(`/api/reunions/${pv1}`)).status, 404, 'brouillon invisible pour le prestataire');
  assert.equal((await i.put(`/api/reunions/${pv1}`, { ordre_du_jour: '1. Planning\n2. Sécurité', participants: [...d.participants, { nom: 'Bureau d\'études', qualite: 'BET', present: false }] })).status, 200);
  t1 = (await i.post(`/api/reunions/${pv1}/taches`, { titre: 'Coffrage des voiles du bloc C', equipe_id: cap.id, echeance: auj() })).body.id;
  t2 = (await i.post(`/api/reunions/${pv1}/taches`, { titre: 'Étanchéité terrasse', equipe_id: mesk.id })).body.id;
  assert.equal((await i.post(`/api/reunions/${pv1}/taches`, { titre: 'x', equipe_id: (await i.get('/api/equipes')).body.find((e) => e.nom === 'Benaabid Construction').id })).status, 400, 'équipe absente du chantier');
  assert.equal((await i.post(`/api/taches/${t1}/suivis`, { avancement: 10 })).status, 400, 'pas de suivi avant diffusion');
  assert.equal((await i.post(`/api/reunions/${pv1}/diffuser`)).status, 200);
  d = (await i.get(`/api/reunions/${pv1}`)).body;
  assert.equal(d.statut, 'diffuse'); assert.equal(d.taches.length, 2); assert.equal(d.participants.filter((p) => !p.present).length, 1);
  // le prestataire voit le PV diffusé et seulement ses tâches
  assert.equal((await chef.get(`/api/reunions/${pv1}`)).status, 200);
  const sesTaches = (await chef.get(`/api/chantiers/${ids.jnane}/taches`)).body;
  assert.deepEqual(sesTaches.map((t) => t.id), [t1]);
  assert.equal((await chef.get(`/api/taches/${t2}`)).status, 404);
  // suivi avec photo par le chef d'équipe
  const fd = new FormData(); fd.append('avancement', '40'); fd.append('commentaire', 'Voiles 1 à 4 coffrées'); fd.append('fichiers', photo(), 'voiles.jpg');
  const s = await chef.form(`/api/taches/${t1}/suivis`, fd);
  assert.equal(s.status, 201, JSON.stringify(s.body));
  const fd2 = new FormData(); fd2.append('avancement', '50');
  assert.equal((await chef.form(`/api/taches/${t2}/suivis`, fd2)).status, 404, 'pas la tâche d\'une autre équipe');
  const t = (await i.get(`/api/taches/${t1}`)).body;
  assert.equal(t.avancement, 40); assert.equal(t.statut, 'en_cours'); assert.equal(t.suivis[0].fichiers.length, 1);
  const fil = (await i.get(`/api/chantiers/${ids.jnane}/fil?salon=pv`)).body;
  assert.ok(fil.some((m) => m.objet_type === 'tache' && m.resume.avancement === 40));
  assert.ok(fil.some((m) => m.objet_type === 'reunion'));
  // PV n° 2 : les deux tâches ouvertes sont reprises ; l'état est figé à la diffusion
  const r2 = (await i.post(`/api/chantiers/${ids.jnane}/reunions`, {})).body.id;
  let d2 = (await i.get(`/api/reunions/${r2}`)).body;
  assert.equal(d2.numero, 2); assert.equal(d2.reprises.length, 2); assert.equal(d2.participants.length, d.participants.length, 'participants repris du PV précédent');
  assert.equal((await i.post(`/api/reunions/${r2}/diffuser`)).status, 200);
  const fd3 = new FormData(); fd3.append('avancement', '100'); fd3.append('commentaire', 'Terminé');
  assert.equal((await chef.form(`/api/taches/${t1}/suivis`, fd3)).status, 201);
  assert.equal((await i.get(`/api/taches/${t1}`)).body.statut, 'terminee');
  d2 = (await i.get(`/api/reunions/${r2}`)).body;
  assert.equal(d2.reprises.find((x) => x.id === t1).avancement, 40, 'état figé au moment du PV');
  // PV n° 3 : seule la tâche encore ouverte est reprise
  const r3 = (await i.post(`/api/chantiers/${ids.jnane}/reunions`, {})).body.id;
  assert.deepEqual((await i.get(`/api/reunions/${r3}`)).body.reprises.map((x) => x.id), [t2]);
  const pdf = await i.get(`/api/reunions/${pv1}/pdf`);
  assert.equal(pdf.status, 200); assert.equal(pdf.headers.get('content-type'), 'application/pdf'); assert.ok(pdf.body.length > 5000);
  assert.equal((await chef.get(`/api/reunions/${pv1}/pdf`)).status, 200);
  // brouillon supprimable, PV diffusé non
  assert.equal((await i.del(`/api/reunions/${r3}`)).status, 200);
  assert.equal((await i.del(`/api/reunions/${pv1}`)).status, 400);
});
