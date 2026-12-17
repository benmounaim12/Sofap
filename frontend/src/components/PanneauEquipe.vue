<template>
  <section class="carte" style="display: flex; flex-direction: column; gap: 16px" aria-label="Suivi de l'équipe">
    <div v-if="!d" class="discret">{{ erreur || 'Chargement…' }}</div>
    <template v-else>
      <div class="entre" style="flex-wrap: wrap; gap: 10px">
        <div class="petit discret">
          <TagEquipe :interne="d.equipe.interne" style="margin-right: 6px" />
          <template v-if="d.equipe.responsable">Responsable : <b style="color: var(--encre)">{{ d.equipe.responsable }}</b></template>
          <template v-if="d.equipe.telephone"> · <a :href="`tel:${d.equipe.telephone}`">{{ d.equipe.telephone }}</a></template>
        </div>
        <div class="ligne" style="gap: 8px; flex-wrap: wrap">
          <RouterLink v-if="can('pointage', 'voir')" :to="`/chantiers/${chantierId}/pointage?equipe=${equipeId}`" class="btn petit"><Icone nom="pointage" :taille="16" />Pointer l'équipe</RouterLink>
          <RouterLink v-if="can('gasoil', 'ajouter')" :to="`/chantiers/${chantierId}/gasoil?nouveau=1`" class="btn petit"><Icone nom="gasoil" :taille="16" />Bon de gasoil</RouterLink>
          <RouterLink :to="`/equipes/${equipeId}`" class="btn petit">Fiche de l'équipe</RouterLink>
        </div>
      </div>

      <div class="grille g4" style="gap: 10px">
        <div class="kpi-equipe"><div class="etiquette">Présents aujourd'hui</div><div class="chiffre">{{ d.presents_aujourdhui ?? '—' }}</div><div class="discret petit">sur {{ d.ouvriers }} ouvrier(s)</div></div>
        <div class="kpi-equipe"><div class="etiquette">Tâches en cours</div><div class="chiffre">{{ d.taches.length }}</div>
          <div class="discret petit"><span v-if="enRetard" class="retard-txt">{{ enRetard }} en retard · </span>{{ d.taches_terminees }} terminée(s)</div></div>
        <div v-if="d.gasoil" class="kpi-equipe"><div class="etiquette">Gasoil du mois</div><div class="chiffre">{{ nombre(d.gasoil.litres, 0) }} L</div>
          <div class="discret petit">{{ d.gasoil.bons }} bon(s)<template v-if="d.gasoil.montant != null"> · {{ dhs(d.gasoil.montant) }}</template></div></div>
        <div v-if="d.paiements" class="kpi-equipe"><div class="etiquette">Reste à payer</div><div class="chiffre">{{ dhs(d.paiements.a_payer) }}</div>
          <div class="discret petit">facturé {{ dhs(d.paiements.facture_ttc) }} · réglé {{ dhs(d.paiements.regle) }}<span v-if="d.paiements.en_retard" class="retard-txt"> · {{ dhs(d.paiements.en_retard) }} en retard</span></div></div>
      </div>

      <div v-if="d.jours.length">
        <div class="etiquette" style="margin-bottom: 8px">Présence sur 14 jours</div>
        <div class="histo" role="img" :aria-label="`Présence des 14 derniers jours, jusqu'à ${maxJour} ouvriers`">
          <div v-for="j in jours14" :key="j.jour" class="barre-jour" :title="`${jj(j.jour)} : ${j.presents ?? 'non pointé'}`">
            <div :style="{ height: (j.presents ? Math.max(6, (j.presents / maxJour) * 100) : 0) + '%', background: d.equipe.couleur }"></div>
            <span>{{ new Date(j.jour + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'narrow' }) }}</span>
          </div>
        </div>
      </div>

      <div>
        <div class="entre" style="margin-bottom: 8px"><div class="etiquette">Tâches confiées à l'équipe</div>
          <RouterLink v-if="can('pv', 'voir')" :to="`/chantiers/${chantierId}/pv`" class="petit" style="font-weight: 600">Toutes les tâches et PV</RouterLink></div>
        <div v-if="!d.taches.length" class="discret petit">Aucune tâche en cours pour cette équipe.</div>
        <div class="taches">
          <button v-for="t in d.taches" :key="t.id" type="button" class="carte-tache" :class="{ retard: t.en_retard }" :style="{ borderLeftColor: d.equipe.couleur }" @click="$emit('tache', t.id)">
            <div class="entre" style="gap: 8px"><b>T{{ t.numero }} · {{ t.titre }}</b><span class="nb petit"><b>{{ Math.round(t.avancement) }} %</b></span></div>
            <div class="barre-avancement"><div :style="{ width: t.avancement + '%' }"></div></div>
            <div class="petit discret">{{ t.pv_numero ? `PV n° ${t.pv_numero}` : '' }}<template v-if="t.echeance"> · <span :class="{ 'retard-txt': t.en_retard }">échéance {{ jj(t.echeance) }}</span></template></div>
          </button>
        </div>
      </div>

      <div v-if="d.materiels.length">
        <div class="etiquette" style="margin-bottom: 8px">Matériel sur le chantier</div>
        <div class="ligne" style="flex-wrap: wrap; gap: 6px"><span v-for="m in d.materiels" :key="m.id" class="pastille">{{ m.designation }}<template v-if="m.reference"> · {{ m.reference }}</template></span></div>
      </div>

      <div v-if="d.achats?.length">
        <div class="entre" style="margin-bottom: 8px"><div class="etiquette">Achats faits pour l'équipe sur ce chantier</div>
          <RouterLink :to="`/equipes/${d.equipe.id}`" class="petit" style="font-weight: 600">Retenir sur une échéance</RouterLink></div>
        <div class="defile" style="border-radius: 12px"><table class="tableau" style="min-width: 480px">
          <tbody><tr v-for="a in d.achats" :key="a.type + a.id"><td class="discret">{{ jj(a.jour) }}</td><td>{{ a.libelle }}</td><td class="d nb">{{ dhs(a.montant, 2) }}</td>
            <td><span class="pastille" :class="a.retenue_id ? 'vert' : 'or'">{{ a.retenue_id ? 'retenu' : 'à retenir' }}</span></td></tr></tbody>
        </table></div>
      </div>

      <div v-if="d.paiements && (d.paiements.factures.length || d.paiements.echeances.length)">
        <div class="etiquette" style="margin-bottom: 8px">Paiements sur ce chantier</div>
        <div class="defile" style="border-radius: 12px"><table class="tableau" style="min-width: 480px">
          <tbody>
            <tr v-for="f in d.paiements.factures" :key="'f' + f.id"><td><RouterLink :to="`/factures/${f.id}`">Facture {{ f.numero || '' }}</RouterLink></td><td class="discret">{{ jj(f.date_facture) }}</td>
              <td><span class="pastille" :class="f.statut === 'validee' ? 'vert' : 'or'">{{ f.statut === 'validee' ? 'Validée' : 'À vérifier' }}</span></td><td class="d nb">{{ dhs(f.montant_ttc, 2) }}</td></tr>
            <tr v-for="e in d.paiements.echeances" :key="'e' + e.id"><td>{{ e.libelle }}</td><td :class="e.date_echeance < aujourdhui() ? 'retard-txt' : 'discret'">à payer le {{ jj(e.date_echeance) }}</td><td></td><td class="d nb">{{ dhs(e.montant, 2) }}</td></tr>
          </tbody>
        </table></div>
      </div>
    </template>
  </section>
