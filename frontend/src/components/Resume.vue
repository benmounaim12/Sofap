<template>
  <div v-if="m.resume" class="resume-objet" :class="{ annule: m.resume.annule }">
    <template v-if="m.objet_type === 'pointage'">
      <div class="entre"><b>Pointage du {{ jjLong(m.resume.jour) }}<template v-if="m.resume.equipe"> · {{ m.resume.equipe }}</template></b>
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
      <div class="entre"><b>Bon de gasoil · {{ m.resume.engin }}<template v-if="m.resume.equipe"> · {{ m.resume.equipe }}</template></b><span v-if="m.resume.annule" class="pastille rouge">Annulé</span></div>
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
    <template v-else-if="m.objet_type === 'reunion'">
      <div class="entre"><b>PV n° {{ m.resume.numero }} · réunion du {{ jj(m.resume.date) }}</b><span class="pastille vert">Diffusé</span></div>
      <div><template v-if="m.resume.objet">{{ m.resume.objet }} · </template><b>{{ m.resume.presents }}</b> présent(s) · <b>{{ m.resume.taches }}</b> nouvelle(s) tâche(s) · <b>{{ m.resume.reprises }}</b> reprise(s)</div>
      <div class="ligne" style="gap: 8px; flex-wrap: wrap">
        <RouterLink :to="`/pv/${m.objet_id}`" class="btn petit">Ouvrir le PV</RouterLink>
        <a :href="`/api/reunions/${m.objet_id}/pdf`" target="_blank" rel="noopener" class="btn petit"><Icone nom="telecharger" :taille="16" />PDF</a></div>
    </template>
    <template v-else-if="m.objet_type === 'tache'">
      <div class="entre" style="gap: 10px"><b>T{{ m.resume.numero }} · {{ m.resume.titre }}</b>
        <span class="pastille" :class="m.resume.statut === 'terminee' ? 'vert' : 'or'">{{ m.resume.statut === 'terminee' ? 'Terminée' : m.resume.statut === 'en_cours' ? 'En cours' : 'À faire' }}</span></div>
      <div class="ligne" style="gap: 10px">
        <div class="barre-avancement" :class="{ fini: m.resume.avancement >= 100 }" style="flex: 1"><div :style="{ width: m.resume.avancement + '%' }"></div></div>
        <b class="nb">{{ m.resume.avant != null && m.resume.avant !== m.resume.avancement ? `${Math.round(m.resume.avant)} → ` : '' }}{{ Math.round(m.resume.avancement) }} %</b></div>
      <div class="ligne petit" style="gap: 8px; flex-wrap: wrap"><span v-if="m.resume.equipe" class="discret">{{ m.resume.equipe }}</span><span v-if="m.resume.echeance" class="discret">· échéance {{ jj(m.resume.echeance) }}</span>
        <button type="button" class="btn lien petit" style="margin-left: auto" @click="$emit('tache', m.objet_id)">Voir la tâche</button></div>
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
import Icone from './Icone.vue';
const props = defineProps({ m: Object });
defineEmits(['tache']);
const jourMessage = computed(() => String(props.m.cree_le).slice(0, 10));
const jjLong = (d) => (d ? new Date(d + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }) : '');
</script>
<style scoped>
.resume-objet { display: flex; flex-direction: column; gap: 6px; padding: 12px 14px; border-radius: 12px; background: var(--fond); border-left: 0; }
.resume-objet.annule { opacity: .55; text-decoration: line-through; }
</style>
