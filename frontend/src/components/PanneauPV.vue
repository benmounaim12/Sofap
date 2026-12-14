<template>
  <section class="carte" style="display: flex; flex-direction: column; gap: 18px" aria-label="PV de réunion et tâches">
    <div v-if="!d" class="discret">{{ erreur || 'Chargement…' }}</div>
    <template v-else>
      <div class="entre" style="flex-wrap: wrap; gap: 10px">
        <div>
          <h2>Tâches en cours</h2>
          <div class="discret petit">{{ d.taches_ouvertes }} tâche(s) ouverte(s)<span v-if="d.taches_retard" class="retard-txt"> · {{ d.taches_retard }} en retard</span>. Touchez une tâche pour voir son suivi en photos.</div>
        </div>
        <button v-if="d.peut_creer" type="button" class="btn or" :disabled="creation" @click="nouveauPV"><Icone nom="plus" />Nouveau PV de réunion</button>
      </div>

      <div class="bascules" role="group" aria-label="Filtrer les tâches">
        <button type="button" class="bascule" :class="{ actif: !filtreEquipe }" @click="filtreEquipe = ''">Toutes les équipes</button>
        <button v-for="e in equipesFiltre" :key="e.id" type="button" class="bascule" :class="{ actif: filtreEquipe === e.id }" @click="filtreEquipe = e.id">
          <span class="point-equipe" :style="{ background: e.couleur }"></span>{{ e.nom }}</button>
        <label class="coche petit" style="margin-left: auto; min-height: 40px"><input v-model="toutes" type="checkbox">Afficher les tâches terminées</label>
      </div>
      <div v-if="!tachesFiltrees.length" class="vide" style="padding: 18px">Aucune tâche{{ toutes ? '' : ' en cours' }}{{ filtreEquipe ? ' pour cette équipe' : '' }}.</div>
      <div class="taches">
        <button v-for="t in tachesFiltrees" :key="t.id" type="button" class="carte-tache" :class="{ retard: t.en_retard }"
          :style="{ borderLeftColor: t.equipe_couleur || 'var(--trait-fort)', opacity: ['terminee', 'annulee'].includes(t.statut) ? 0.7 : 1 }" @click="$emit('tache', t.id)">
          <div class="entre" style="gap: 8px; align-items: flex-start"><b>T{{ t.numero }} · {{ t.titre }}</b>
            <span class="pastille" :class="{ vert: t.statut === 'terminee', rouge: t.statut === 'annulee', or: t.statut === 'en_cours' }" style="flex: none">{{ STATUTS_TACHE[t.statut] }}</span></div>
          <div class="ligne" style="gap: 10px"><div class="barre-avancement" :class="{ fini: t.statut === 'terminee' }" style="flex: 1"><div :style="{ width: t.avancement + '%' }"></div></div><b class="nb petit">{{ Math.round(t.avancement) }} %</b></div>
          <div class="ligne petit discret" style="gap: 8px; flex-wrap: wrap">
            <span v-if="t.equipe_nom" class="pastille-equipe" style="padding: 2px 8px"><span class="point-equipe" :style="{ background: t.equipe_couleur, margin: 0 }"></span>{{ t.equipe_nom }}</span>
            <span v-if="t.echeance" :class="{ 'retard-txt': t.en_retard }">échéance {{ jj(t.echeance) }}</span>
            <span v-if="t.nb_photos" style="margin-left: auto"><Icone nom="photo" :taille="14" /> {{ t.nb_photos }}</span>
          </div>
        </button>
      </div>

      <div>
        <div class="etiquette" style="margin-bottom: 8px">PV de réunion</div>
        <div v-if="!d.reunions.length" class="discret petit">Aucun PV pour le moment.</div>
        <div v-else class="defile" style="border-radius: 12px"><table class="tableau" style="min-width: 560px">
          <thead><tr><th>N°</th><th>Date</th><th>Objet</th><th class="d">Présents</th><th class="d">Tâches</th><th>État</th><th></th></tr></thead>
          <tbody><tr v-for="r in d.reunions" :key="r.id">
            <td><b>PV {{ r.numero }}</b></td><td class="nb">{{ jj(r.date_reunion) }}</td><td>{{ r.objet || '—' }}</td><td class="d nb">{{ r.nb_presents }}</td>
            <td class="d nb">{{ r.nb_taches }} <span class="discret">+ {{ r.nb_reprises }} reprise(s)</span></td>
            <td><span class="pastille" :class="r.statut === 'diffuse' ? 'vert' : 'or'">{{ r.statut === 'diffuse' ? 'Diffusé' : 'En rédaction' }}</span></td>
            <td class="d"><div class="ligne" style="gap: 6px; justify-content: flex-end"><RouterLink :to="`/pv/${r.id}`" class="btn petit">Ouvrir</RouterLink>
              <a :href="`/api/reunions/${r.id}/pdf`" target="_blank" rel="noopener" class="btn petit" :aria-label="`PDF du PV ${r.numero}`"><Icone nom="telecharger" :taille="16" /></a></div></td>
          </tr></tbody>
        </table></div>
      </div>
    </template>
  </section>
</template>
<script setup>
import { ref, computed, onMounted, watch } from 'vue';
import { useRouter } from 'vue-router';
import { api, qs } from '../api.js';
import { state, toast } from '../store.js';
import { jj, aujourdhui } from '../utils.js';
import Icone from './Icone.vue';

const STATUTS_TACHE = { a_faire: 'À faire', en_cours: 'En cours', terminee: 'Terminée', annulee: 'Annulée' };
const props = defineProps({ chantierId: String, equipes: Array });
defineEmits(['tache']);
const router = useRouter();
const d = ref(null), taches = ref([]), erreur = ref(''), filtreEquipe = ref(''), toutes = ref(false), creation = ref(false);
const equipesFiltre = computed(() => (state.me.equipeRestreinte ? [] : props.equipes.filter((e) => taches.value.some((t) => t.equipe_id === e.id))));
const tachesFiltrees = computed(() => taches.value.filter((t) => !filtreEquipe.value || t.equipe_id === filtreEquipe.value));
async function charger() {
  try {
    [d.value, taches.value] = await Promise.all([api.get(`/chantiers/${props.chantierId}/reunions`), api.get(`/chantiers/${props.chantierId}/taches` + qs({ filtre: toutes.value ? 'toutes' : '' }))]);
    erreur.value = '';
  } catch (e) { erreur.value = e.message; }
}
async function nouveauPV() {
  creation.value = true;
  try { const r = await api.post(`/chantiers/${props.chantierId}/reunions`, { date_reunion: aujourdhui() }); router.push(`/pv/${r.id}`); }
  catch (e) { toast(e.message); } finally { creation.value = false; }
}
onMounted(charger);
watch(toutes, charger);
defineExpose({ charger });
</script>
