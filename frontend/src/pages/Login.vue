<template>
  <div class="connexion">
    <div class="visuel">
      <img src="/sofap-icone.png" alt="" style="width: 56px; height: 72px; object-fit: contain">
      <div class="accroche">Tous vos chantiers,<br><span>au même endroit.</span></div>
      <div class="discret petit" style="color: #CFC8BA">Pointage, travaux, factures, échéances et décomptes, chantier par chantier.</div>
    </div>
    <form class="formulaire-cnx" @submit.prevent="entrer">
      <img src="/sofap-logo-h.png" alt="SOFAP — société fast &amp; perfect construction" style="width: 240px; height: auto">
      <h1 style="font-size: 26px">Connexion</h1>
      <label class="champ">Email<input v-model.trim="email" type="email" autocomplete="username" required></label>
      <label class="champ">Mot de passe<input v-model="mdp" type="password" autocomplete="current-password" required></label>
      <label class="coche"><input v-model="rester" type="checkbox"> Rester connecté sur cet appareil</label>
      <div v-if="erreur" class="alerte" role="alert">{{ erreur }}</div>
      <button class="btn noir" style="height: 52px" :disabled="envoi">{{ envoi ? 'Connexion…' : 'Se connecter' }}</button>
      <div class="discret petit">Cochez « rester connecté » seulement sur votre propre téléphone.</div>
    </form>
  </div>
</template>
<script setup>
import { ref } from 'vue';
import { api } from '../api.js';
import { state } from '../store.js';
const email = ref(''), mdp = ref(''), rester = ref(false), erreur = ref(''), envoi = ref(false);
async function entrer() {
  erreur.value = ''; envoi.value = true;
  try { state.me = await api.post('/auth/login', { email: email.value, mot_de_passe: mdp.value, rester_connecte: rester.value }); state.sessionMsg = ''; }
  catch (e) { erreur.value = e.message; } finally { envoi.value = false; }
}
</script>
