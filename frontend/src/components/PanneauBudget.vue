<template>
  <section class="carte" style="display: flex; flex-direction: column; gap: 14px" aria-label="Budget par poste">
    <div class="entre" style="flex-wrap: wrap">
      <h2>Budget par poste</h2>
      <div class="ligne" style="gap: 8px">
        <RouterLink v-if="can('depot', 'ajouter')" :to="`/depot?demande=${chantierId}`" class="btn petit"><Icone nom="depot" :taille="16" />Demander au dépôt</RouterLink>
        <button v-if="montants && can('budget', 'ajouter') && !edition" class="btn petit" @click="edition = true"><Icone nom="crayon" :taille="16" />Régler le budget</button>
      </div>
    </div>
    <div v-if="d && montants" class="grille g3" style="gap: 10px">
      <div class="carte" style="padding: 12px 14px; background: var(--fond); border: 0"><div class="petit">Budget HT</div><b class="nb">{{ dhs(d.budget_ht) }}</b></div>
      <div class="carte" style="padding: 12px 14px; background: var(--fond); border: 0"><div class="petit">Dépensé HT</div><b class="nb">{{ dhs(totalDepense) }}</b></div>
      <div class="carte noire" style="padding: 12px 14px"><div class="petit" style="color: #CFC8BA">Consommé / avancement</div><b class="nb" style="color: var(--or-2)">{{ pct(totalDepense, d.budget_ht) }} / {{ Math.round(d.avancement) }} %</b></div>
    </div>
    <div v-if="d" style="overflow-x: auto">
      <table class="tableau" style="min-width: 560px">
        <thead><tr><th>Poste</th><th v-if="montants" class="d">Budget HT</th><th v-if="montants" class="d">Dépensé HT</th><th style="width: 34%">Consommé</th></tr></thead>
        <tbody>
          <tr v-for="p in postes" :key="p.id || p.libelle">
            <td><input v-if="edition && !p.id" v-model="p.libelle" placeholder="Nouveau poste" aria-label="Nom du poste" class="saisie"><b v-else>{{ p.libelle }}</b></td>
            <td v-if="montants" class="d"><input v-if="edition" v-model.number="p.montant_ht" type="number" min="0" step="1000" class="saisie d" :aria-label="'Budget ' + p.libelle"><span v-else class="nb">{{ nombre(p.montant_ht, 0) }}</span></td>
            <td v-if="montants" class="d nb">{{ nombre(p.depense || 0, 0) }}</td>
            <td><div class="ligne" style="gap: 8px"><div class="jauge" :class="{ rouge: p.consomme > 100 }" style="flex: 1; margin: 0"><div :style="{ width: Math.min(100, p.consomme || 0) + '%' }"></div></div><span class="petit nb" style="width: 48px; text-align: right">{{ p.consomme == null ? '—' : Math.round(p.consomme) + ' %' }}</span></div></td>
          </tr>
        </tbody>
      </table>
    </div>
    <div v-if="edition" class="pied-fenetre">
      <button type="button" class="btn lien" style="margin-right: auto" @click="postes.push({ libelle: '', montant_ht: 0 })">+ Ajouter un poste</button>
      <button type="button" class="btn" @click="edition = false; charger()">Annuler</button><button class="btn noir" @click="enregistrer">Enregistrer le budget</button>
    </div>
    <div v-if="erreur" class="alerte">{{ erreur }}</div>
  </section>
</template>
<script setup>
import { ref, computed, onMounted } from 'vue';
import { api } from '../api.js';
import { can, toast } from '../store.js';
import { dhs, nombre } from '../utils.js';
import Icone from './Icone.vue';
const props = defineProps({ chantierId: String });
const emit = defineEmits(['change']);
const d = ref(null), postes = ref([]), edition = ref(false), erreur = ref('');
const montants = computed(() => can('budget', 'montants'));
const totalDepense = computed(() => postes.value.reduce((s, p) => s + (p.depense || 0), 0));
const pct = (a, b) => (b > 0 ? Math.round((a / b) * 100) + ' %' : '—');
async function charger() { try { d.value = await api.get(`/chantiers/${props.chantierId}/budget`); postes.value = d.value.postes.map((p) => ({ ...p })); } catch (e) { erreur.value = e.message; } }
async function enregistrer() {
  erreur.value = '';
  try { await api.put(`/chantiers/${props.chantierId}/budget`, { postes: postes.value.map((p) => ({ id: p.id, libelle: p.libelle, montant_ht: p.montant_ht || 0 })) }); edition.value = false; toast('Budget enregistré'); await charger(); emit('change'); }
  catch (e) { erreur.value = e.message; }
}
onMounted(charger);
</script>
<style scoped>.saisie { height: 36px; border: 1px solid var(--trait-fort); border-radius: 8px; padding: 0 8px; width: 100%; max-width: 160px; } .saisie.d { text-align: right; }</style>
