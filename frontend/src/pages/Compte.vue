<template>
  <div class="page" style="max-width: 640px">
    <h1 style="margin-bottom: 18px">Mon compte</h1>
    <div class="carte ligne" style="margin-bottom: 18px"><span class="avatar">{{ state.me.user.initiales }}</span>
      <div><b>{{ state.me.user.nom }}</b><div class="discret petit">{{ state.me.role.libelle }} · {{ state.me.user.email }}</div></div></div>
    <form class="carte" style="display: flex; flex-direction: column; gap: 14px" @submit.prevent="changer">
      <h3>Changer de mot de passe</h3>
      <label class="champ">Mot de passe actuel<input v-model="ancien" type="password" autocomplete="current-password" required></label>
      <label class="champ">Nouveau mot de passe (8 caractères minimum)<input v-model="nouveau" type="password" autocomplete="new-password" minlength="8" required></label>
      <div v-if="erreur" class="alerte">{{ erreur }}</div>
      <div class="pied-fenetre"><button class="btn noir">Changer</button></div>
    </form>
    <button class="btn" style="margin-top: 18px; width: 100%" @click="sortir"><Icone nom="sortie" />Se déconnecter</button>
  </div>
</template>
<script setup>
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { api } from '../api.js';
import { state, toast } from '../store.js';
import Icone from '../components/Icone.vue';
const ancien = ref(''), nouveau = ref(''), erreur = ref(''); const router = useRouter();
async function changer() {
  erreur.value = '';
  try { await api.post('/auth/me/password', { ancien: ancien.value, nouveau: nouveau.value }); ancien.value = nouveau.value = ''; toast('Mot de passe changé'); }
  catch (e) { erreur.value = e.message; }
}
async function sortir() { await api.post('/auth/logout').catch(() => {}); state.me = null; router.push('/'); }
</script>
