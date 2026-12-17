<template>
  <label class="champ">Rôle / métier
    <select :value="nouveau ? '__nouveau' : modelValue || ''" :disabled="disabled" @change="changer($event.target.value)">
      <option value="">— Choisir —</option>
      <option v-for="m in options" :key="m" :value="m">{{ m }}</option>
      <option v-if="!disabled" value="__nouveau">+ Nouveau rôle…</option>
    </select>
    <span v-if="nouveau" class="ligne" style="gap: 6px; margin-top: 6px">
      <input v-model="saisie" maxlength="60" placeholder="Nom du rôle" style="flex: 1" @keydown.enter.prevent="ajouter">
      <button type="button" class="btn petit noir" :disabled="!saisie.trim() || envoi" @click="ajouter">Ajouter</button>
      <button type="button" class="btn petit" @click="nouveau = false">Annuler</button>
    </span>
    <span v-if="erreur" class="petit" style="color: var(--rouge)">{{ erreur }}</span>
  </label>
</template>
<script setup>
// Liste déroulante des rôles (réglables en Paramètres) ; « + Nouveau rôle… » l'ajoute à la liste pour tous
import { ref, computed, onMounted } from 'vue';
import { api } from '../api.js';

const props = defineProps({ modelValue: String, disabled: Boolean });
const emit = defineEmits(['update:modelValue']);
const liste = ref([]), nouveau = ref(false), saisie = ref(''), envoi = ref(false), erreur = ref('');
// Un rôle déjà saisi sur l'ouvrier mais absent de la liste reste proposé
const options = computed(() => (props.modelValue && !liste.value.some((m) => m.toLowerCase() === props.modelValue.toLowerCase()) ? [...liste.value, props.modelValue] : liste.value));
async function charger() { liste.value = (await api.get('/metiers').catch(() => [])).map((m) => m.libelle); }
function changer(v) {
  erreur.value = '';
  if (v === '__nouveau') { nouveau.value = true; saisie.value = ''; return; }
  nouveau.value = false; emit('update:modelValue', v);
}
async function ajouter() {
  if (!saisie.value.trim()) return;
  envoi.value = true; erreur.value = '';
  try {
    const m = await api.post('/metiers', { libelle: saisie.value.trim() });
    await charger(); nouveau.value = false; emit('update:modelValue', m.libelle);
  } catch (e) { erreur.value = e.message; } finally { envoi.value = false; }
}
onMounted(charger);
</script>
