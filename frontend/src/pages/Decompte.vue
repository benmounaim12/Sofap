<template>
  <div v-if="erreurChargement" class="page"><div class="alerte">{{ erreurChargement }}</div></div>
  <div v-else-if="d" class="page" style="max-width: 1440px">
    <div class="titre-page" style="align-items: center">
      <div class="ligne"><RouterLink :to="`/chantiers/${d.chantier_id}/decomptes`" class="btn rond" aria-label="Retour au chantier"><Icone nom="retour" /></RouterLink>
        <div><div class="surtitre">{{ d.chantier.nom }} · {{ d.chantier.maitre_ouvrage || 'maître d\'ouvrage à renseigner' }}</div>
          <h1 style="font-size: 26px; margin-top: 2px">Décompte n° {{ d.numero }} — situation au
            <input v-if="brouillon" v-model="d.date_situation" type="date" class="date-titre" aria-label="Date de la situation" @change="enregistrer({ date_situation: d.date_situation })"><template v-else>{{ jj(d.date_situation) }}</template></h1></div></div>
      <div class="ligne" style="gap: 8px; flex-wrap: wrap">
        <span class="pastille" :class="{ or: brouillon, vert: d.statut !== 'brouillon' }" style="height: 44px; padding: 0 16px; border-radius: 999px; font-weight: 600">{{ { brouillon: 'En préparation', envoye: `Envoyé le ${jj(d.envoye_le)}`, paye: `Payé le ${jj(d.paye_le)}` }[d.statut] }}</span>
        <a :href="`/api/decomptes/${d.id}/pdf`" target="_blank" rel="noopener" class="btn"><Icone nom="fichier" />{{ brouillon ? 'Aperçu PDF' : 'PDF' }}</a>
        <button v-if="brouillon && can('decomptes', 'supprimer')" class="btn danger" @click="supprimer">Supprimer</button>
        <button v-if="brouillon && can('decomptes', 'valider')" class="btn noir" :disabled="d.ce_decompte_ht <= 0" @click="envoyer">Envoyer au maître d'ouvrage</button>
      </div>
    </div>

    <div class="grille g4" style="margin-bottom: 18px">
      <div class="carte"><div class="discret petit">Montant du marché HT</div><div class="chiffre" style="font-size: 22px">{{ nombre(d.chantier.montant_marche_ht) }}</div></div>
      <div class="carte"><div class="discret petit">Travaux cumulés HT</div><div class="chiffre" style="font-size: 22px">{{ nombre(d.travaux_cumules_ht) }}</div><div class="petit discret">{{ pct }} du marché</div></div>
      <div class="carte"><div class="discret petit">Déjà décompté HT (n° 1 à {{ d.numero - 1 }})</div><div class="chiffre" style="font-size: 22px">{{ nombre(d.deja_decompte_ht) }}</div></div>
      <div class="carte noire"><div class="discret petit">Ce décompte TTC</div><div class="chiffre" style="font-size: 22px; color: var(--or-2)">{{ nombre(d.net_a_payer_ttc) }}</div></div>
    </div>

    <div style="display: flex; flex-wrap: wrap; gap: 18px; align-items: flex-start">
      <div class="defile" style="flex: 999 1 680px; min-width: 0">
        <table class="tableau" style="min-width: 900px">
          <thead><tr><th>N°</th><th>Désignation</th><th>U</th><th class="d">Qté marché</th><th class="d">Cumul précédent</th><th class="d" style="background: var(--or-fond)">Ce mois</th><th class="d">Cumul</th><th class="d">P.U. HT</th><th class="d">Montant cumulé</th></tr></thead>
          <tbody>
            <template v-for="(l, i) in d.lignes" :key="l.prix_id">
              <tr v-if="l.chapitre && l.chapitre !== d.lignes[i - 1]?.chapitre"><td colspan="9" class="chapitre">{{ l.chapitre }}</td></tr>
              <tr>
                <td>{{ l.numero }}</td><td>{{ l.designation }}</td><td>{{ l.unite }}</td>
                <td class="d nb">{{ q(l.quantite_marche) }}</td><td class="d nb">{{ q(l.quantite_precedente) }}</td>
                <td class="d nb" style="background: #FBF6EE"><input v-if="brouillon" v-model.number="mois[l.prix_id]" type="number" min="0" step="any" class="saisie" :aria-label="'Quantité du mois : ' + l.designation" @change="changerMois(l)">
                  <b v-else>{{ q(l.quantite_cumulee - l.quantite_precedente) }}</b></td>
                <td class="d nb" :style="{ color: l.quantite_cumulee > l.quantite_marche ? 'var(--rouge)' : '' }" :title="l.quantite_cumulee > l.quantite_marche ? 'Dépasse la quantité du marché' : ''">{{ q(l.quantite_cumulee) }}</td>
                <td class="d nb">{{ nombre(l.prix_unitaire_ht) }}</td><td class="d nb">{{ nombre(l.montant_cumule_ht) }}</td>
              </tr>
            </template>
            <tr style="font-weight: 700; border-top: 2px solid var(--encre)"><td></td><td colspan="7">Total des travaux cumulés HT</td><td class="d nb">{{ nombre(d.travaux_cumules_ht) }}</td></tr>
          </tbody>
        </table>
      </div>
      <aside class="carte" aria-label="Calcul du décompte" style="flex: 1 1 300px; max-width: 400px; display: flex; flex-direction: column; gap: 9px; font-size: 13.5px">
        <b style="font-size: 15px">Calcul</b>
        <div class="entre"><span>Travaux cumulés HT</span><span class="nb">{{ nombre(d.travaux_cumules_ht) }}</span></div>
        <div class="entre discret"><span>Retenue de garantie
          <input v-if="brouillon" v-model.number="d.retenue_garantie_pct" type="number" min="0" max="20" step="0.5" class="saisie" style="width: 64px" aria-label="Taux de retenue" @change="enregistrer({ retenue_garantie_pct: d.retenue_garantie_pct })"><template v-else>{{ d.retenue_garantie_pct }}</template> %</span><span class="nb">− {{ nombre(d.retenue) }}</span></div>
        <div class="entre discret"><span>Avance remboursée (cumul)</span>
          <input v-if="brouillon" v-model.number="d.avance_remboursee" type="number" min="0" step="100" class="saisie" style="width: 120px" aria-label="Avance remboursée" @change="enregistrer({ avance_remboursee: d.avance_remboursee })"><span v-else class="nb">− {{ nombre(d.avance_remboursee) }}</span></div>
        <div class="entre" style="border-top: 1px solid var(--trait-2); padding-top: 9px"><span>Net cumulé HT</span><span class="nb">{{ nombre(d.net_cumule_ht) }}</span></div>
        <div class="entre discret"><span>Moins décomptes précédents HT</span><span class="nb">− {{ nombre(d.deja_decompte_ht) }}</span></div>
        <div class="entre" style="border-top: 1px solid var(--trait-2); padding-top: 9px"><b>Ce décompte HT</b><b class="nb">{{ nombre(d.ce_decompte_ht) }}</b></div>
        <div class="entre discret"><span>TVA {{ d.taux_tva }} %</span><span class="nb">{{ nombre(d.tva) }}</span></div>
        <div class="entre" style="background: var(--encre); color: #fff; border-radius: 10px; padding: 10px 12px; margin-top: 4px"><b>Net à payer TTC</b><b class="nb" style="color: var(--or-2)">{{ nombre(d.net_a_payer_ttc) }}</b></div>
        <div v-if="brouillon" class="discret petit">Saisissez les quantités réalisées ce mois ; les cumuls et montants se recalculent. À l'envoi, une échéance à encaisser est créée et l'avancement du chantier est mis à jour.</div>
        <div v-if="erreur" class="alerte">{{ erreur }}</div>
      </aside>
    </div>
  </div>
  <div v-else class="vide">Chargement…</div>
