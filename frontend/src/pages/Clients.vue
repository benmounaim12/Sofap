<template>
  <div class="page">
    <div class="titre-page">
      <div><div class="surtitre">Vision client</div><h1 style="margin-top: 6px">Clients</h1></div>
      <div class="ligne" style="gap: 8px">
        <input v-model="recherche" class="champ-recherche" placeholder="Nom, ICE, code" aria-label="Rechercher un client">
        <button v-if="can('clients', 'ajouter')" class="btn noir" @click="edition = { type: 'prive', delai_paiement_jours: 60 }"><Icone nom="plus" />Client</button>
      </div>
    </div>
    <div v-if="totaux" class="grille g3" style="gap: 10px; margin-bottom: 14px">
      <div class="carte"><div class="petit discret">Décomptes envoyés (TTC)</div><b class="nb grand">{{ dhs(totaux.facture) }}</b></div>
      <div class="carte"><div class="petit discret">Reste à encaisser</div><b class="nb grand">{{ dhs(totaux.reste) }}</b><div v-if="totaux.echu" class="petit" style="color: var(--rouge)">dont {{ dhs(totaux.echu) }} échus</div></div>
      <div class="carte"><div class="petit discret">Retenues de garantie</div><b class="nb grand">{{ dhs(totaux.retenue) }}</b></div>
    </div>
    <div v-if="!liste.length && charge" class="vide carte">Aucun client.</div>
    <div v-else class="defile">
      <table class="tableau" style="min-width: 760px">
        <thead><tr><th>Code</th><th>Client</th><th>Type</th><th class="d">Projets</th><th class="d">Chantiers actifs</th><template v-if="montants"><th class="d">Facturé TTC</th><th class="d">Reste dû</th></template></tr></thead>
        <tbody>
          <tr v-for="c in filtres" :key="c.id" :style="{ cursor: 'pointer', opacity: c.actif === false ? 0.55 : 1 }" @click="$router.push('/clients/' + c.id)">
            <td class="discret">{{ c.code }}</td><td><b>{{ c.nom }}</b><div class="petit discret">{{ [c.ville, c.telephone].filter(Boolean).join(' · ') }}</div></td>
            <td>{{ TYPES[c.type] }}</td><td class="d nb">{{ c.nb_projets }}</td><td class="d nb">{{ c.chantiers_actifs }}</td>
            <template v-if="montants"><td class="d nb">{{ dhs(c.compte?.facture) }}</td>
              <td class="d nb"><b :style="{ color: c.compte?.echu > 0 ? 'var(--rouge)' : '' }">{{ dhs(c.compte?.reste) }}</b></td></template>
          </tr>
        </tbody>
      </table>
    </div>
    <ClientForm v-if="edition" :client="edition" @fermer="edition = null" @ok="(id) => { edition = null; $router.push('/clients/' + id); }" />
  </div>
</template>
<script setup>
import { ref, computed, onMounted } from 'vue';
import { api } from '../api.js';
import { can } from '../store.js';
import { dhs } from '../utils.js';
import Icone from '../components/Icone.vue';
import ClientForm from '../components/ClientForm.vue';
const TYPES = { prive: 'Privé', public: 'Public', particulier: 'Particulier' };
const liste = ref([]), charge = ref(false), recherche = ref(''), edition = ref(null);
const montants = computed(() => can('clients', 'montants'));
const filtres = computed(() => liste.value.filter((c) => !recherche.value || [c.nom, c.code, c.ice].some((x) => (x || '').toLowerCase().includes(recherche.value.toLowerCase()))));
const totaux = computed(() => (montants.value && liste.value.length ? ['facture', 'reste', 'retenue', 'echu'].reduce((t, k) => ({ ...t, [k]: liste.value.reduce((s, c) => s + Number(c.compte?.[k] || 0), 0) }), {}) : null));
onMounted(async () => { liste.value = await api.get('/clients').catch(() => []); charge.value = true; });
</script>
