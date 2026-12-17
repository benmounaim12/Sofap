<template>
  <section class="carte" style="display: flex; flex-direction: column; gap: 14px" aria-label="Bons de gasoil">
    <div class="entre"><h2>Bons de gasoil</h2><button v-if="can('gasoil', 'ajouter') && !ouvert" class="btn or" @click="ouvert = true"><Icone nom="plus" />Nouveau bon</button></div>
    <form v-if="ouvert" class="formulaire" @submit.prevent="envoyer">
      <label v-if="d?.equipes?.length > 1" class="champ">Équipe<select v-model="f.equipe_id" required><option v-for="e in d.equipes" :key="e.id" :value="e.id">{{ e.nom }}</option></select></label>
      <label class="champ">Engin ou véhicule<input v-model="f.engin" list="engins" required maxlength="80" placeholder="Pelle, chargeuse, camion…"></label>
      <datalist id="engins"><option v-for="e in d?.engins || []" :key="e" :value="e" /></datalist>
      <label class="champ">Date<input v-model="f.jour" type="date" :max="aujourdhui()" required></label>
      <label class="champ">Litres<input v-model="f.litres" type="number" min="1" step="0.5" required inputmode="decimal"></label>
      <label v-if="can('gasoil', 'montants')" class="champ">Montant TTC (Dhs)<input v-model="f.montant" type="number" min="0" step="0.01" inputmode="decimal"></label>
      <label class="champ">Compteur (heures ou km)<input v-model="f.compteur" maxlength="40" placeholder="ex. 4 812 h"></label>
      <label class="champ">Station<input v-model="f.station" maxlength="80"></label>
      <label v-if="postes.length" class="champ">Poste du budget<select v-model="f.poste_id"><option v-for="p in postes" :key="p.id" :value="p.id">{{ p.libelle }}</option></select></label>
      <label class="champ large">Photo du bon ou du ticket
        <input type="file" accept="image/*,application/pdf" capture="environment" style="padding-top: 10px" @change="(e) => (photo = e.target.files[0] || null)"></label>
      <div v-if="erreur" class="alerte large">{{ erreur }}</div>
      <div class="large pied-fenetre"><button type="button" class="btn" @click="ouvert = false">Annuler</button><button class="btn noir" :disabled="envoi">{{ envoi ? 'Envoi…' : 'Enregistrer le bon' }}</button></div>
    </form>
    <div v-if="d?.mois?.length">
      <div class="etiquette" style="margin-bottom: 8px">Ce mois-ci</div>
      <div class="grille g3" style="gap: 10px">
        <div v-for="m in d.mois" :key="m.engin" class="carte" style="padding: 12px 14px; background: var(--fond); border: 0">
          <b>{{ m.engin }}</b><div class="petit discret">{{ nombre(m.litres, 0) }} L · {{ m.bons }} bon(s)<template v-if="m.montant != null"> · {{ dhs(m.montant) }}</template></div></div>
      </div>
    </div>
    <details v-if="d?.bons?.length" class="repli"><summary>Tous les bons ({{ d.bons.length }})</summary>
      <div class="defile" style="margin-top: 10px; border-radius: 12px"><table class="tableau" style="min-width: 560px">
        <thead><tr><th>Date</th><th v-if="d.equipes?.length > 1">Équipe</th><th>Engin</th><th class="d">Litres</th><th v-if="can('gasoil', 'montants')" class="d">Montant</th><th>Compteur</th><th>Par</th><th></th></tr></thead>
        <tbody><tr v-for="b in d.bons" :key="b.id" :style="b.annule_le ? 'opacity: .5; text-decoration: line-through' : ''">
          <td>{{ jj(b.jour) }}</td><td v-if="d.equipes?.length > 1"><span class="point-equipe" :style="{ background: b.equipe_couleur }"></span>{{ b.equipe_nom }}</td><td>{{ b.engin }}</td><td class="d nb">{{ nombre(b.litres, 0) }}</td><td v-if="can('gasoil', 'montants')" class="d nb">{{ nombre(b.montant) }}</td>
          <td>{{ b.compteur || '' }}</td><td class="discret">{{ b.auteur_nom }}</td>
          <td class="d"><button v-if="!b.annule_le && can('gasoil', 'supprimer')" class="btn lien petit" @click="annuler(b)">Annuler</button></td></tr></tbody>
      </table></div>
    </details>
  </section>
</template>
<script setup>
import { ref, reactive, onMounted } from 'vue';
import { api } from '../api.js';
import { can, toast, confirmDialog } from '../store.js';
import { dhs, jj, nombre, aujourdhui } from '../utils.js';
import { compresser } from '../images.js';
import Icone from './Icone.vue';
const props = defineProps({ chantierId: String, ouvrir: Boolean });
const emit = defineEmits(['change']);
const d = ref(null), ouvert = ref(props.ouvrir), envoi = ref(false), erreur = ref(''), photo = ref(null);
const f = reactive({ engin: '', jour: aujourdhui(), litres: '', montant: '', compteur: '', station: '', equipe_id: '', poste_id: '' });
// Poste du budget : « Gasoil et engins » par défaut, modifiable à chaque bon
const postes = ref([]);
async function chargerPostes() {
  postes.value = (await api.get(`/chantiers/${props.chantierId}/postes`).catch(() => [])).filter((p) => !['main_oeuvre', 'depot'].includes(p.code));
  if (!f.poste_id) f.poste_id = postes.value.find((p) => p.code === 'gasoil')?.id || '';
}
async function charger() {
  d.value = await api.get(`/chantiers/${props.chantierId}/gasoil`).catch(() => null);
  if (d.value && !f.equipe_id) f.equipe_id = d.value.equipes?.[0]?.id || '';
  if (!postes.value.length) await chargerPostes();
}
async function envoyer() {
  erreur.value = ''; envoi.value = true;
  const fd = new FormData();
  for (const [k, v] of Object.entries(f)) if (v !== '') fd.append(k, v);
  if (photo.value) { const p = await compresser(photo.value); fd.append('fichiers', p, p.name); }
  try {
    await api.envoyer(`/chantiers/${props.chantierId}/gasoil`, fd);
    Object.assign(f, { engin: '', litres: '', montant: '', compteur: '', station: '', jour: aujourdhui(), equipe_id: f.equipe_id, poste_id: f.poste_id }); photo.value = null; ouvert.value = false;
    toast('Bon de gasoil enregistré'); await charger(); emit('change');
  } catch (e) { erreur.value = e.message; } finally { envoi.value = false; }
}
async function annuler(b) {
  if (!(await confirmDialog(`Annuler le bon de ${b.litres} L (${b.engin}) du ${jj(b.jour)} ?`, 'Annuler le bon'))) return;
  try { await api.del(`/gasoil/${b.id}`); await charger(); emit('change'); } catch (e) { toast(e.message); }
}
onMounted(charger);
</script>
<style scoped>.repli summary { cursor: pointer; font-weight: 600; }</style>
