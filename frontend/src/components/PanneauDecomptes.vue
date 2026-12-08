<template>
  <section class="carte" style="display: flex; flex-direction: column; gap: 14px" aria-label="Décomptes">
    <div class="entre" style="flex-wrap: wrap">
      <h2>Décomptes</h2>
      <div class="ligne" style="gap: 8px; flex-wrap: wrap">
        <RouterLink :to="`/chantiers/${chantierId}/bordereau`" class="btn petit"><Icone nom="fichier" :taille="16" />Bordereau des prix</RouterLink>
        <button v-if="can('decomptes', 'ajouter') && !brouillon" class="btn or" :disabled="envoi" @click="preparer"><Icone nom="plus" />Préparer le décompte n° {{ (liste[0]?.numero || 0) + 1 }}</button>
        <RouterLink v-else-if="brouillon" :to="`/decomptes/${brouillon.id}`" class="btn or">Continuer le décompte n° {{ brouillon.numero }}</RouterLink>
      </div>
    </div>
    <div v-if="erreur" class="alerte">{{ erreur }}</div>
    <div v-if="!liste.length" class="vide" style="padding: 18px">Aucun décompte. Saisissez le bordereau des prix, puis préparez le premier décompte.</div>
    <div v-else style="overflow-x: auto"><table class="tableau" style="min-width: 600px">
      <thead><tr><th>N°</th><th>Situation au</th><th class="d">Travaux cumulés HT</th><th class="d">Ce décompte TTC</th><th>Statut</th><th></th></tr></thead>
      <tbody><tr v-for="d in liste" :key="d.id">
        <td><b>{{ d.numero }}</b></td><td>{{ jj(d.date_situation) }}</td><td class="d nb">{{ nombre(d.travaux_cumules_ht) }}</td><td class="d nb"><b>{{ nombre(d.net_a_payer_ttc) }}</b></td>
        <td><span class="pastille" :class="{ or: d.statut === 'brouillon', vert: d.statut === 'paye' }">{{ STATUTS[d.statut] }}{{ d.statut === 'envoye' ? ' le ' + jj(d.envoye_le) : d.statut === 'paye' ? ' le ' + jj(d.paye_le) : '' }}</span></td>
        <td class="d"><a :href="`/api/decomptes/${d.id}/pdf`" target="_blank" rel="noopener" class="btn lien petit">PDF</a>
          <RouterLink :to="`/decomptes/${d.id}`" class="btn lien petit" style="margin-left: 12px">Ouvrir</RouterLink></td>
      </tr></tbody>
    </table></div>
  </section>
</template>
<script setup>
import { ref, computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { api } from '../api.js';
import { can } from '../store.js';
import { jj, nombre } from '../utils.js';
import Icone from './Icone.vue';
const props = defineProps({ chantierId: String });
const router = useRouter();
const STATUTS = { brouillon: 'En préparation', envoye: 'Envoyé', paye: 'Payé' };
const liste = ref([]), erreur = ref(''), envoi = ref(false);
const brouillon = computed(() => liste.value.find((d) => d.statut === 'brouillon'));
async function charger() { try { liste.value = await api.get(`/chantiers/${props.chantierId}/decomptes`); } catch (e) { erreur.value = e.message; } }
async function preparer() {
  envoi.value = true; erreur.value = '';
  try { const r = await api.post(`/chantiers/${props.chantierId}/decomptes`, {}); router.push(`/decomptes/${r.id}`); } catch (e) { erreur.value = e.message; } finally { envoi.value = false; }
}
onMounted(charger);
</script>