</template>
<script setup>
import { ref, computed, onMounted, watch } from 'vue';
import { api } from '../api.js';
import { can } from '../store.js';
import { dhs, jj, nombre, aujourdhui } from '../utils.js';
import Icone from './Icone.vue';
import TagEquipe from './TagEquipe.vue';

const props = defineProps({ chantierId: String, equipeId: String });
defineEmits(['tache']);
const d = ref(null), erreur = ref('');
const enRetard = computed(() => d.value?.taches.filter((t) => t.en_retard).length || 0);
const jours14 = computed(() => {
  const parJour = new Map((d.value?.jours || []).map((j) => [String(j.jour).slice(0, 10), j.presents]));
  const out = [];
  for (let k = 13; k >= 0; k--) { const x = new Date(Date.now() - k * 86400000 - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10); out.push({ jour: x, presents: parJour.get(x) ?? null }); }
  return out;
});
const maxJour = computed(() => Math.max(1, ...jours14.value.map((j) => j.presents || 0)));
async function charger() {
  try { d.value = await api.get(`/chantiers/${props.chantierId}/equipes/${props.equipeId}/suivi`); erreur.value = ''; }
  catch (e) { erreur.value = e.message; d.value = null; }
}
onMounted(charger);
watch(() => props.equipeId, charger);
defineExpose({ charger });
</script>
<style scoped>
.kpi-equipe { padding: 12px 14px; border-radius: 14px; background: var(--fond); }
.kpi-equipe .chiffre { font-size: 26px; margin-top: 4px; }
.histo { display: flex; align-items: flex-end; gap: 6px; height: 90px; }
.barre-jour { flex: 1; height: 100%; display: flex; flex-direction: column; justify-content: flex-end; align-items: center; gap: 4px; }
.barre-jour > div { width: 100%; border-radius: 4px 4px 0 0; min-height: 0; }
.barre-jour span { font-size: 10.5px; color: var(--texte-2); }
</style>
