<template>
  <section class="carte" style="display: flex; flex-direction: column; gap: 14px" aria-label="Échéances">
    <div class="entre" style="flex-wrap: wrap">
      <h2>{{ titre }}</h2>
      <div class="ligne" style="gap: 8px; flex-wrap: wrap">
        <div class="bascules"><button v-for="o in ONGLETS" :key="o.code" type="button" class="bascule" :class="{ actif: onglet === o.code }" @click="onglet = o.code">{{ o.libelle }}</button></div>
        <button v-if="chantierId && can('echeances', 'ajouter') && can('echeances', 'montants')" class="btn or" @click="edition = { sens: 'payer', type: 'fournisseur', date_echeance: aujourdhui() }"><Icone nom="plus" />Échéance</button>
      </div>
    </div>
    <div v-if="totaux.payer || totaux.encaisser" class="grille g3" style="gap: 10px">
      <div class="carte" style="padding: 12px 14px; background: var(--rouge-fond); border: 0"><div class="petit">En retard</div><b class="nb">{{ dhs(totaux.retard) }}</b></div>
      <div class="carte" style="padding: 12px 14px; background: var(--fond); border: 0"><div class="petit">À payer (à venir)</div><b class="nb">{{ dhs(totaux.payer) }}</b></div>
      <div class="carte" style="padding: 12px 14px; background: var(--vert-fond); border: 0"><div class="petit">À encaisser</div><b class="nb">{{ dhs(totaux.encaisser) }}</b></div>
    </div>
    <div v-if="!liste.length" class="vide" style="padding: 18px">Aucune échéance {{ onglet === 'reglee' ? 'réglée' : 'à venir' }}.</div>
    <div v-for="e in liste" :key="e.id" class="echeance" :class="{ retard: e.en_retard, encaisser: e.sens === 'encaisser' }">
      <div class="date"><b>{{ jour(e) }}</b><span>{{ mois(e) }}</span></div>
      <div style="flex: 1; min-width: 0">
        <b>{{ e.libelle }}</b>
        <div class="petit discret">{{ [chantierId ? null : e.chantier_nom, e.beneficiaire, e.mode, e.reference ? 'n° ' + e.reference : null].filter(Boolean).join(' · ') }}</div>
        <div v-if="e.en_retard" class="petit" style="color: var(--rouge); font-weight: 600">En retard de {{ retard(e) }} jour(s)</div>
        <div v-if="e.statut === 'reglee'" class="petit" style="color: var(--vert-encre)">Réglée le {{ jj(e.reglee_le) }}</div>
      </div>
      <div style="text-align: right">
        <div v-if="e.montant != null" class="nb" style="font-weight: 700">{{ e.sens === 'encaisser' ? '+ ' : '' }}{{ dhs(e.montant, 2) }}</div>
        <div v-if="e.statut === 'a_venir'" class="ligne" style="justify-content: flex-end; gap: 6px; margin-top: 6px">
          <button v-if="can('echeances', 'ajouter') && can('echeances', 'montants')" class="btn lien petit" @click="edition = { ...e }">Modifier</button>
          <button v-if="can('echeances', 'valider')" class="btn petit noir" @click="regler(e)">{{ e.sens === 'encaisser' ? 'Encaissée' : 'Réglée' }}</button>
        </div>
      </div>
    </div>

    <div v-if="reglement" class="voile" @click.self="reglement = null">
      <form class="fenetre" role="dialog" aria-modal="true" @submit.prevent="confirmerReglement">
        <div class="entre"><h2>{{ reglement.e.sens === 'encaisser' ? 'Encaissement' : 'Règlement' }}</h2><button type="button" class="btn rond" aria-label="Fermer" @click="reglement = null"><Icone nom="fermer" /></button></div>
        <p style="margin: 0"><b>{{ reglement.e.libelle }}</b> — {{ dhs(reglement.e.montant, 2) }}</p>
        <div class="formulaire">
          <label class="champ">Date<input v-model="reglement.date" type="date" required></label>
          <label class="champ">Mode<select v-model="reglement.mode"><option :value="null">—</option><option v-for="m in MODES" :key="m">{{ m }}</option></select></label>
          <label class="champ">N° de chèque, traite ou virement<input v-model="reglement.reference" maxlength="60"></label>
          <label v-if="comptes.length" class="champ">Compte {{ reglement.e.sens === 'encaisser' ? 'crédité' : 'débité' }}<select v-model="reglement.compte_id">
            <option :value="null">— Ne pas passer en banque —</option><option v-for="c in comptes" :key="c.id" :value="c.id">{{ c.nom }}</option></select></label>
        </div>
        <div v-if="comptes.length && !reglement.compte_id" class="petit discret">Sans compte, le règlement n'apparaîtra pas dans la banque ni dans le rapprochement.</div>
        <div v-if="erreur" class="alerte">{{ erreur }}</div>
        <div class="pied-fenetre"><button type="button" class="btn" @click="reglement = null">Annuler</button><button class="btn noir">{{ reglement.e.sens === 'encaisser' ? 'Encaissée' : 'Réglée' }}</button></div>
      </form>
    </div>

    <div v-if="edition" class="voile" @click.self="edition = null">
      <form class="fenetre" role="dialog" aria-modal="true" @submit.prevent="enregistrer">
        <div class="entre"><h2>{{ edition.id ? 'Modifier l\'échéance' : 'Nouvelle échéance' }}</h2><button type="button" class="btn rond" aria-label="Fermer" @click="edition = null"><Icone nom="fermer" /></button></div>
        <div class="bascules"><button type="button" class="bascule" :class="{ actif: edition.sens === 'payer' }" @click="edition.sens = 'payer'">À payer</button>
          <button type="button" class="bascule" :class="{ actif: edition.sens === 'encaisser' }" @click="edition.sens = 'encaisser'">À encaisser</button></div>
        <div class="formulaire">
          <label class="champ large">Objet<input v-model="edition.libelle" required maxlength="200" placeholder="ex. Traite fournisseur acier"></label>
          <label class="champ">Type<select v-model="edition.type"><option v-for="(l, k) in TYPES" :key="k" :value="k">{{ l }}</option></select></label>
          <label v-if="edition.sens === 'payer' && fournisseurs.length" class="champ">Fournisseur<select v-model="edition.fournisseur_id"><option :value="null">—</option><option v-for="f in fournisseurs" :key="f.id" :value="f.id">{{ f.nom }}</option></select></label>
          <label class="champ">{{ edition.sens === 'encaisser' ? 'Payeur' : 'Bénéficiaire' }}<input v-model="edition.beneficiaire" maxlength="200"></label>
          <label class="champ">Montant (Dhs)<input v-model="edition.montant" type="number" min="0" step="0.01" required></label>
          <label class="champ">Date d'échéance<input v-model="edition.date_echeance" type="date" required></label>
          <label class="champ">Mode<select v-model="edition.mode"><option :value="null">—</option><option v-for="m in MODES" :key="m">{{ m }}</option></select></label>
          <label class="champ">N° de chèque ou de traite<input v-model="edition.reference" maxlength="60"></label>
        </div>
        <div v-if="erreur" class="alerte">{{ erreur }}</div>
        <div class="pied-fenetre">
          <button v-if="edition.id && can('echeances', 'supprimer')" type="button" class="btn danger" style="margin-right: auto" @click="annuler">Annuler l'échéance</button>
          <button type="button" class="btn" @click="edition = null">Fermer</button><button class="btn noir">Enregistrer</button></div>
      </form>
    </div>
  </section>
