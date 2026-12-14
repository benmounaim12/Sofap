<template>
  <form class="composeur" @submit.prevent="envoyer">
    <textarea ref="zone" v-model="texte" :placeholder="placeholder" rows="2" aria-label="Message" @input="ajuster" @keydown.ctrl.enter="envoyer"></textarea>
    <div v-if="pieces.length" class="attente">
      <div v-for="(p, i) in pieces" :key="i" class="piece">
        <img v-if="p.apercu" :src="p.apercu" alt="">
        <span v-else style="display: flex; flex-direction: column; align-items: center; gap: 2px"><Icone :nom="p.file.type.startsWith('video/') ? 'travaux' : 'fichier'" :taille="18" />{{ p.file.name.slice(0, 14) }}</span>
        <button type="button" :aria-label="'Retirer ' + p.file.name" @click="retirer(i)"><Icone nom="fermer" :taille="12" /></button>
      </div>
    </div>
    <div v-if="progression != null" class="progression" role="progressbar" :aria-valuenow="progression" aria-valuemin="0" aria-valuemax="100"><div :style="{ width: progression + '%' }"></div></div>
    <div v-if="erreur" class="alerte" role="alert">{{ erreur }}</div>
    <div class="actions">
      <label v-if="!salonFixe" class="sr" for="salon-envoi">Salon</label>
      <select v-if="!salonFixe" id="salon-envoi" v-model="salon" required>
        <option value="" disabled>Salon…</option>
        <option v-for="s in salons" :key="s.code" :value="s.code">{{ s.libelle }}</option>
      </select>
      <label class="btn rond" title="Prendre une photo ou une vidéo" aria-label="Prendre une photo ou une vidéo">
        <Icone nom="photo" /><input type="file" accept="image/*,video/*" capture="environment" class="sr" @change="ajouter">
      </label>
      <label class="btn rond" title="Joindre des fichiers" aria-label="Joindre des fichiers">
        <Icone nom="trombone" /><input type="file" multiple accept="image/*,video/*,application/pdf,.doc,.docx,.xls,.xlsx,.dwg" class="sr" @change="ajouter">
      </label>
      <span class="discret petit" style="flex: 1">{{ pieces.length ? pieces.length + ' fichier(s)' : '' }}</span>
      <button class="btn noir" :disabled="envoi || prepa > 0 || (!texte.trim() && !pieces.length)"><Icone nom="envoyer" />{{ envoi ? 'Envoi…' : prepa ? 'Préparation…' : 'Envoyer' }}</button>
    </div>
  </form>
</template>
<script setup>
import { ref, computed, watch } from 'vue';
import { api } from '../api.js';
import { compresser } from '../images.js';
import Icone from './Icone.vue';

const props = defineProps({ chantierId: String, salons: Array, salonFixe: String, equipeId: String });
const emit = defineEmits(['envoye']);
const texte = ref(''), pieces = ref([]), prepa = ref(0), envoi = ref(false), erreur = ref(''), progression = ref(null), zone = ref(null);
const salon = ref(props.salonFixe || '');
watch(() => props.salonFixe, (v) => { salon.value = v || ''; });
const placeholder = computed(() => (props.salonFixe ? `Écrire dans ${props.salons.find((s) => s.code === props.salonFixe)?.libelle || 'ce salon'}, joindre une photo, une vidéo ou un PDF…` : 'Écrire dans le fil, joindre une photo, une vidéo ou un PDF…'));
function ajuster() { const z = zone.value; if (z) { z.style.height = 'auto'; z.style.height = Math.min(200, z.scrollHeight) + 'px'; } }
async function ajouter(e) {
  const fichiers = [...e.target.files]; e.target.value = '';
  prepa.value++;
  try { for (const f of fichiers) {
    if (pieces.value.length >= 12) { erreur.value = '12 fichiers au maximum par envoi.'; break; }
    const file = await compresser(f);
    pieces.value.push({ file, apercu: /^image\/(jpeg|png|webp|gif)/.test(file.type) ? URL.createObjectURL(file) : null });
  } } finally { prepa.value--; }
}
function retirer(i) { const p = pieces.value[i]; if (p.apercu) URL.revokeObjectURL(p.apercu); pieces.value.splice(i, 1); }
async function envoyer() {
  erreur.value = '';
  if (prepa.value) return;
  if (!salon.value) { erreur.value = 'Choisissez le salon.'; return; }
  if (!texte.value.trim() && !pieces.value.length) return;
  const fd = new FormData();
  fd.append('salon', salon.value); fd.append('texte', texte.value);
  if (props.equipeId) fd.append('equipe_id', props.equipeId);
  for (const p of pieces.value) fd.append('fichiers', p.file, p.file.name);
  envoi.value = true; progression.value = pieces.value.length ? 0 : null;
  try {
    const m = await api.envoyer(`/chantiers/${props.chantierId}/messages`, fd, (p) => { progression.value = p; });
    pieces.value.forEach((p) => p.apercu && URL.revokeObjectURL(p.apercu));
    texte.value = ''; pieces.value = []; ajuster();
    emit('envoye', m);
  } catch (e) { erreur.value = e.message; } finally { envoi.value = false; progression.value = null; }
}
</script>
