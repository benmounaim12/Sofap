<script setup>
import { nombre, jj } from '../utils.js';
const fmt = (n) => nombre(n, 2), fdate = jj;
defineProps({ b: Object, societe: Object, periode: String, parametres: Object });
const CONTRAT = { cdi: 'CDI', cdd: 'CDD', anapec: 'ANAPEC', autre: 'Autre' };
const SIT = { celibataire: 'Célibataire', marie: 'Marié(e)', divorce: 'Divorcé(e)', veuf: 'Veuf / veuve' };
</script>
<template>
  <div class="bulletin">
    <div class="bh">
      <div><div class="soc">{{ societe?.raison_sociale }}</div>
        <div class="petit">{{ [societe?.adresse, societe?.ville].filter(Boolean).join(' — ') }}</div>
        <div class="petit"><template v-if="societe?.cnss">CNSS employeur : {{ societe.cnss }} · </template><template v-if="societe?.ice">ICE : {{ societe.ice }}</template></div></div>
      <div class="titre"><div>BULLETIN DE PAIE</div><div class="per">{{ periode }}</div></div>
    </div>
    <table class="infos"><tbody>
      <tr><td>Nom et prénom</td><td><b>{{ b.employe.nom }} {{ b.employe.prenom }}</b></td><td>Matricule</td><td>{{ b.employe.matricule || '—' }}</td></tr>
      <tr><td>Fonction</td><td>{{ b.employe.fonction || '—' }}</td><td>N° CNSS</td><td>{{ b.employe.num_cnss || '—' }}</td></tr>
      <tr><td>Date d'embauche</td><td>{{ fdate(b.employe.date_embauche) }} ({{ b.calcul.annees_service }} an(s))</td><td>CIN</td><td>{{ b.employe.cin || '—' }}</td></tr>
      <tr><td>Contrat</td><td>{{ CONTRAT[b.employe.type_contrat] || '—' }}</td><td>Situation / charges</td><td>{{ SIT[b.employe.situation] || '—' }} · {{ b.calcul.nb_charges }} pers.</td></tr>
    </tbody></table>
    <table class="lignes">
      <thead><tr><th>Rubrique</th><th class="n">Base</th><th class="n">Taux</th><th class="n">Gains</th><th class="n">Retenues</th></tr></thead>
      <tbody>
        <tr><td>{{ b.ouvrier_id ? 'Gains pointés sur chantiers' : 'Salaire de base' }}</td><td class="n">{{ b.ouvrier_id ? b.pointage.jours : b.calcul.jours }} j</td><td class="n"></td><td class="n">{{ fmt(b.calcul.salaire_base) }}</td><td></td></tr>
        <tr v-if="b.calcul.montant_hs"><td>Heures supplémentaires</td><td class="n">{{ (b.saisie.hs25 || 0) + (b.saisie.hs50 || 0) + (b.saisie.hs100 || 0) }} h</td><td class="n"></td><td class="n">{{ fmt(b.calcul.montant_hs) }}</td><td></td></tr>
        <tr v-if="b.calcul.prime_anciennete"><td>Prime d'ancienneté</td><td class="n">{{ fmt(b.calcul.salaire_base + b.calcul.montant_hs) }}</td><td class="n">{{ b.calcul.taux_anciennete }} %</td><td class="n">{{ fmt(b.calcul.prime_anciennete) }}</td><td></td></tr>
        <tr v-for="(p, i) in b.calcul.primes" :key="i"><td>{{ p.libelle }}<span v-if="!p.imposable" class="petit"> (non imposable)</span></td><td></td><td></td><td class="n">{{ fmt(p.montant) }}</td><td></td></tr>
        <tr class="st"><td>Salaire brut</td><td></td><td></td><td class="n">{{ fmt(b.calcul.brut) }}</td><td></td></tr>
        <tr><td>CNSS — prestations sociales</td><td class="n">{{ fmt(Math.min(b.calcul.sbi, parametres.cnss_plafond)) }}</td><td class="n">{{ parametres.cnss_sal }} %</td><td></td><td class="n">{{ fmt(b.calcul.cnss_sal) }}</td></tr>
        <tr><td>AMO</td><td class="n">{{ fmt(b.calcul.sbi) }}</td><td class="n">{{ parametres.amo_sal }} %</td><td></td><td class="n">{{ fmt(b.calcul.amo_sal) }}</td></tr>
        <tr v-if="b.calcul.cimr_sal"><td>CIMR</td><td class="n">{{ fmt(b.calcul.sbi) }}</td><td class="n">{{ b.employe.taux_cimr }} %</td><td></td><td class="n">{{ fmt(b.calcul.cimr_sal) }}</td></tr>
        <tr v-if="b.calcul.mutuelle"><td>Mutuelle</td><td></td><td></td><td></td><td class="n">{{ fmt(b.calcul.mutuelle) }}</td></tr>
        <tr><td>IR retenu à la source</td><td class="n">{{ fmt(b.calcul.sni) }}</td><td class="n"></td><td></td><td class="n">{{ fmt(b.calcul.ir) }}</td></tr>
        <tr v-if="b.calcul.avance"><td>Avance sur salaire</td><td></td><td></td><td></td><td class="n">{{ fmt(b.calcul.avance) }}</td></tr>
        <tr v-if="b.calcul.autres_retenues"><td>{{ b.saisie.libelle_retenues || 'Autre retenue' }}</td><td></td><td></td><td></td><td class="n">{{ fmt(b.calcul.autres_retenues) }}</td></tr>
      </tbody>
      <tfoot><tr><td colspan="3">NET À PAYER</td><td colspan="2" class="n net">{{ fmt(b.calcul.net) }} Dhs</td></tr>
        <tr v-if="b.ouvrier_id"><td colspan="3" style="font-weight:400;font-size:11px">dont déjà versé sur les paies de chantier (gains pointés)</td><td colspan="2" class="n" style="font-weight:400;font-size:11px">{{ fmt(b.pointage.gains) }}</td></tr></tfoot>
    </table>
    <table class="bas"><tbody>
      <tr><td>Brut imposable</td><td class="n">{{ fmt(b.calcul.sbi) }}</td><td>Frais professionnels ({{ b.calcul.taux_frais_pro }} %)</td><td class="n">{{ fmt(b.calcul.frais_pro) }}</td></tr>
      <tr><td>Net imposable</td><td class="n">{{ fmt(b.calcul.sni) }}</td><td>Déduction charges de famille</td><td class="n">{{ fmt(b.calcul.deduction_famille) }}</td></tr>
      <tr><td>Charges patronales</td><td class="n">{{ fmt(b.calcul.charges_patronales) }}</td><td>Coût total employeur</td><td class="n">{{ fmt(b.calcul.cout_total) }}</td></tr>
    </tbody></table>
    <div class="sign"><div>Signature de l'employeur</div><div>Signature de l'employé</div></div>
    <div class="petit pied">Pour vous aider à faire valoir vos droits, conservez ce bulletin de paie sans limitation de durée.</div>
  </div>
