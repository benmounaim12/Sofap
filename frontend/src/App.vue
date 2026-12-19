<template>
  <div v-if="!state.ready" class="vide">Chargement…</div>
  <Login v-else-if="!state.me" />
  <div v-else class="coquille">
    <nav class="rail" :class="{ replie }" aria-label="Menu principal">
      <div class="rail-tete"><img class="marque" src="/sofap-icone.png" alt="SOFAP">
        <button type="button" class="rail-replier" :aria-label="replie ? 'Déplier le menu' : 'Replier le menu'" :title="replie ? 'Déplier le menu' : 'Replier le menu'" @click="basculerMenu">{{ replie ? '»' : '«' }}</button></div>
      <template v-for="g in menu" :key="g.titre">
        <div class="rail-groupe">{{ g.titre }}</div>
        <RouterLink v-for="l in g.liens" :key="l.to" :to="l.to" :title="l.libelle" :class="{ 'router-link-active': l.actif && l.actif($route) }"><Icone :nom="l.icone" :taille="19" /><span>{{ l.libelle }}</span></RouterLink>
      </template>
      <a class="bas" href="#" title="Sortir" @click.prevent="sortir"><Icone nom="sortie" :taille="19" /><span>Sortir</span></a>
    </nav>
    <div class="principal">
      <header class="entete">
        <RouterLink to="/"><img class="logo" src="/sofap-logo-h.png" alt="SOFAP — société fast &amp; perfect construction"></RouterLink>
        <div style="flex: 1"></div>
        <RouterLink v-if="can('factures', 'ajouter')" to="/factures/nouvelle" class="btn noir bouton-facture"><Icone nom="photo" />Photo d'une facture</RouterLink>
        <RouterLink to="/compte" class="profil" style="text-decoration: none; color: inherit">
          <span class="avatar">{{ state.me.user.initiales }}</span>
          <span class="nom"><b>{{ state.me.user.nom }}</b><br><span class="discret">{{ state.me.role.libelle }}<template v-if="state.me.equipeRestreinte"> · {{ state.me.equipe.nom }}</template></span></span>
        </RouterLink>
      </header>
      <RouterView :key="['chantier', 'chantier-equipe'].includes($route.name) ? $route.params.id : $route.fullPath" />
    </div>
    <nav class="onglets-bas" aria-label="Menu">
      <RouterLink to="/terrain"><Icone nom="photo" :taille="22" />Terrain</RouterLink>
      <RouterLink to="/" :class="{ 'router-link-active': $route.name === 'mur' || $route.name === 'chantier' }"><Icone nom="chantiers" :taille="22" />Chantiers</RouterLink>
      <RouterLink v-if="can('echeances', 'voir')" to="/echeances"><Icone nom="echeances" :taille="22" />Échéances</RouterLink>
      <RouterLink to="/compte"><Icone nom="cle" :taille="22" />Compte</RouterLink>
    </nav>
  </div>

  <div v-if="state.dialog" class="voile" @click.self="fermer(false)">
    <div class="fenetre" role="dialog" aria-modal="true" style="max-width: 460px">
      <div style="white-space: pre-line; line-height: 1.5">{{ state.dialog.message }}</div>
      <input v-if="state.dialog.saisie !== undefined" v-model="state.dialog.saisie" class="champ-dialogue" :placeholder="state.dialog.placeholder" aria-label="Réponse" maxlength="300" @keydown.enter="fermer(true)">
      <div class="pied-fenetre">
        <button v-if="!state.dialog.info" class="btn" @click="fermer(false)">Annuler</button>
        <button class="btn noir" @click="fermer(true)">{{ state.dialog.label }}</button>
      </div>
    </div>
  </div>
  <div v-if="state.sessionMsg && !state.me" class="toast">{{ state.sessionMsg }}</div>
  <div v-if="state.toast" class="toast" role="status">{{ state.toast }}</div>
</template>

<script setup>
import { onMounted, watch, computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import { state, can } from './store.js';
import { api } from './api.js';
import Login from './pages/Login.vue';
import Icone from './components/Icone.vue';

const router = useRouter();
// Menu latéral groupé : tous les onglets tiennent à l'écran ; il peut être replié en icônes (choix mémorisé)
const lire = () => { try { return localStorage.getItem('sofap-menu-replie') === '1'; } catch { return false; } };
const replie = ref(lire());
function basculerMenu() { replie.value = !replie.value; try { localStorage.setItem('sofap-menu-replie', replie.value ? '1' : '0'); } catch { /* navigateur sans stockage */ } }
const menu = computed(() => {
  if (!state.me) return [];
  const L = (cond, to, libelle, icone, actif) => (cond ? { to, libelle, icone, actif } : null);
  const groupes = [
    { titre: 'Chantiers', liens: [L(true, '/', 'Chantiers', 'chantiers', (r) => ['mur', 'chantier', 'chantier-equipe'].includes(r.name)),
      L(can('equipes', 'voir') || state.me.equipeRestreinte, '/equipes', 'Équipes', 'equipe'), L(can('depot', 'voir'), '/depot', 'Dépôt', 'depot')] },
    { titre: 'Achats et finances', liens: [L(can('factures', 'voir'), '/factures', 'Factures', 'factures'), L(can('echeances', 'voir'), '/echeances', 'Échéances', 'echeances'),
      L(can('fournisseurs', 'voir'), '/fournisseurs', 'Fournisseurs', 'fournisseurs'), L(can('clients', 'voir'), '/clients', 'Clients', 'clients'),
      L(can('banque', 'voir'), '/banque', 'Banque', 'banque'), L(can('caisse', 'voir'), '/caisse', 'Caisse', 'caisse')] },
    { titre: 'Personnel', liens: [L(can('rh', 'voir'), '/rh', 'RH et paie', 'rh')] },
    { titre: 'Administration', liens: [L(can('utilisateurs', 'voir'), '/equipe', 'Utilisateurs', 'utilisateurs'), L(can('parametres', 'voir') || can('journal', 'voir'), '/parametres', 'Réglages', 'reglages')] },
  ];
  return groupes.map((g) => ({ ...g, liens: g.liens.filter(Boolean) })).filter((g) => g.liens.length);
});
onMounted(async () => {
  try { state.me = await api.get('/auth/me'); } catch { state.me = null; }
  state.ready = true;
  allerTerrain();
});
// Sur téléphone, un utilisateur de terrain arrive directement sur ses gros boutons
async function allerTerrain() {
  await router.isReady();
  if (state.me && !state.me.tousChantiers && window.matchMedia('(max-width: 860px)').matches && window.location.pathname === '/') router.replace('/terrain');
}
watch(() => state.me?.user?.id, (v, avant) => { if (v && !avant && state.ready) allerTerrain(); });
function fermer(v) {
  const d = state.dialog; if (!d) return;
  if (d.saisie !== undefined) { if (v && !d.saisie.trim()) return; state.dialog = null; d.resolve(v ? d.saisie.trim() : null); return; }
  state.dialog = null; d.resolve(v);
}
async function sortir() { await api.post('/auth/logout').catch(() => {}); state.me = null; router.push('/'); }
</script>
