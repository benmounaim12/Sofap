<template>
  <div v-if="m.resume" class="resume-objet" :class="{ annule: m.resume.annule }">
    <template v-if="m.objet_type === 'pointage'">
      <div class="entre"><b>Pointage du {{ jjLong(m.resume.jour) }}</b>
        <span v-if="m.resume.valide" class="pastille vert">Validé</span><span v-else-if="m.resume.modifie" class="pastille or">Modifié</span></div>
      <div><b>{{ m.resume.presents }}</b> présents<template v-if="m.resume.demis">, <b>{{ m.resume.demis }}</b> en demi-journée</template>, <b>{{ m.resume.absents }}</b> absent(s)
        <template v-if="m.resume.montant != null"> · coût <b>{{ dhs(m.resume.montant) }}</b></template></div>
      <div v-if="m.resume.par_metier" class="ligne" style="flex-wrap: wrap; gap: 6px">
        <span v-for="(n, metier) in m.resume.par_metier" :key="metier" class="pastille">{{ metier }} {{ n }}</span></div>
    </template>
    <template v-else-if="m.objet_type === 'paie'">
      <div><b>Paie du {{ jj(m.resume.debut) }} au {{ jj(m.resume.fin) }}</b> · {{ m.resume.ouvriers }} ouvriers<template v-if="m.resume.montant != null"> · net à payer <b>{{ dhs(m.resume.montant) }}</b></template></div>
    </template>
    <template v-else-if="m.objet_type === 'gasoil'">
      <div class="entre"><b>Bon de gasoil · {{ m.resume.engin }}</b><span v-if="m.resume.annule" class="pastille rouge">Annulé</span></div>
      <div><b>{{ nombre(m.resume.litres, 0) }} L</b><template v-if="m.resume.montant != null"> · {{ dhs(m.resume.montant, 2) }}</template>
        <template v-if="m.resume.compteur"> · compteur {{ m.resume.compteur }}</template><template v-if="m.resume.jour && m.resume.jour !== jourMessage"> · le {{ jj(m.resume.jour) }}</template></div>
    </template>
    <template v-else-if="m.objet_type === 'echeance'">
      <div class="entre"><b>{{ m.resume.sens === 'encaisser' ? 'À encaisser' : 'À payer' }} · {{ m.resume.libelle }}</b>
        <span v-if="m.resume.annule" class="pastille rouge">Annulée</span><span v-else-if="m.resume.reglee_le" class="pastille vert">Réglée le {{ jj(m.resume.reglee_le) }}</span></div>
      <div><template v-if="m.resume.montant != null"><b>{{ dhs(m.resume.montant, 2) }}</b> · </template>échéance le <b>{{ jj(m.resume.date_echeance) }}</b>
        <template v-if="m.resume.beneficiaire"> · {{ m.resume.beneficiaire }}</template><template v-if="m.resume.mode"> · {{ m.resume.mode }}</template></div>
    </template>
    <template v-else-if="m.objet_type === 'facture'">
      <div class="entre"><b>Facture {{ m.resume.fournisseur || '' }}<template v-if="m.resume.numero"> n° {{ m.resume.numero }}</template></b>
        <span v-if="m.resume.statut === 'validee'" class="pastille vert">Validée</span><span v-else-if="m.resume.statut === 'rejetee'" class="pastille rouge">Rejetée</span><span v-else class="pastille or">À vérifier</span></div>
      <div><template v-if="m.resume.montant_ttc != null"><b>{{ dhs(m.resume.montant_ttc, 2) }} TTC</b></template><template v-if="m.resume.date"> · du {{ jj(m.resume.date) }}</template>
        <template v-if="m.resume.poste"> · {{ m.resume.poste }}</template></div>
      <RouterLink v-if="m.resume.statut !== 'rejetee'" :to="`/factures/${m.objet_id}`" class="btn or petit" style="align-self: flex-start">{{ m.resume.statut === 'validee' ? 'Voir la facture' : 'Vérifier et valider' }}</RouterLink>
    </template>
    <template v-else-if="m.objet_type === 'decompte'">
      <div class="entre"><b>Décompte n° {{ m.resume.numero }}</b><span class="pastille" :class="m.resume.statut === 'envoye' ? 'vert' : 'or'">{{ m.resume.statut === 'envoye' ? 'Envoyé' : m.resume.statut === 'paye' ? 'Payé' : 'Brouillon' }}</span></div>
      <div>Situation au {{ jj(m.resume.date) }}<template v-if="m.resume.net_a_payer != null"> · net à payer <b>{{ dhs(m.resume.net_a_payer, 2) }} TTC</b></template></div>
      <RouterLink :to="`/decomptes/${m.objet_id}`" class="btn petit" style="align-self: flex-start">Ouvrir le décompte</RouterLink>
    </template>
    <template v-else-if="m.objet_type === 'mouvement'">
      <div><b>{{ m.resume.libelle }}</b></div>
      <div class="ligne" style="flex-wrap: wrap; gap: 6px"><span v-for="(l, k) in m.resume.lignes || []" :key="k" class="pastille">{{ nombre(l.quantite, l.quantite % 1 ? 2 : 0) }} {{ l.unite }} · {{ l.article }}</span></div>
    </template>
  </div>
</template>
<script setup>
import { computed } from 'vue';
import { dhs, jj, nombre } from '../utils.js';
const props = defineProps({ m: Object });
const jourMessage = computed(() => String(props.m.cree_le).slice(0, 10));
const jjLong = (d) => (d ? new Date(d + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }) : '');
</script>
<style scoped>
.resume-objet { display: flex; flex-direction: column; gap: 6px; padding: 12px 14px; border-radius: 12px; background: var(--fond); border-left: 0; }
.resume-objet.annule { opacity: .55; text-decoration: line-through; }
</style>
