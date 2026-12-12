<template>
  <div class="page" style="max-width: 1250px">
    <div class="titre-page">
      <div><div class="surtitre">Trésorerie</div><h1 style="margin-top: 6px">Banque et caisse</h1></div>
      <div class="ligne" style="gap: 8px; flex-wrap: wrap">
        <button v-if="can('banque', 'ajouter') && compte" class="btn or" @click="nouvelleOperation()"><Icone nom="plus" />Opération</button>
        <button v-if="can('banque', 'ajouter')" class="btn" @click="edCompte = { type: 'banque', solde_initial: 0, date_solde_initial: aujourdhui() }"><Icone nom="plus" />Compte</button>
      </div>
    </div>

    <div v-if="!comptes.length && charge" class="vide carte">Aucun compte. Ajoutez vos comptes bancaires et la caisse, avec leur solde de départ.</div>
    <div class="comptes">
      <button v-for="c in comptes" :key="c.id" type="button" class="carte compte" :class="{ actif: compte?.id === c.id, inactif: !c.actif }" @click="choisir(c.id)">
        <div class="entre"><span class="petit discret">{{ c.type === 'caisse' ? 'Caisse' : c.banque || 'Banque' }}{{ c.principal ? ' · principal' : '' }}</span>
          <span v-if="c.a_rapprocher" class="pastille or" :title="c.a_rapprocher + ' opération(s) pas encore vue(s) sur le relevé'">{{ c.a_rapprocher }}</span></div>
        <b>{{ c.nom }}</b>
        <div class="nb grand" :style="{ color: c.solde < 0 ? 'var(--rouge)' : '' }">{{ dhs(c.solde, 2) }}</div>
        <div v-if="c.type === 'banque'" class="petit discret">rapproché : {{ dhs(c.solde_rapproche, 2) }}{{ c.dernier_rapprochement ? ' au ' + jj(c.dernier_rapprochement) : '' }}</div>
      </button>
    </div>

    <template v-if="compte">
      <div class="carte" style="margin-top: 14px">
        <div class="entre" style="flex-wrap: wrap; gap: 10px">
          <div><h2 style="margin: 0">{{ compte.nom }}</h2><div class="petit discret">{{ [compte.agence, compte.rib && 'RIB ' + compte.rib, 'solde de départ ' + dhs(compte.solde_initial, 2) + ' au ' + jj(compte.date_solde_initial)].filter(Boolean).join(' · ') }}
            <button v-if="can('banque', 'modifier')" class="btn lien petit" @click="edCompte = { ...compte }">Modifier</button></div></div>
          <div class="bascules"><button v-for="o in VUES" :key="o[0]" type="button" class="bascule" :class="{ actif: vue === o[0] }" @click="vue = o[0]">{{ o[1] }}</button></div>
        </div>
        <div class="ligne" style="gap: 8px; flex-wrap: wrap; margin: 12px 0">
          <label class="petit">Du <input v-model="du" type="date"></label><label class="petit">au <input v-model="au" type="date"></label>
          <input v-model="recherche" class="champ-recherche" placeholder="Libellé, n° de chèque, tiers" style="flex: 1; min-width: 200px">
        </div>
        <div v-if="data && data.ouverture != null" class="grille g4" style="gap: 8px; margin-bottom: 10px">
          <div><div class="petit discret">Solde au début</div><b class="nb">{{ dhs(data.ouverture, 2) }}</b></div>
          <div><div class="petit discret">Entrées</div><b class="nb" style="color: var(--vert-encre)">+ {{ dhs(data.entrees, 2) }}</b></div>
          <div><div class="petit discret">Sorties</div><b class="nb" style="color: var(--rouge)">− {{ dhs(data.sorties, 2) }}</b></div>
          <div><div class="petit discret">Solde à la fin</div><b class="nb">{{ dhs(data.cloture, 2) }}</b></div>
        </div>

        <div v-if="vue === 'rapprocher'" class="rappro">
          <div class="petit">Cochez les opérations que vous retrouvez sur le relevé de la banque.
            Solde du relevé : <input v-model="soldeReleve" type="number" step="0.01" style="width: 140px" aria-label="Solde du relevé">
            <template v-if="soldeReleve !== ''"> · écart : <b :style="{ color: Math.abs(ecart) > 0.004 ? 'var(--rouge)' : 'var(--vert-encre)' }">{{ dhs(ecart, 2) }}</b></template></div>
          <div class="ligne" style="gap: 8px; margin-top: 8px; flex-wrap: wrap">
            <input v-model="releve" placeholder="Référence du relevé (ex. relevé 11/2026)" maxlength="60" style="min-width: 240px">
            <button class="btn noir" :disabled="!coches.length" @click="rapprocher(true)">Rapprocher {{ coches.length || '' }} opération(s)</button>
          </div>
        </div>

        <div class="defile">
          <table class="tableau" style="min-width: 900px">
            <thead><tr><th v-if="vue !== 'toutes'"></th><th>Date</th><th>Libellé</th><th>Nature</th><th>Tiers / chantier</th><th class="d">Débit</th><th class="d">Crédit</th><th v-if="data?.ouverture != null" class="d">Solde</th><th></th></tr></thead>
            <tbody>
              <tr v-for="o in data?.operations || []" :key="o.id" :class="{ annulee: o.annulee }">
                <td v-if="vue !== 'toutes'"><input v-if="!o.annulee && (vue === 'rapprocher' ? !o.rapproche : o.rapproche)" v-model="coches" type="checkbox" :value="o.id" :aria-label="'Cocher ' + o.libelle"></td>
                <td class="nb">{{ jj(o.date_operation) }}</td>
                <td><b>{{ o.libelle }}</b><div class="petit discret">{{ [o.mode, o.reference && 'n° ' + o.reference, o.compte_lie && (o.sens === 'debit' ? '→ ' : '← ') + o.compte_lie].filter(Boolean).join(' · ') }}</div></td>
                <td class="petit">{{ libNature(o.nature) }}</td>
                <td class="petit">{{ [o.client_nom || o.fournisseur_nom || o.tiers, o.chantier_nom].filter(Boolean).join(' · ') || '—' }}</td>
                <td class="d nb" style="color: var(--rouge)">{{ o.sens === 'debit' ? nombre(o.montant) : '' }}</td>
                <td class="d nb" style="color: var(--vert-encre)">{{ o.sens === 'credit' ? nombre(o.montant) : '' }}</td>
                <td v-if="data?.ouverture != null" class="d nb">{{ nombre(o.solde) }}</td>
                <td class="d" style="white-space: nowrap">
                  <span v-if="o.rapproche" class="pastille vert" :title="o.releve || ''">✓ relevé</span>
                  <button v-else-if="!o.echeance_id && !o.annulee && can('banque', 'modifier')" class="btn lien petit" @click="modifier(o)">Modifier</button>
                </td>
              </tr>
              <tr v-if="data && !data.operations.length"><td colspan="9" class="vide">Aucune opération.</td></tr>
            </tbody>
          </table>
        </div>
        <div v-if="vue === 'rapprochees' && coches.length" class="ligne" style="margin-top: 8px"><button class="btn" @click="rapprocher(false)">Retirer {{ coches.length }} opération(s) du rapprochement</button></div>
      </div>
    </template>

    <!-- Opération -->
    <div v-if="op" class="voile" @click.self="op = null">
      <form class="fenetre" role="dialog" aria-modal="true" @submit.prevent="enregistrerOperation">
        <div class="entre"><h2>{{ op.id ? 'Modifier l\'opération' : 'Nouvelle opération' }}</h2><button type="button" class="btn rond" aria-label="Fermer" @click="op = null"><Icone nom="fermer" /></button></div>
        <div class="formulaire">
          <label class="champ large">Nature<select v-model="op.nature" required :disabled="op.virement_id">
            <optgroup label="Sorties"><option v-for="n in natures.filter((x) => x.sens === 'debit')" :key="n.code" :value="n.code">{{ n.libelle }}</option></optgroup>
            <optgroup label="Entrées"><option v-for="n in natures.filter((x) => x.sens === 'credit')" :key="n.code" :value="n.code">{{ n.libelle }}</option></optgroup>
            <optgroup label="Autres"><option v-for="n in natures.filter((x) => !x.sens)" :key="n.code" :value="n.code">{{ n.libelle }}</option></optgroup></select></label>
          <label v-if="op.nature === 'virement_interne' && !op.id" class="champ large">Vers le compte<select v-model="op.compte_destination_id" required>
            <option v-for="c in comptes.filter((x) => x.id !== op.compte_id && x.actif)" :key="c.id" :value="c.id">{{ c.nom }}</option></select></label>
          <label v-if="op.nature === 'caution'" class="champ">Sens<select v-model="op.sens"><option value="debit">Sortie (caution versée)</option><option value="credit">Entrée (caution restituée)</option></select></label>
          <label class="champ">Date<input v-model="op.date_operation" type="date" required></label>
          <label class="champ">Montant (Dhs)<input v-model="op.montant" type="number" min="0.01" step="0.01" required></label>
          <label v-if="op.nature !== 'virement_interne'" class="champ large">Libellé<input v-model="op.libelle" maxlength="200" :placeholder="libNature(op.nature)"></label>
          <label class="champ">Mode<select v-model="op.mode"><option :value="null">—</option><option v-for="m in MODES" :key="m">{{ m }}</option></select></label>
          <label class="champ">Référence<input v-model="op.reference" maxlength="60" placeholder="n° de chèque, de virement…"></label>
          <template v-if="op.nature !== 'virement_interne'">
            <label class="champ">Tiers<input v-model="op.tiers" maxlength="200" placeholder="banque, associé, administration…"></label>
            <label class="champ">Chantier (facultatif)<select v-model="op.chantier_id"><option :value="null">—</option><option v-for="ch in chantiers" :key="ch.id" :value="ch.id">{{ ch.nom }}</option></select></label>
          </template>
        </div>
        <div v-if="erreur" class="alerte">{{ erreur }}</div>
        <div class="pied-fenetre">
          <button v-if="op.id && can('banque', 'supprimer')" type="button" class="btn danger" style="margin-right: auto" @click="annulerOperation">Annuler l'opération</button>
          <button type="button" class="btn" @click="op = null">Fermer</button><button class="btn noir">Enregistrer</button></div>
      </form>
    </div>

    <!-- Compte -->
    <div v-if="edCompte" class="voile" @click.self="edCompte = null">
      <form class="fenetre" role="dialog" aria-modal="true" @submit.prevent="enregistrerCompte">
        <div class="entre"><h2>{{ edCompte.id ? 'Modifier le compte' : 'Nouveau compte' }}</h2><button type="button" class="btn rond" aria-label="Fermer" @click="edCompte = null"><Icone nom="fermer" /></button></div>
        <div class="bascules"><button type="button" class="bascule" :class="{ actif: edCompte.type === 'banque' }" @click="edCompte.type = 'banque'">Compte bancaire</button>
          <button type="button" class="bascule" :class="{ actif: edCompte.type === 'caisse' }" @click="edCompte.type = 'caisse'">Caisse</button></div>
        <div class="formulaire">
          <label class="champ large">Nom<input v-model="edCompte.nom" required maxlength="120" :placeholder="edCompte.type === 'caisse' ? 'Caisse du siège' : 'Attijariwafa — compte courant'"></label>
          <template v-if="edCompte.type === 'banque'">
            <label class="champ">Banque<input v-model="edCompte.banque" maxlength="80"></label>
            <label class="champ">Agence<input v-model="edCompte.agence" maxlength="80"></label>
            <label class="champ large">RIB (24 chiffres)<input v-model="edCompte.rib" maxlength="30" inputmode="numeric"></label>
          </template>
          <label class="champ">Solde de départ<input v-model="edCompte.solde_initial" type="number" step="0.01"></label>
          <label class="champ">À la date du<input v-model="edCompte.date_solde_initial" type="date"></label>
          <label class="champ"><span><input v-model="edCompte.principal" type="checkbox"> Compte principal (proposé par défaut)</span></label>
          <label v-if="edCompte.id" class="champ"><span><input v-model="edCompte.actif" type="checkbox"> Compte actif</span></label>
        </div>
        <div v-if="erreur" class="alerte">{{ erreur }}</div>
        <div class="pied-fenetre"><button type="button" class="btn" @click="edCompte = null">Annuler</button><button class="btn noir">Enregistrer</button></div>
      </form>
    </div>
  </div>
