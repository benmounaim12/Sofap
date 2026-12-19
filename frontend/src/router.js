import { createRouter, createWebHistory } from 'vue-router';
import { state, can } from './store.js';

const routes = [
  { path: '/', name: 'mur', component: () => import('./pages/Mur.vue'), meta: { titre: 'Chantiers' } },
  { path: '/chantiers/:id/bordereau', name: 'bordereau', component: () => import('./pages/Bordereau.vue'), props: true, meta: { droit: ['decomptes', 'voir'] } },
  { path: '/decomptes/:id', name: 'decompte', component: () => import('./pages/Decompte.vue'), props: true, meta: { droit: ['decomptes', 'voir'] } },
  { path: '/chantiers/:id/equipe/:equipeId', name: 'chantier-equipe', component: () => import('./pages/Chantier.vue'), props: true },
  { path: '/pv/:id', name: 'pv', component: () => import('./pages/Reunion.vue'), props: true, meta: { droit: ['pv', 'voir'] } },
  { path: '/equipes', name: 'equipes', component: () => import('./pages/Equipes.vue') },
  { path: '/equipes/:id', name: 'equipe-fiche', component: () => import('./pages/EquipeFiche.vue'), props: true },
  { path: '/chantiers/:id/:salon?', name: 'chantier', component: () => import('./pages/Chantier.vue'), props: true },
  { path: '/terrain', name: 'terrain', component: () => import('./pages/Terrain.vue') },
  { path: '/echeances', name: 'echeances', component: () => import('./pages/Echeances.vue'), meta: { droit: ['echeances', 'voir'] } },
  { path: '/factures', name: 'factures', component: () => import('./pages/Factures.vue'), meta: { droit: ['factures', 'voir'] } },
  { path: '/factures/nouvelle', name: 'facture-nouvelle', component: () => import('./pages/FactureNouvelle.vue'), meta: { droit: ['factures', 'ajouter'] } },
  { path: '/factures/:id', name: 'facture', component: () => import('./pages/Facture.vue'), props: true, meta: { droit: ['factures', 'voir'] } },
  { path: '/clients', name: 'clients', component: () => import('./pages/Clients.vue'), meta: { droit: ['clients', 'voir'] } },
  { path: '/clients/:id', name: 'client', component: () => import('./pages/Client.vue'), props: true, meta: { droit: ['clients', 'voir'] } },
  { path: '/fournisseurs', name: 'fournisseurs', component: () => import('./pages/Fournisseurs.vue'), meta: { droit: ['fournisseurs', 'voir'] } },
  { path: '/fournisseurs/:id', name: 'fournisseur', component: () => import('./pages/Fournisseur.vue'), props: true, meta: { droit: ['fournisseurs', 'voir'] } },
  { path: '/banque', name: 'banque', component: () => import('./pages/Banque.vue'), meta: { droit: ['banque', 'voir'] } },
  { path: '/rh', name: 'rh', component: () => import('./pages/RH.vue'), meta: { droit: ['rh', 'voir'] } },
  { path: '/caisse', name: 'caisse', component: () => import('./pages/Caisse.vue'), meta: { droit: ['caisse', 'voir'] } },
  { path: '/depot', name: 'depot', component: () => import('./pages/Depot.vue'), meta: { droit: ['depot', 'voir'] } },
  { path: '/equipe', name: 'equipe', component: () => import('./pages/Equipe.vue'), meta: { droit: ['utilisateurs', 'voir'] } },
  { path: '/parametres', name: 'parametres', component: () => import('./pages/Parametres.vue'), meta: { droitUn: [['parametres', 'voir'], ['journal', 'voir']] } },
  { path: '/compte', name: 'compte', component: () => import('./pages/Compte.vue') },
  { path: '/:pathMatch(.*)*', redirect: '/' },
];

export const router = createRouter({ history: createWebHistory(), routes, scrollBehavior: () => ({ top: 0 }) });

router.beforeEach((to) => {
  if (!state.me) return true;   // l'écran de connexion s'affiche à la place
  if (to.meta.droit && !can(...to.meta.droit)) return '/';
  if (to.meta.droitUn && !to.meta.droitUn.some((p) => can(...p))) return '/';
  return true;
});