</template>
<style scoped>
.bulletin{background:#fff;color:#111;font-size:11.5px;padding:22px 26px;border:1px solid var(--trait);border-radius:8px;max-width:780px;margin:0 auto 18px;}
.bh{display:flex;justify-content:space-between;gap:20px;border-bottom:2px solid #111;padding-bottom:10px;margin-bottom:10px;}
.soc{font-size:15px;font-weight:800;}
.titre{text-align:right;font-weight:800;font-size:15px;letter-spacing:.06em;}
.per{font-size:12.5px;font-weight:600;letter-spacing:0;text-transform:capitalize;margin-top:3px;}
.petit{font-size:10.5px;color:#555;}
table{width:100%;border-collapse:collapse;margin-bottom:10px;}
td,th{border:1px solid #bbb;padding:4px 7px;text-align:left;}
th{background:#f0f0f0;font-weight:700;}
.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap;}
.infos td:nth-child(odd){background:#f7f7f7;width:17%;color:#444;}
.st td{font-weight:700;background:#fafafa;}
tfoot td{font-weight:800;font-size:13px;background:#eef2f7;}
.net{font-size:14px;}
.bas td:nth-child(odd){background:#f7f7f7;}
.sign{display:flex;justify-content:space-between;margin:16px 10px 34px;font-size:11px;color:#444;}
.pied{text-align:center;}
@media print{.bulletin{border:none;border-radius:0;padding:0;max-width:none;margin:0;break-after:page;}}
</style>
