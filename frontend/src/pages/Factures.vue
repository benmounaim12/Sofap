<template>
  <div class="page">
    <div class="titre-page">
      <div><div class="surtitre">Fournisseurs</div><h1 style="margin-top: 6px">Factures</h1></div>
      <div class="ligne" style="gap: 8px; flex-wrap: wrap">
        <div class="bascules"><button v-for="o in ONGLETS" :key="o.code" type="button" class="bascule" :class="{ actif: statut === o.code }" @click="statut = o.code">{{ o.libelle }}<span v-if="o.code === 'a_verifier' && nbAVerifier" class="compteur" style="background: var(--or-1)">{{ nbAVerifier }}</span></button></div>
        <RouterLink v-if="can('factures', 'ajouter')" to="/factures/nouvelle" class="btn noir"><Icone nom="photo" />Photo d'une facture</RouterLink>
      </div>
    </div>
    <div v-if="!liste.length && charge" class="vide carte">Aucune facture {{ ONGLETS.find((o) => o.code === statut).libelle.toLowerCase() }}.</div>
    <div v-else class="defile">
      <table class="tableau" style="min-width: 860px">
        <thead><tr><th></th><th>Fournisseur</th><th>N°</th><th>Date</th><th>Chantier</th><th>Poste</th><th v-if="montants" class="d">TTC</th><th>Envoyée par</th><th></th></tr></thead>
        <tbody>
          <tr v-for="f in liste" :key="f.id" style="cursor: pointer" @click="$router.push(`/factures/${f.id}`)">
            <td style="width: 56px"><span class="vign"><img v-if="f.fichier_type?.startsWith('image/') && !/heic|heif/.test(f.fichier_type)" :src="`/api/fichiers/${f.fichier_id}`" alt="" loading="lazy"><Icone v-else nom="fichier" /></span></td>
            <td><b>{{ f.fournisseur_nom || 'À identifier' }}</b></td><td>{{ f.numero || '—' }}</td><td>{{ jj(f.date_facture) || '—' }}</td>
            <td>{{ f.chantier_nom }}</td><td class="discret">{{ f.destination === 'depot' ? 'Dépôt central' : f.poste || '—' }}</td>
            <td v-if="montants" class="d nb"><b>{{ f.montant_ttc != null ? nombre(f.montant_ttc) : '—' }}</b></td>
            <td class="discret petit">{{ f.auteur_nom }}<br>{{ depuis(f.cree_le) }}</td>
            <td class="d"><span class="pastille" :class="{ or: f.statut === 'a_verifier', vert: f.statut === 'validee', rouge: f.statut === 'rejetee' }">{{ STATUTS[f.statut] }}</span></td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
<script setup>
import { ref, computed, watch, onMounted } from 'vue';
import { api, qs } from '../api.js';
import { can } from '../store.js';
import { jj, nombre, depuis } from '../utils.js';
import Icone from '../components/Icone.vue';
const ONGLETS = [{ code: 'a_verifier', libelle: 'À vérifier' }, { code: 'validee', libelle: 'Validées' }, { code: 'rejetee', libelle: 'Rejetées' }, { code: '', libelle: 'Toutes' }];
const STATUTS = { lecture: 'Lecture…', a_verifier: 'À vérifier', validee: 'Validée', rejetee: 'Rejetée' };
const statut = ref('a_verifier'), liste = ref([]), charge = ref(false), nbAVerifier = ref(0);
let premier = true;
const montants = computed(() => can('factures', 'montants'));
async function charger() {
  liste.value = await api.get('/factures' + qs({ statut: statut.value })).catch(() => []); charge.value = true;
  nbAVerifier.value = statut.value === 'a_verifier' ? liste.value.length : (await api.get('/factures?statut=a_verifier').catch(() => [])).length;
  if (premier && statut.value === 'a_verifier' && !liste.value.length) statut.value = 'validee';
  premier = false;
}
onMounted(charger); watch(statut, charger);
</script>
<style scoped>.vign { width: 44px; height: 44px; border-radius: 8px; background: var(--fond); display: flex; align-items: center; justify-content: center; overflow: hidden; color: var(--texte-2); } .vign img { width: 100%; height: 100%; object-fit: cover; }</style>