</template>
<script setup>
import { ref, reactive, computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { api } from '../api.js';
import { can, toast, confirmDialog, promptDialog } from '../store.js';
import { jj, nombre } from '../utils.js';
import Icone from '../components/Icone.vue';
const props = defineProps({ id: String });
const router = useRouter();
const d = ref(null), erreur = ref(''), erreurChargement = ref(''), mois = reactive({});
const brouillon = computed(() => d.value?.statut === 'brouillon');
const pct = computed(() => (d.value?.chantier.montant_marche_ht > 0 ? Math.round((d.value.travaux_cumules_ht / d.value.chantier.montant_marche_ht) * 1000) / 10 + ' %' : '—'));
const q = (n) => nombre(n, Number(n) % 1 ? 2 : 0);
async function charger() {
  try { d.value = await api.get(`/decomptes/${props.id}`); for (const l of d.value.lignes) mois[l.prix_id] = Math.round((l.quantite_cumulee - l.quantite_precedente) * 1000) / 1000; }
  catch (e) { erreurChargement.value = e.status === 404 ? 'Ce décompte n\'existe pas ou ne vous est pas ouvert.' : e.message; }
}
async function enregistrer(corps) {
  erreur.value = '';
  try { const r = await api.put(`/decomptes/${props.id}`, corps); Object.assign(d.value, r); return true; } catch (e) { erreur.value = e.message; return false; }
}
async function changerMois(l) {
  const v = Number(mois[l.prix_id]) || 0;
  const cumul = Math.round((Number(l.quantite_precedente) + v) * 1000) / 1000;
  if (await enregistrer({ lignes: [{ prix_id: l.prix_id, quantite_cumulee: cumul }] })) { l.quantite_cumulee = cumul; l.montant_cumule_ht = Math.round(cumul * l.prix_unitaire_ht * 100) / 100; }
}
async function envoyer() {
  const delai = await promptDialog(`Envoyer le décompte n° ${d.value.numero} (${nombre(d.value.net_a_payer_ttc)} Dhs TTC) au maître d'ouvrage ?\nIl ne pourra plus être modifié. Délai de paiement prévu (jours) :`, 'Envoyer', 'nombre de jours', '60');
  if (delai === null) return;
  try { await api.post(`/decomptes/${props.id}/envoyer`, { delai_paiement_jours: Number(delai) || 60 }); toast('Décompte envoyé'); await charger(); } catch (e) { erreur.value = e.message; }
}
async function supprimer() {
  if (!(await confirmDialog(`Supprimer le projet de décompte n° ${d.value.numero} ?`, 'Supprimer'))) return;
  try { await api.del(`/decomptes/${props.id}`); router.push(`/chantiers/${d.value.chantier_id}/decomptes`); } catch (e) { erreur.value = e.message; }
}
onMounted(charger);
</script>
<style scoped>
.saisie { width: 96px; height: 34px; border: 1px solid var(--trait-fort); border-radius: 8px; padding: 0 8px; text-align: right; background: var(--carte); }
.chapitre { font-weight: 700; color: var(--or-texte); text-transform: uppercase; font-size: 12px; letter-spacing: .08em; background: var(--carte); }
.date-titre { font: inherit; font-size: 20px; border: 1px solid var(--trait-fort); border-radius: 10px; padding: 2px 8px; }
</style>