</template>
<script setup>
import { ref, computed, watch, onMounted } from 'vue';
import { api, qs } from '../api.js';
import { can, toast, confirmDialog } from '../store.js';
import { dhs, nombre, jj, aujourdhui } from '../utils.js';
import Icone from '../components/Icone.vue';

const MODES = ['virement', 'chèque', 'prélèvement', 'traite', 'espèces', 'carte'];
const VUES = [['toutes', 'Opérations'], ['rapprocher', 'À rapprocher'], ['rapprochees', 'Rapprochées']];
const comptes = ref([]), compte = ref(null), data = ref(null), natures = ref([]), chantiers = ref([]), charge = ref(false);
const vue = ref('toutes'), du = ref(''), au = ref(''), recherche = ref(''), coches = ref([]), releve = ref(''), soldeReleve = ref('');
const op = ref(null), edCompte = ref(null), erreur = ref('');
const libNature = (c) => natures.value.find((n) => n.code === c)?.libelle || c;

async function chargerComptes() {
  comptes.value = await api.get('/banque/comptes').catch(() => []); charge.value = true;
  if (compte.value) compte.value = comptes.value.find((c) => c.id === compte.value.id) || null;
  if (!compte.value && comptes.value.length) compte.value = comptes.value.find((c) => c.principal) || comptes.value[0];
}
async function chargerOperations() {
  if (!compte.value) return;
  coches.value = [];
  data.value = await api.get('/banque/operations' + qs({ compte: compte.value.id, du: du.value, au: au.value, q: recherche.value,
    rapproche: vue.value === 'rapprocher' ? '0' : vue.value === 'rapprochees' ? '1' : '' })).catch((e) => { toast(e.message); return null; });
}
const choisir = (id) => { compte.value = comptes.value.find((c) => c.id === id); };
let t = null;
watch([compte, vue, du, au], chargerOperations);
watch(recherche, () => { clearTimeout(t); t = setTimeout(chargerOperations, 300); });

