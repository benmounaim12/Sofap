<template>
  <div class="page">
    <div class="titre-page" style="align-items: center">
      <div class="ligne"><RouterLink :to="`/chantiers/${id}/decomptes`" class="btn rond" aria-label="Retour au chantier"><Icone nom="retour" /></RouterLink>
        <div><div class="surtitre">{{ chantier?.nom }}</div><h1 style="font-size: 26px; margin-top: 2px">Bordereau des prix du marché</h1></div></div>
      <div v-if="modifiable" class="ligne" style="gap: 8px; flex-wrap: wrap">
        <button class="btn" @click="collage = ''">Coller depuis Excel</button>
        <button class="btn noir" :disabled="envoi" @click="enregistrer">Enregistrer</button>
      </div>
    </div>
    <div v-if="erreur" class="alerte" style="margin-bottom: 12px">{{ erreur }}</div>
    <div class="defile">
      <table class="tableau" style="min-width: 920px">
        <thead><tr><th style="width: 150px">Chapitre</th><th style="width: 70px">N°</th><th>Désignation</th><th style="width: 70px">Unité</th><th class="d" style="width: 110px">Quantité</th><th class="d" style="width: 120px">P.U. HT</th><th class="d" style="width: 130px">Total HT</th><th class="d" style="width: 90px">Réalisé</th><th v-if="modifiable" style="width: 40px"></th></tr></thead>
        <tbody>
          <tr v-for="(p, i) in prix" :key="p.id || 'n' + i">
            <td><input v-model="p.chapitre" :disabled="!modifiable" aria-label="Chapitre"></td>
            <td><input v-model="p.numero" :disabled="!modifiable" aria-label="Numéro"></td>
            <td><input v-model="p.designation" :disabled="!modifiable" aria-label="Désignation"></td>
            <td><input v-model="p.unite" :disabled="!modifiable" aria-label="Unité"></td>
            <td><input v-model.number="p.quantite_marche" type="number" min="0" step="any" class="d" :disabled="!modifiable" aria-label="Quantité du marché"></td>
            <td><input v-model.number="p.prix_unitaire_ht" type="number" min="0" step="0.01" class="d" :disabled="!modifiable || p.utilise" :title="p.utilise ? 'Prix déjà décompté' : ''" aria-label="Prix unitaire"></td>
            <td class="d nb">{{ nombre((p.quantite_marche || 0) * (p.prix_unitaire_ht || 0)) }}</td>
            <td class="d nb discret">{{ p.realise ? Math.round((p.realise / (p.quantite_marche || 1)) * 100) + ' %' : '' }}</td>
            <td v-if="modifiable"><button v-if="!p.utilise" class="btn lien" aria-label="Supprimer la ligne" @click="prix.splice(i, 1)"><Icone nom="fermer" :taille="16" /></button></td>
          </tr>
        </tbody>
        <tfoot><tr><td colspan="6"><button v-if="modifiable" class="btn lien petit" @click="prix.push({ chapitre: prix[prix.length - 1]?.chapitre || '', numero: '', designation: '', unite: 'u', quantite_marche: 0, prix_unitaire_ht: 0 })">+ Ajouter un prix</button></td>
          <td class="d nb"><b>{{ nombre(total) }}</b></td><td colspan="2"></td></tr></tfoot>
      </table>
    </div>
    <div v-if="collage !== null" class="voile" @click.self="collage = null">
      <div class="fenetre large" role="dialog" aria-modal="true">
        <h2>Coller depuis Excel</h2>
        <p class="discret" style="margin: 0">Copiez dans Excel les colonnes <b>N°, Désignation, Unité, Quantité, Prix unitaire HT</b> puis collez-les ici. Une ligne avec une désignation seule devient un chapitre.</p>
        <textarea v-model="collage" rows="12" style="width: 100%; border: 1px solid var(--trait-fort); border-radius: 10px; padding: 10px; font-family: monospace; font-size: 12px" aria-label="Lignes copiées depuis Excel"></textarea>
        <div class="discret petit">{{ lignesCollees.length }} prix reconnus.</div>
        <div class="pied-fenetre"><button class="btn" @click="collage = null">Annuler</button><button class="btn noir" :disabled="!lignesCollees.length" @click="ajouterCollage">Ajouter au bordereau</button></div>
      </div>
    </div>
  </div>
</template>
<script setup>
import { ref, computed, onMounted } from 'vue';
import { api } from '../api.js';
import { state, can, toast } from '../store.js';
import { nombre } from '../utils.js';
import Icone from '../components/Icone.vue';
const props = defineProps({ id: String });
const prix = ref([]), erreur = ref(''), envoi = ref(false), collage = ref(null);
const chantier = computed(() => state.me.chantiers.find((c) => c.id === props.id));
const modifiable = computed(() => can('decomptes', 'ajouter') && can('decomptes', 'montants'));
const total = computed(() => prix.value.reduce((s, p) => s + (p.quantite_marche || 0) * (p.prix_unitaire_ht || 0), 0));
const nb = (s) => { const t = String(s || '').replace(/[\s  ]/g, ''); const v = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t); return Number.isFinite(v) ? v : 0; };
const lignesCollees = computed(() => {
  if (!collage.value) return [];
  let chapitre = ''; const out = [];
  for (const brut of collage.value.split(/\r?\n/)) {
    const c = brut.split('\t').map((x) => x.trim());
    if (!c.some(Boolean)) continue;
    if (c.filter(Boolean).length === 1) { chapitre = c.find(Boolean); continue; }
    const [numero, designation, unite, qte, pu] = c.length >= 5 ? c : ['', ...c];
    if (!designation) continue;
    out.push({ chapitre, numero, designation, unite: unite || 'u', quantite_marche: nb(qte), prix_unitaire_ht: nb(pu) });
  }
  return out;
});
function ajouterCollage() { prix.value.push(...lignesCollees.value); collage.value = null; toast('Lignes ajoutées : pensez à enregistrer'); }
async function charger() { try { prix.value = (await api.get(`/chantiers/${props.id}/bordereau`)).prix; } catch (e) { erreur.value = e.message; } }
async function enregistrer() {
  erreur.value = ''; envoi.value = true;
  try { await api.put(`/chantiers/${props.id}/bordereau`, { prix: prix.value }); toast('Bordereau enregistré'); await charger(); } catch (e) { erreur.value = e.message; } finally { envoi.value = false; }
}
onMounted(charger);
</script>
<style scoped>
td input { width: 100%; height: 36px; border: 1px solid var(--trait); border-radius: 8px; padding: 0 8px; background: var(--carte); }
td input.d { text-align: right; }
td input:disabled { background: transparent; border-color: transparent; color: var(--encre); }
</style>
