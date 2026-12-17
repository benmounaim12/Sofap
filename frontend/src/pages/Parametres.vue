<template>
  <div class="page">
    <div class="titre-page"><h1>Réglages</h1>
      <div class="bascules"><button v-if="can('parametres', 'voir')" class="bascule" :class="{ actif: onglet === 'societe' }" @click="onglet = 'societe'">Société</button>
        <button v-if="can('parametres', 'voir')" class="bascule" :class="{ actif: onglet === 'metiers' }" @click="onglet = 'metiers'">Rôles des ouvriers</button>
        <button v-if="can('parametres', 'voir')" class="bascule" :class="{ actif: onglet === 'paie' }" @click="onglet = 'paie'">Types de paie</button>
        <button v-if="can('parametres', 'voir')" class="bascule" :class="{ actif: onglet === 'postes' }" @click="onglet = 'postes'">Postes de budget</button>
        <button v-if="can('journal', 'voir')" class="bascule" :class="{ actif: onglet === 'journal' }" @click="onglet = 'journal'">Journal d'activité</button></div>
    </div>
    <form v-if="onglet === 'societe' && s" class="carte" style="max-width: 860px; display: flex; flex-direction: column; gap: 16px" @submit.prevent="enregistrer">
      <div class="formulaire">
        <label class="champ large">Raison sociale<input v-model="s.raison_sociale" required :disabled="!can('parametres', 'modifier')"></label>
        <label v-for="(l, k) in champs" :key="k" class="champ" :class="{ large: k === 'adresse' }">{{ l }}<input v-model="s[k]" :disabled="!can('parametres', 'modifier')"></label>
      </div>
      <div class="discret petit">Ces informations figurent sur les décomptes et documents imprimés.</div>
      <div v-if="erreur" class="alerte">{{ erreur }}</div>
      <div v-if="can('parametres', 'modifier')" class="pied-fenetre"><button class="btn noir">Enregistrer</button></div>
    </form>
    <ReglagesMetiers v-if="onglet === 'metiers'" />
    <ReglagesTypesPaie v-if="onglet === 'paie'" />
    <ReglagesPostes v-if="onglet === 'postes'" />
    <div v-if="onglet === 'journal'" class="defile">
      <table class="tableau" style="min-width: 720px">
        <thead><tr><th>Quand</th><th>Qui</th><th>Quoi</th></tr></thead>
        <tbody><tr v-for="j in journal" :key="j.id"><td class="discret" style="white-space: nowrap">{{ quand(j.quand) }}</td><td>{{ j.utilisateur_nom }}</td><td>{{ j.libelle }}</td></tr></tbody>
      </table>
      <div v-if="!journal.length" class="vide">Aucune activité enregistrée.</div>
    </div>
  </div>
</template>
<script setup>
import { ref, onMounted, watch } from 'vue';
import { api } from '../api.js';
import { can, toast } from '../store.js';
import { quand } from '../utils.js';
import ReglagesTypesPaie from '../components/ReglagesTypesPaie.vue';
import ReglagesMetiers from '../components/ReglagesMetiers.vue';
import ReglagesPostes from '../components/ReglagesPostes.vue';
const onglet = ref(can('parametres', 'voir') ? 'societe' : 'journal'), s = ref(null), journal = ref([]), erreur = ref('');
const champs = { ice: 'ICE', rc: 'RC', if_fiscal: 'IF', patente: 'Patente', cnss: 'CNSS', telephone: 'Téléphone', email: 'Email', ville: 'Ville', adresse: 'Adresse' };
async function charger() {
  if (onglet.value === 'societe') s.value = await api.get('/parametres');
  else if (onglet.value === 'journal') journal.value = await api.get('/journal');
}
async function enregistrer() {
  erreur.value = '';
  try { await api.put('/parametres', s.value); toast('Paramètres enregistrés'); } catch (e) { erreur.value = e.message; }
}
onMounted(charger); watch(onglet, charger);
</script>