// Rapprochement : solde du relevé = solde rapproché + opérations cochées
const ecart = computed(() => {
  const coche = (data.value?.operations || []).filter((o) => coches.value.includes(o.id)).reduce((s, o) => s + (o.sens === 'credit' ? 1 : -1) * Number(o.montant), 0);
  return Math.round((Number(soldeReleve.value) - (Number(compte.value?.solde_rapproche || 0) + coche)) * 100) / 100;
});
async function rapprocher(oui) {
  try { await api.post('/banque/rapprocher', { ids: coches.value, rapproche: oui, releve: releve.value }); toast(oui ? 'Opérations rapprochées' : 'Rapprochement retiré'); await chargerComptes(); await chargerOperations(); }
  catch (e) { toast(e.message); }
}

function nouvelleOperation() { erreur.value = ''; op.value = { compte_id: compte.value.id, nature: 'frais_bancaires', date_operation: aujourdhui(), montant: '', libelle: '', mode: 'prélèvement', reference: '', tiers: '', chantier_id: null, sens: 'debit' }; }
function modifier(o) { erreur.value = ''; op.value = { ...o }; }
async function enregistrerOperation() {
  erreur.value = '';
  try {
    if (op.value.id) await api.put('/banque/operations/' + op.value.id, op.value); else await api.post('/banque/operations', op.value);
    op.value = null; toast('Opération enregistrée'); await chargerComptes(); await chargerOperations();
  } catch (e) { erreur.value = e.message; }
}
async function annulerOperation() {
  if (!(await confirmDialog(`Annuler l'opération « ${op.value.libelle} » ?${op.value.virement_id ? ' Le virement est annulé sur les deux comptes.' : ''}`, 'Annuler l\'opération'))) return;
  try { await api.del('/banque/operations/' + op.value.id); op.value = null; await chargerComptes(); await chargerOperations(); } catch (e) { erreur.value = e.message; }
}
async function enregistrerCompte() {
  erreur.value = '';
  try {
    const r = edCompte.value.id ? await api.put('/banque/comptes/' + edCompte.value.id, edCompte.value) : await api.post('/banque/comptes', edCompte.value);
    edCompte.value = null; toast('Compte enregistré'); await chargerComptes(); choisir(r.id);
  } catch (e) { erreur.value = e.message; }
}
onMounted(async () => {
  natures.value = await api.get('/banque/natures').catch(() => []);
  chantiers.value = await api.get('/chantiers').catch(() => []);
  await chargerComptes();
});
</script>
<style scoped>
.comptes { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 12px; }
.compte { text-align: left; cursor: pointer; display: flex; flex-direction: column; gap: 4px; border: 2px solid transparent; font: inherit; color: inherit; }
.compte.actif { border-color: var(--noir, #111); }
.compte.inactif { opacity: .55; }
.grand { font-size: 20px; }
.rappro { background: var(--fond); border-radius: 12px; padding: 12px 14px; margin-bottom: 10px; }
tr.annulee td { text-decoration: line-through; opacity: .5; }
</style>
