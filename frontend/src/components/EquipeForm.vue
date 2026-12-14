<template>
  <div class="voile" @click.self="$emit('fermer')">
    <form class="fenetre" role="dialog" aria-modal="true" style="max-width: 560px" @submit.prevent="enregistrer">
      <div class="entre"><h2>{{ f.id ? 'Modifier l\'équipe' : 'Nouvelle équipe' }}</h2><button type="button" class="btn rond" aria-label="Fermer" @click="$emit('fermer')"><Icone nom="fermer" /></button></div>
      <div class="formulaire">
        <label class="champ large">Nom de l'équipe ou de la société<input v-model="f.nom" required maxlength="120"></label>
        <label class="champ">Responsable<input v-model="f.responsable" maxlength="120"></label>
        <label class="champ">Téléphone<input v-model="f.telephone" type="tel" maxlength="40"></label>
        <label class="champ">ICE<input v-model="f.ice" maxlength="20" inputmode="numeric"></label>
        <div class="champ">Couleur
          <div class="ligne" style="gap: 6px; flex-wrap: wrap">
            <button v-for="c in COULEURS" :key="c" type="button" class="pastille-couleur" :style="{ background: c, outline: f.couleur === c ? '3px solid var(--encre)' : 'none' }" :aria-label="`Couleur ${c}`" :aria-pressed="f.couleur === c" @click="f.couleur = c"></button>
          </div></div>
        <label v-if="f.id && !f.interne" class="coche large"><input v-model="f.actif" type="checkbox">Équipe active</label>
      </div>
      <div v-if="!f.id" class="info petit">Une fiche fournisseur est créée pour l'équipe : ses situations et factures, échéances et règlements y sont suivis.</div>
      <div v-if="erreur" class="alerte">{{ erreur }}</div>
      <div class="pied-fenetre"><button type="button" class="btn" @click="$emit('fermer')">Annuler</button><button class="btn noir" :disabled="envoi">Enregistrer</button></div>
    </form>
  </div>
</template>
<script setup>
import { ref, reactive } from 'vue';
import { api } from '../api.js';
import { toast } from '../store.js';
import Icone from './Icone.vue';
const COULEURS = ['#B8892B', '#2563EB', '#0F766E', '#9333EA', '#DC2626', '#EA580C', '#0891B2', '#4D7C0F', '#DB2777', '#64748B'];
const props = defineProps({ equipe: Object });
const emit = defineEmits(['fermer', 'ok']);
const f = reactive({ nom: '', responsable: '', telephone: '', ice: '', couleur: '#2563EB', actif: true, ...props.equipe });
const erreur = ref(''), envoi = ref(false);
async function enregistrer() {
  erreur.value = ''; envoi.value = true;
  const corps = { nom: f.nom, responsable: f.responsable, telephone: f.telephone, ice: f.ice, couleur: f.couleur, actif: f.actif };
  try {
    let id = f.id;
    if (id) await api.put(`/equipes/${id}`, corps); else id = (await api.post('/equipes', corps)).id;
    toast('Équipe enregistrée'); emit('ok', id);
  } catch (e) { erreur.value = e.message; } finally { envoi.value = false; }
}
</script>
<style scoped>.pastille-couleur { width: 30px; height: 30px; border-radius: 50%; border: 2px solid #fff; cursor: pointer; outline-offset: 1px; }</style>
