<template>
  <div class="page">
    <div class="titre-page">
      <div><div class="surtitre">Vision fournisseur</div><h1 style="margin-top: 6px">Fournisseurs</h1></div>
      <div class="ligne" style="gap: 8px">
        <input v-model="recherche" class="champ-recherche" placeholder="Nom, ICE" aria-label="Rechercher un fournisseur">
        <button v-if="can('fournisseurs', 'ajouter')" class="btn noir" @click="edition = { delai_paiement_jours: 60 }"><Icone nom="plus" />Fournisseur</button>
      </div>
    </div>
    <div v-if="totaux" class="grille g3" style="gap: 10px; margin-bottom: 14px">
      <div class="carte"><div class="petit discret">Factures validées (TTC)</div><b class="nb grand">{{ dhs(totaux.facture) }}</b></div>
      <div class="carte"><div class="petit discret">Reste à payer</div><b class="nb grand">{{ dhs(totaux.reste) }}</b></div>
      <div class="carte"><div class="petit discret">Échéances en retard</div><b class="nb grand" :style="{ color: totaux.en_retard ? 'var(--rouge)' : '' }">{{ dhs(totaux.en_retard) }}</b></div>
    </div>
    <div class="defile">
      <table class="tableau" style="min-width: 720px">
        <thead><tr><th>Fournisseur</th><th>ICE</th><th class="d">Factures</th><template v-if="montants"><th class="d">Facturé TTC</th><th class="d">Payé</th><th class="d">Reste à payer</th></template></tr></thead>
        <tbody>
          <tr v-for="f in filtres" :key="f.id" :style="{ cursor: 'pointer', opacity: f.actif === false ? 0.55 : 1 }" @click="$router.push('/fournisseurs/' + f.id)">
            <td><b>{{ f.nom }}</b><div class="petit discret">{{ [f.ville, f.telephone].filter(Boolean).join(' · ') }}</div></td><td class="discret">{{ f.ice || '—' }}</td><td class="d nb">{{ f.nb_factures }}</td>
            <template v-if="montants"><td class="d nb">{{ dhs(f.compte?.facture) }}</td><td class="d nb">{{ dhs(f.compte?.paye) }}</td>
              <td class="d nb"><b :style="{ color: f.compte?.en_retard > 0 ? 'var(--rouge)' : '' }">{{ dhs(f.compte?.reste) }}</b></td></template>
          </tr>
          <tr v-if="charge && !filtres.length"><td colspan="6" class="vide">Aucun fournisseur.</td></tr>
        </tbody>
      </table>
    </div>
    <FournisseurForm v-if="edition" :fournisseur="edition" @fermer="edition = null" @ok="(id) => { edition = null; $router.push('/fournisseurs/' + id); }" />
  </div>
</template>
<script setup>
import { ref, computed, onMounted } from 'vue';
import { api } from '../api.js';
import { can } from '../store.js';
import { dhs } from '../utils.js';
import Icone from '../components/Icone.vue';
import FournisseurForm from '../components/FournisseurForm.vue';
const liste = ref([]), charge = ref(false), recherche = ref(''), edition = ref(null);
const montants = computed(() => liste.value.some((f) => f.compte));
const filtres = computed(() => liste.value.filter((f) => !recherche.value || [f.nom, f.ice].some((x) => (x || '').toLowerCase().includes(recherche.value.toLowerCase()))));
const totaux = computed(() => (montants.value ? ['facture', 'reste', 'en_retard'].reduce((t, k) => ({ ...t, [k]: liste.value.reduce((s, f) => s + Number(f.compte?.[k] || 0), 0) }), {}) : null));
onMounted(async () => { liste.value = await api.get('/fournisseurs-comptes').catch(() => []); charge.value = true; });
</script>