</template>
<script setup>
import { ref, computed, watch, onMounted } from 'vue';
import { api, qs } from '../api.js';
import { can, toast, confirmDialog, state } from '../store.js';
import { dhs, jj, aujourdhui } from '../utils.js';
import Icone from './Icone.vue';
const props = defineProps({ chantierId: String, titre: { type: String, default: 'Échéances' } });
const emit = defineEmits(['change']);
const TYPES = { fournisseur: 'Fournisseur', paie: 'Paie des ouvriers', decompte: 'Décompte client', caution: 'Caution', impot: 'Impôts et taxes', autre: 'Autre' };
const MODES = ['chèque', 'traite', 'virement', 'espèces', 'effet'];
const ONGLETS = [{ code: 'a_venir', libelle: 'À venir' }, { code: 'reglee', libelle: 'Réglées' }];
const onglet = ref('a_venir'), liste = ref([]), edition = ref(null), erreur = ref('');
const jour = (e) => new Date((e.statut === 'reglee' ? e.reglee_le : e.date_echeance) + 'T12:00:00').getDate();
const mois = (e) => new Date((e.statut === 'reglee' ? e.reglee_le : e.date_echeance) + 'T12:00:00').toLocaleDateString('fr-FR', { month: 'short' });
const retard = (e) => Math.round((new Date(aujourdhui()) - new Date(e.date_echeance)) / 86400000);
const totaux = computed(() => {
  const t = { retard: 0, payer: 0, encaisser: 0 };
  if (onglet.value !== 'a_venir') return t;
  for (const e of liste.value) { if (e.montant == null) continue; if (e.en_retard && e.sens === 'payer') t.retard += e.montant; else if (e.sens === 'payer') t.payer += e.montant; else t.encaisser += e.montant; }
  return t;
});
async function charger() { liste.value = await api.get('/echeances' + qs({ chantier: props.chantierId, statut: onglet.value })).catch(() => []); }
async function enregistrer() {
  erreur.value = '';
  try {
    if (edition.value.id) await api.put(`/echeances/${edition.value.id}`, edition.value);
    else await api.post(`/chantiers/${props.chantierId}/echeances`, edition.value);
    edition.value = null; toast('Échéance enregistrée'); await charger(); emit('change');
  } catch (e) { erreur.value = e.message; }
}
// Règlement : date, mode, n° et compte bancaire (ou caisse) — l'opération arrive dans la banque
const reglement = ref(null), comptes = ref([]), fournisseurs = ref([]);
async function regler(e) {
  if (!comptes.value.length) comptes.value = await api.get('/banque/comptes/choix').catch(() => []);
  const especes = e.mode === 'espèces';
  const defaut = comptes.value.find((c) => (especes ? c.type === 'caisse' : c.principal)) || comptes.value.find((c) => c.type === 'banque') || null;
  erreur.value = '';
  reglement.value = { e, date: aujourdhui(), mode: e.mode || null, reference: e.reference || '', compte_id: defaut?.id || null };
}
async function confirmerReglement() {
  const r = reglement.value; erreur.value = '';
  try {
    await api.post(`/echeances/${r.e.id}/regler`, { date: r.date, mode: r.mode, reference: r.reference, compte_id: r.compte_id });
    reglement.value = null; toast(r.e.sens === 'encaisser' ? 'Encaissement enregistré' : 'Règlement enregistré'); await charger(); emit('change');
  } catch (x) { erreur.value = x.message; }
}
watch(() => reglement.value?.mode, (m) => { if (!reglement.value || !comptes.value.length) return; if (m === 'espèces') { const c = comptes.value.find((x) => x.type === 'caisse'); if (c) reglement.value.compte_id = c.id; } });
watch(edition, async (v) => { if (v && !fournisseurs.value.length && (can('fournisseurs', 'voir') || can('factures', 'voir'))) fournisseurs.value = await api.get('/fournisseurs').catch(() => []); });
async function annuler() {
  if (!(await confirmDialog('Annuler cette échéance ?', 'Annuler l\'échéance'))) return;
  try { await api.del(`/echeances/${edition.value.id}`); edition.value = null; await charger(); emit('change'); } catch (x) { erreur.value = x.message; }
}
onMounted(charger); watch(onglet, charger); watch(() => state.version, charger);
</script>
<style scoped>
.echeance { display: flex; gap: 14px; align-items: center; padding: 12px 0; border-top: 1px solid var(--trait-2); }
.echeance .date { width: 52px; flex: none; text-align: center; border-radius: 12px; background: var(--fond); padding: 6px 0; display: flex; flex-direction: column; line-height: 1.1; }
.echeance .date b { font-family: var(--titre); font-size: 22px; font-weight: 400; }
.echeance .date span { font-size: 11px; text-transform: uppercase; color: var(--texte-2); }
.echeance.retard .date { background: var(--rouge-fond); color: var(--rouge-encre); }
.echeance.encaisser .date { background: var(--vert-fond); }
</style>
