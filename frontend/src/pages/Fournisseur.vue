<template>
  <div v-if="f" class="page" style="max-width: 1200px">
    <div class="titre-page">
      <div><div class="surtitre"><RouterLink to="/fournisseurs">Fournisseurs</RouterLink></div><h1 style="margin-top: 6px">{{ f.nom }} <span v-if="f.actif === false" class="pastille">archivé</span></h1>
        <div class="discret petit">{{ [f.ice && 'ICE ' + f.ice, f.contact, f.telephone, f.email, f.ville, f.rib && 'RIB ' + f.rib, `paiement à ${f.delai_paiement_jours} j`].filter(Boolean).join(' · ') }}</div></div>
      <button v-if="can('fournisseurs', 'modifier')" class="btn" @click="edition = f">Modifier</button>
    </div>

    <div v-if="f.compte" class="grille g4" style="gap: 10px; margin-bottom: 16px">
      <div class="carte"><div class="petit discret">Factures validées (TTC)</div><b class="nb grand">{{ dhs(f.compte.facture) }}</b></div>
      <div class="carte"><div class="petit discret">Payé</div><b class="nb grand" style="color: var(--vert-encre)">{{ dhs(f.compte.paye) }}</b></div>
      <div class="carte"><div class="petit discret">Reste à payer</div><b class="nb grand">{{ dhs(f.compte.reste) }}</b></div>
      <div class="carte"><div class="petit discret">Échéances en retard</div><b class="nb grand" :style="{ color: f.compte.en_retard ? 'var(--rouge)' : '' }">{{ dhs(f.compte.en_retard) }}</b>
        <div class="petit discret">à venir : {{ dhs(f.compte.a_venir) }}</div></div>
    </div>

    <div class="bascules" style="margin-bottom: 12px"><button v-for="o in ONGLETS" :key="o[0]" type="button" class="bascule" :class="{ actif: onglet === o[0] }" @click="onglet = o[0]">{{ o[1] }}</button></div>

    <div v-if="onglet === 'factures'" class="carte defile">
      <table class="tableau" style="min-width: 760px"><thead><tr><th>N°</th><th>Date</th><th>Chantier</th><th v-if="f.compte" class="d">HT</th><th v-if="f.compte" class="d">TTC</th><th>Statut</th><th>Paiement</th></tr></thead>
        <tbody><tr v-for="x in f.factures" :key="x.id" style="cursor: pointer" @click="$router.push('/factures/' + x.id)">
          <td><b>{{ x.numero || 's/n' }}</b></td><td>{{ jj(x.date_facture) }}</td><td>{{ x.destination === 'depot' ? 'Dépôt central' : x.chantier_nom }}</td>
          <td v-if="f.compte" class="d nb">{{ nombre(x.montant_ht) }}</td><td v-if="f.compte" class="d nb"><b>{{ nombre(x.montant_ttc) }}</b></td>
          <td><span class="pastille" :class="{ or: x.statut === 'a_verifier', vert: x.statut === 'validee' }">{{ x.statut === 'validee' ? 'Validée' : 'À vérifier' }}</span></td>
          <td class="petit">{{ x.echeance_statut === 'reglee' ? 'Réglée le ' + jj(x.reglee_le) : x.date_echeance ? 'Échéance ' + jj(x.date_echeance) : '—' }}</td>
        </tr><tr v-if="!f.factures.length"><td colspan="7" class="vide">Aucune facture.</td></tr></tbody></table>
    </div>

    <div v-if="onglet === 'echeances' && f.echeances" class="carte defile">
      <table class="tableau"><thead><tr><th>Échéance</th><th>Objet</th><th>Chantier</th><th>Mode</th><th class="d">Montant</th><th>Statut</th></tr></thead>
        <tbody><tr v-for="e in f.echeances" :key="e.id"><td :style="{ color: e.en_retard ? 'var(--rouge)' : '' }">{{ jj(e.date_echeance) }}</td><td>{{ e.libelle }}</td><td>{{ e.chantier_nom }}</td>
          <td class="petit">{{ [e.mode, e.reference && 'n° ' + e.reference].filter(Boolean).join(' ') || '—' }}</td><td class="d nb"><b>{{ nombre(e.montant) }}</b></td>
          <td><span class="pastille" :class="{ vert: e.statut === 'reglee', rouge: e.en_retard }">{{ e.statut === 'reglee' ? 'Réglée le ' + jj(e.reglee_le) : e.en_retard ? 'En retard' : 'À venir' }}</span></td></tr>
          <tr v-if="!f.echeances.length"><td colspan="6" class="vide">Aucune échéance.</td></tr></tbody></table>
    </div>

    <div v-if="onglet === 'releve' && f.releve" class="carte defile">
      <table class="tableau"><thead><tr><th>Date</th><th>Opération</th><th class="d">Facturé</th><th class="d">Payé</th><th class="d">Solde dû</th></tr></thead>
        <tbody><tr v-for="(l, k) in f.releve" :key="k"><td>{{ jj(l.date) }}</td><td>{{ l.libelle }}</td><td class="d nb">{{ l.credit != null ? nombre(l.credit) : '' }}</td>
          <td class="d nb" style="color: var(--vert-encre)">{{ l.debit != null ? nombre(l.debit) : '' }}</td><td class="d nb"><b>{{ nombre(l.solde) }}</b></td></tr>
          <tr v-if="!f.releve.length"><td colspan="5" class="vide">Aucun mouvement.</td></tr></tbody></table>
    </div>

    <div v-if="onglet === 'chantiers'" class="carte">
      <table class="tableau"><thead><tr><th>Chantier</th><th class="d">Factures</th><th v-if="f.compte" class="d">TTC</th></tr></thead>
        <tbody><tr v-for="x in f.par_chantier" :key="x.nom"><td>{{ x.nom }}</td><td class="d nb">{{ x.nb }}</td><td v-if="f.compte" class="d nb">{{ nombre(x.ttc) }}</td></tr></tbody></table>
    </div>
    <FournisseurForm v-if="edition" :fournisseur="edition" @fermer="edition = null" @ok="() => { edition = null; charger(); }" @supprime="(r) => (r.archive ? (edition = null, charger()) : $router.push('/fournisseurs'))" />
  </div>
</template>
<script setup>
import { ref, computed, onMounted } from 'vue';
import { api } from '../api.js';
import { can } from '../store.js';
import { dhs, nombre, jj } from '../utils.js';
import FournisseurForm from '../components/FournisseurForm.vue';
const props = defineProps({ id: String });
const f = ref(null), edition = ref(null), onglet = ref('factures');
const ONGLETS = computed(() => [['factures', 'Factures'], ...(f.value?.compte ? [['echeances', 'Échéances'], ['releve', 'Relevé de compte']] : []), ['chantiers', 'Par chantier']]);
async function charger() { f.value = await api.get('/fournisseurs/' + props.id); }
onMounted(charger);
</script>
