<template>
  <div v-if="!state.ready" class="vide">Chargement…</div>
  <Login v-else-if="!state.me" />
  <div v-else class="coquille">
    <nav class="rail" aria-label="Menu principal">
      <img class="marque" src="/sofap-icone.png" alt="SOFAP">
      <RouterLink to="/" :class="{ 'router-link-active': ['mur', 'chantier', 'chantier-equipe'].includes($route.name) }"><Icone nom="chantiers" :taille="22" />Chantiers</RouterLink>
      <RouterLink v-if="can('factures', 'voir')" to="/factures"><Icone nom="factures" :taille="22" />Factures</RouterLink>
      <RouterLink v-if="can('echeances', 'voir')" to="/echeances"><Icone nom="echeances" :taille="22" />Échéances</RouterLink>
      <RouterLink v-if="can('clients', 'voir')" to="/clients"><Icone nom="clients" :taille="22" />Clients</RouterLink>
      <RouterLink v-if="can('fournisseurs', 'voir')" to="/fournisseurs"><Icone nom="fournisseurs" :taille="22" />Fournisseurs</RouterLink>
      <RouterLink v-if="can('banque', 'voir')" to="/banque"><Icone nom="banque" :taille="22" />Banque</RouterLink>
      <RouterLink v-if="can('caisse', 'voir')" to="/caisse"><Icone nom="caisse" :taille="22" />Caisse</RouterLink>
      <RouterLink v-if="can('rh', 'voir')" to="/rh"><Icone nom="rh" :taille="22" />RH</RouterLink>
      <RouterLink v-if="can('depot', 'voir')" to="/depot"><Icone nom="depot" :taille="22" />Dépôt</RouterLink>
      <RouterLink v-if="can('equipes', 'voir') || state.me.equipeRestreinte" to="/equipes"><Icone nom="equipe" :taille="22" />Équipes</RouterLink>
      <RouterLink v-if="can('utilisateurs', 'voir')" to="/equipe"><Icone nom="utilisateurs" :taille="22" />Utilisateurs</RouterLink>
      <RouterLink v-if="can('parametres', 'voir') || can('journal', 'voir')" to="/parametres"><Icone nom="reglages" :taille="22" />Réglages</RouterLink>
      <a class="bas" href="#" @click.prevent="sortir"><Icone nom="sortie" :taille="22" />Sortir</a>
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
import { onMounted, watch } from 'vue';
import { useRouter } from 'vue-router';
import { state, can } from './store.js';
import { api } from './api.js';
import Login from './pages/Login.vue';
import Icone from './components/Icone.vue';

const router = useRouter();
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
