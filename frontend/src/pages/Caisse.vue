<template>
  <div class="page" style="max-width: 1300px">
    <div class="titre-page">
      <div><div class="surtitre">Trésorerie</div><h1 style="margin-top: 6px">Registre de caisse</h1>
        <div class="petit discret">Toutes les recettes et dépenses de la caisse, avec le solde après chaque opération.</div></div>
      <div class="ligne no-print" style="gap: 8px; flex-wrap: wrap">
        <button class="btn" @click="exporter">Exporter (CSV)</button>
        <button class="btn" @click="imprimer">Imprimer</button>
        <button v-if="peutValider" class="btn" @click="ouvrirReglages"><Icone nom="reglages" />Réglages</button>
        <template v-if="can('caisse', 'ajouter')">
          <button class="btn" style="color: var(--vert-encre)" @click="nouvelle('recette')"><Icone nom="plus" />Recette</button>
          <button class="btn or" @click="nouvelle('depense')"><Icone nom="plus" />Dépense</button></template>
      </div>
    </div>

    <div class="carte no-print ligne" style="gap: 8px; flex-wrap: wrap; padding: 12px 14px">
      <select v-model="periode" aria-label="Période" class="filtre"><option value="mois">Ce mois</option><option value="mois_prec">Mois dernier</option><option value="annee">Cette année</option>
        <option value="tout">Tout</option><option value="perso">Période choisie</option></select>
      <label class="petit">Du <input v-model="du" type="date" class="filtre" @change="periode = 'perso'"></label>
      <label class="petit">au <input v-model="au" type="date" class="filtre" @change="periode = 'perso'"></label>
      <select v-model="sens" aria-label="Sens" class="filtre"><option value="">Recettes et dépenses</option><option value="recette">Recettes</option><option value="depense">Dépenses</option></select>
      <select v-model="chantier" aria-label="Affectation" class="filtre"><option value="">Tous chantiers et frais généraux</option><option value="fg">Frais généraux</option>
        <option v-for="c in chantiers" :key="c.id" :value="c.id">{{ c.nom }}</option></select>
      <select v-model="categorie" aria-label="Catégorie" class="filtre"><option value="">Toutes catégories</option>
        <optgroup label="Recettes"><option v-for="c in cats.filter((x) => x.sens === 'recette')" :key="c.id" :value="c.id">{{ c.libelle }}</option></optgroup>
        <optgroup label="Dépenses"><option v-for="c in cats.filter((x) => x.sens === 'depense')" :key="c.id" :value="c.id">{{ c.libelle }}</option></optgroup></select>
      <input v-model="recherche" placeholder="Libellé, tiers, n° de pièce…" class="filtre" style="flex: 1; min-width: 180px">
      <button type="button" class="btn petit" @click="ordre = ordre === 'recent' ? 'ancien' : 'recent'">{{ ordre === 'recent' ? '↓ Plus récentes d\'abord' : '↑ Plus anciennes d\'abord' }}</button>
    </div>

    <div v-if="data" class="grille g4" style="gap: 12px; margin: 14px 0">
      <div class="carte"><div class="petit discret">{{ du ? 'Solde au ' + jj(du) : 'Solde d\'ouverture' }}</div><b class="nb grand">{{ dhs(data.solde_debut, 2) }}</b>
        <div class="petit discret">{{ du ? 'avant la période' : 'au ' + jj(data.ouverture.date) }}</div></div>
      <div class="carte"><div class="petit discret">Recettes</div><b class="nb grand" style="color: var(--vert-encre)">{{ dhs(data.recettes, 2) }}</b></div>
      <div class="carte"><div class="petit discret">Dépenses</div><b class="nb grand" style="color: var(--rouge)">{{ dhs(data.depenses, 2) }}</b></div>
      <div class="carte"><div class="petit discret">{{ au ? 'Solde au ' + jj(au) : 'Solde actuel' }}</div><b class="nb grand" :style="{ color: data.solde_fin < 0 ? 'var(--rouge)' : '' }">{{ dhs(data.solde_fin, 2) }}</b>
        <div class="petit discret">solde actuel de la caisse : {{ dhs(data.solde_actuel, 2) }}</div></div>
    </div>

    <div v-if="data && (data.a_valider || aValider)" class="info no-print" style="margin-bottom: 12px; display: flex; gap: 10px; align-items: center; flex-wrap: wrap">
      <span><b>{{ data.a_valider }}</b> opération(s) en attente de validation.</span>
      <button class="btn petit" @click="aValider = !aValider">{{ aValider ? 'Afficher toutes les opérations' : 'Afficher seulement celles à valider' }}</button>
      <button v-if="peutValider && selection.size" class="btn petit noir" @click="valider([...selection])">✓ Valider la sélection ({{ selection.size }})</button>
    </div>

    <div class="carte" style="padding: 0"><div class="defile" style="border-radius: 16px">
      <table class="tableau" style="min-width: 900px">
        <thead><tr><th v-if="peutValider" class="no-print" style="width: 34px"><input type="checkbox" :checked="toutCoche" :disabled="!selectionnables.length" aria-label="Tout sélectionner" @change="cocherTout($event.target.checked)"></th>
          <th>Date</th><th>Libellé</th><th class="d">Recettes</th><th class="d">Dépenses</th><th class="d">Solde</th><th>Remarque</th><th class="no-print"></th></tr></thead>
        <tbody>
          <tr v-for="e in lignes" :key="e.id">
            <td v-if="peutValider" class="no-print"><input v-if="!e.valide_le" type="checkbox" :checked="selection.has(e.id)" :aria-label="'Sélectionner ' + e.libelle" @change="cocher(e, $event.target.checked)"></td>
            <td style="white-space: nowrap">{{ jj(e.date) }}</td>
            <td><b>{{ e.libelle }}</b><div class="puces">
              <span class="pastille" :class="e.chantier_id ? '' : 'or'">{{ e.chantier_nom || 'Frais généraux' }}<template v-if="e.poste_libelle"> · {{ e.poste_libelle }}</template></span>
              <span v-if="e.categorie" class="pastille">{{ e.categorie }}</span>
              <span v-if="e.rh_paie_id" class="pastille or">Règlement de paie</span>
              <span v-if="e.tiers" class="pastille">{{ e.tiers }}</span>
              <span v-if="e.mode !== 'especes'" class="pastille">{{ MODES[e.mode] }}<template v-if="e.reference"> · n° {{ e.reference }}</template></span>
              <span v-else-if="e.reference" class="pastille">Pièce n° {{ e.reference }}</span>
              <span class="pastille" :title="'saisi le ' + quand(e.cree_le) + (e.modifie_le ? ' · modifié par ' + e.modifie_par_nom : '')">{{ e.saisi_par || '—' }}<template v-if="e.modifie_le"> · modifié</template></span>
              <span v-if="e.valide_le" class="pastille vert">✓ validée · {{ e.valide_par_nom }}</span><span v-else class="pastille rouge">à valider</span></div></td>
            <td class="d nb" style="color: var(--vert-encre)">{{ e.sens === 'recette' ? nombre(e.montant) : '' }}</td>
            <td class="d nb" style="color: var(--rouge)">{{ e.sens === 'depense' ? nombre(e.montant) : '' }}</td>
            <td class="d nb"><b :style="{ color: e.solde < 0 ? 'var(--rouge)' : '' }">{{ nombre(e.solde) }}</b></td>
            <td class="petit discret">{{ e.remarque }}</td>
            <td class="no-print" style="white-space: nowrap">
              <template v-if="!e.valide_le">
                <button v-if="peutValider" class="btn petit noir" @click="valider([e.id])">✓ Valider</button>
                <button v-if="can('caisse', 'modifier')" class="btn lien petit" @click="modifier(e)">Modifier</button>
                <button v-if="can('caisse', 'supprimer')" class="btn lien petit" style="color: var(--rouge)" @click="supprimer(e)">Supprimer</button></template>
              <button v-else-if="peutValider" class="btn lien petit" @click="devalider(e)">Retirer la validation</button></td>
          </tr>
          <tr v-if="data && !lignes.length"><td :colspan="peutValider ? 8 : 7" class="vide">Aucune opération sur cette période.</td></tr>
        </tbody>
      </table>
    </div></div>

    <!-- Saisie d'une opération -->
    <div v-if="op" class="voile" @click.self="op = null">
      <form class="fenetre" role="dialog" aria-modal="true" style="max-width: 620px" @submit.prevent="enregistrer">
        <div class="entre"><h2>{{ op.id ? 'Modifier l\'opération' : op.sens === 'recette' ? 'Nouvelle recette' : 'Nouvelle dépense' }}</h2>
          <button type="button" class="btn rond" aria-label="Fermer" @click="op = null"><Icone nom="fermer" /></button></div>
        <div class="bascules"><button type="button" class="bascule" :class="{ actif: op.sens === 'recette' }" @click="op.sens = 'recette'">Recette (entrée)</button>
          <button type="button" class="bascule" :class="{ actif: op.sens === 'depense' }" @click="op.sens = 'depense'">Dépense (sortie)</button></div>
        <div class="formulaire">
          <label class="champ">Date<input v-model="op.date_ecriture" type="date" required></label>
          <label class="champ">Montant (Dhs)<input v-model="op.montant" type="number" min="0.01" step="0.01" required></label>
          <label class="champ large">Libellé<input v-model="op.libelle" maxlength="200" required :placeholder="op.sens === 'recette' ? 'Ex. Alimentation de la caisse' : 'Ex. Achat ciment, gasoil, avance ouvrier…'"></label>
          <label class="champ">Catégorie<select v-model="op.categorie_id"><option value="">—</option><option v-for="c in catsSens(op.sens)" :key="c.id" :value="c.id">{{ c.libelle }}</option></select></label>
          <label class="champ">{{ op.sens === 'recette' ? 'Reçu de' : 'Payé à' }}<input v-model="op.tiers" maxlength="200" placeholder="Client, fournisseur, ouvrier…"></label>
          <label v-if="op.sens === 'depense' && dus.length" class="champ large">Régler une paie (RH)<select v-model="op.rh_lien" @change="choisirDu">
            <option value="">Non — dépense libre</option><option v-for="d in dus" :key="d.id" :value="d.id">{{ d.label }} · reste {{ dhs(d.reste, 2) }}</option></select></label>
          <div v-if="op.rh_lien" class="large petit discret">Règlement de paie : imputé en frais généraux, catégorie « Salaires du personnel » si aucune n'est choisie. La charge a déjà été comptée à la validation de la paie.</div>
          <label v-if="!op.rh_lien" class="champ">Affectation<select v-model="op.chantier_id"><option value="">Frais généraux</option><option v-for="c in chantiers" :key="c.id" :value="c.id">{{ c.nom }}</option></select></label>
          <label v-if="op.sens === 'depense' && op.chantier_id && !op.rh_lien" class="champ">Poste du budget<select v-model="op.poste_id"><option value="">Frais divers</option>
            <option v-for="p in postes" :key="p.id" :value="p.id">{{ p.libelle }}</option></select></label>
          <label class="champ">Mode<select v-model="op.mode"><option v-for="(l, k) in MODES" :key="k" :value="k">{{ l }}</option></select></label>
          <label class="champ">{{ op.mode === 'especes' ? 'N° de pièce' : 'N° de chèque / réf.' }}<input v-model="op.reference" maxlength="60" placeholder="facultatif"></label>
          <label class="champ large">Remarque<input v-model="op.remarque" maxlength="500"></label>
          <div v-if="op.sens === 'depense' && op.chantier_id && !op.rh_lien" class="large petit discret">La dépense est comptée dans le budget du chantier, sur le poste choisi.</div>
        </div>
        <div v-if="erreur" class="alerte">{{ erreur }}</div>
        <div class="pied-fenetre"><button type="button" class="btn" @click="op = null">Annuler</button><button class="btn noir" :disabled="envoi">Enregistrer</button></div>
      </form>
    </div>

    <!-- Réglages : solde d'ouverture et catégories -->
    <div v-if="reglages" class="voile" @click.self="reglages = null">
      <div class="fenetre" role="dialog" aria-modal="true" style="max-width: 760px; max-height: 92vh; overflow-y: auto">
        <div class="entre"><h2>Réglages du registre</h2><button type="button" class="btn rond" aria-label="Fermer" @click="reglages = null"><Icone nom="fermer" /></button></div>
        <form class="ligne" style="gap: 8px; flex-wrap: wrap; align-items: flex-end" @submit.prevent="enregistrerOuverture">
          <label class="champ" style="width: 180px">Solde d'ouverture (Dhs)<input v-model="reglages.solde" type="number" step="0.01"></label>
          <label class="champ" style="width: 170px">À la date du<input v-model="reglages.date" type="date" required></label>
          <button class="btn noir">Enregistrer</button>
        </form>
        <div class="petit discret">L'argent présent dans la caisse au démarrage du registre. Les opérations commencent à cette date.</div>
        <div class="grille g2" style="gap: 16px">
          <div v-for="s in ['recette', 'depense']" :key="s"><div class="etiquette" style="margin-bottom: 6px">Catégories de {{ s === 'recette' ? 'recettes' : 'dépenses' }}</div>
            <div v-for="c in cats.filter((x) => x.sens === s)" :key="c.id" class="entre petit" style="padding: 5px 0; border-bottom: 1px solid var(--trait-2)" :style="{ opacity: c.actif ? 1 : 0.5 }">
              <span>{{ c.libelle }}<span v-if="c.nb" class="discret"> · {{ c.nb }}</span></span>
              <button type="button" class="btn lien petit" @click="basculerCategorie(c)">{{ c.actif ? 'Retirer' : 'Rétablir' }}</button></div></div>
        </div>
        <form class="ligne" style="gap: 8px; flex-wrap: wrap; align-items: flex-end" @submit.prevent="ajouterCategorie">
          <label class="champ" style="width: 150px">Sens<select v-model="reglages.sensNouvelle"><option value="depense">Dépense</option><option value="recette">Recette</option></select></label>
          <label class="champ" style="flex: 1; min-width: 180px">Nouvelle catégorie<input v-model="reglages.nouvelle" maxlength="80" required></label>
          <button class="btn">Ajouter</button>
        </form>
      </div>
    </div>
  </div>
</template>

<script setup>
// Registre de caisse : recettes et dépenses saisies librement, affectées à un chantier ou aux frais généraux, solde courant, visa de la direction.
import { ref, computed, watch, onMounted } from 'vue';
import { api, qs } from '../api.js';
import { can, toast, notify, confirmDialog } from '../store.js';
import { dhs, jj, nombre, quand, aujourdhui } from '../utils.js';
import Icone from '../components/Icone.vue';

const MODES = { especes: 'Espèces', cheque: 'Chèque', virement: 'Virement', effet: 'Effet' };
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function bornes(p) {
  const d = new Date(), y = d.getFullYear(), m = d.getMonth();
  if (p === 'mois') return [iso(new Date(y, m, 1)), iso(new Date(y, m + 1, 0))];
  if (p === 'mois_prec') return [iso(new Date(y, m - 1, 1)), iso(new Date(y, m, 0))];
  if (p === 'annee') return [`${y}-01-01`, `${y}-12-31`];
  if (p === 'tout') return ['', ''];
  return null;
}
const periode = ref('mois');
const [d0, a0] = bornes('mois');
const du = ref(d0), au = ref(a0), recherche = ref(''), sens = ref(''), categorie = ref(''), chantier = ref(''), aValider = ref(false), ordre = ref('recent');
const data = ref(null), cats = ref([]), chantiers = ref([]), postes = ref([]), op = ref(null), reglages = ref(null), selection = ref(new Set()), erreur = ref(''), envoi = ref(false);
const peutValider = computed(() => can('caisse', 'valider'));

async function charger() {
  selection.value = new Set();
  data.value = await api.get('/caisse' + qs({ du: du.value, au: au.value, q: recherche.value, sens: sens.value, categorie: categorie.value, chantier: chantier.value, a_valider: aValider.value ? '1' : '' }))
    .catch((e) => { notify(e.message); return null; });
}
const chargerCats = async () => { cats.value = await api.get('/caisse/categories?tous=1').catch(() => []); };
watch(periode, (p) => { const b = bornes(p); if (b) [du.value, au.value] = b; });
let t = null;
watch([du, au, sens, categorie, chantier, aValider], charger);
watch(recherche, () => { clearTimeout(t); t = setTimeout(charger, 300); });
const lignes = computed(() => { const l = data.value?.ecritures || []; return ordre.value === 'recent' ? [...l].reverse() : l; });
const catsSens = (s) => cats.value.filter((c) => c.sens === s && c.actif);
const selectionnables = computed(() => lignes.value.filter((e) => !e.valide_le));
const toutCoche = computed(() => selectionnables.value.length > 0 && selectionnables.value.every((e) => selection.value.has(e.id)));
function cocher(e, on) { const s = new Set(selection.value); if (on) s.add(e.id); else s.delete(e.id); selection.value = s; }
const cocherTout = (on) => { selection.value = on ? new Set(selectionnables.value.map((e) => e.id)) : new Set(); };

// Postes du chantier choisi (affectation d'une dépense)
watch(() => op.value?.chantier_id, async (id, avant) => {
  postes.value = id ? (await api.get(`/chantiers/${id}/postes`).catch(() => [])).filter((p) => !['main_oeuvre'].includes(p.code)) : [];
  if (op.value && avant !== undefined && id !== avant) op.value.poste_id = '';
});
watch(() => op.value?.sens, (s, avant) => { if (op.value && avant && s !== avant) op.value.categorie_id = ''; });
// Paies RH validées restant à régler (salaire de chaque employé, CNSS, IR)
const dus = ref([]);
const lienRh = (e) => (e.rh_paie_id ? `${e.rh_paie_id}:${e.rh_poste}${e.rh_bulletin_id ? ':' + e.rh_bulletin_id : ''}` : '');
async function chargerDus(ecriture) { dus.value = can('caisse', 'ajouter') ? await api.get('/rh/dus' + qs({ inclure_ecriture: ecriture })).catch(() => []) : []; }
function choisirDu() {
  const d = dus.value.find((x) => x.id === op.value.rh_lien); if (!d) return;
  op.value.chantier_id = ''; op.value.poste_id = '';
  if (!op.value.id) { op.value.libelle = op.value.libelle || d.libelle; op.value.montant = op.value.montant || d.reste; }
}
const nouvelle = (s, pre = {}) => { erreur.value = ''; chargerDus(); op.value = { sens: s, date_ecriture: aujourdhui(), montant: '', libelle: '', mode: 'especes', reference: '', categorie_id: '', tiers: '', remarque: '', chantier_id: '', poste_id: '', rh_lien: '', ...pre }; };
const modifier = (e) => { erreur.value = ''; chargerDus(e.id); op.value = { ...e, date_ecriture: e.date, categorie_id: e.categorie_id || '', chantier_id: e.chantier_id || '', poste_id: e.poste_id || '', rh_lien: lienRh(e) }; };
async function enregistrer() {
  erreur.value = ''; envoi.value = true;
  try {
    const [rp, rposte, rb] = (op.value.sens === 'depense' && op.value.rh_lien ? op.value.rh_lien : '').split(':');
    const corps = { ...op.value, categorie_id: op.value.categorie_id || null, chantier_id: op.value.chantier_id || null, poste_id: op.value.poste_id || null,
      rh_paie_id: rp || null, rh_poste: rposte || null, rh_bulletin_id: rb || null };
    if (op.value.id) await api.put('/caisse/' + op.value.id, corps); else await api.post('/caisse', corps);
    toast(op.value.id ? 'Opération modifiée' : 'Opération enregistrée'); op.value = null; await charger();
  } catch (e) { erreur.value = e.message; } finally { envoi.value = false; }
}
async function supprimer(e) {
  if (!(await confirmDialog(`Supprimer « ${e.libelle} » (${dhs(e.montant, 2)}) ? Le solde sera recalculé.`, 'Supprimer'))) return;
  try { await api.del('/caisse/' + e.id); await charger(); } catch (x) { notify(x.message); }
}
async function valider(ids) {
  if (!ids.length) return;
  if (ids.length > 1 && !(await confirmDialog(`Valider ${ids.length} opérations ? Une opération validée ne peut plus être modifiée ni supprimée sans retirer d'abord la validation.`, 'Valider'))) return;
  try { await api.post('/caisse/valider', { ids }); await charger(); } catch (x) { notify(x.message); }
}
async function devalider(e) {
  if (!(await confirmDialog(`Retirer la validation de « ${e.libelle} » ? L'opération redeviendra modifiable (noté dans le journal).`, 'Retirer la validation'))) return;
  try { await api.post(`/caisse/${e.id}/devalider`); await charger(); } catch (x) { notify(x.message); }
}
const ouvrirReglages = () => { reglages.value = { solde: data.value?.ouverture.solde ?? 0, date: data.value?.ouverture.date || aujourdhui(), nouvelle: '', sensNouvelle: 'depense' }; };
async function enregistrerOuverture() {
  try { await api.put('/caisse/ouverture', { solde: reglages.value.solde, date: reglages.value.date }); toast('Solde d\'ouverture enregistré'); await charger(); } catch (x) { notify(x.message); }
}
async function ajouterCategorie() {
  try { await api.post('/caisse/categories', { libelle: reglages.value.nouvelle, sens: reglages.value.sensNouvelle }); reglages.value.nouvelle = ''; await chargerCats(); } catch (x) { notify(x.message); }
}
async function basculerCategorie(c) { try { await api.put('/caisse/categories/' + c.id, { actif: !c.actif }); await chargerCats(); } catch (x) { notify(x.message); } }

function exporter() {
  const lignesCsv = [['Date', 'Libellé', 'Affectation', 'Poste', 'Catégorie', 'Tiers', 'Mode', 'Référence', 'Recette', 'Dépense', 'Solde', 'Remarque', 'Saisi par', 'Validé par'],
    ...(data.value?.ecritures || []).map((e) => [jj(e.date), e.libelle, e.chantier_nom || 'Frais généraux', e.poste_libelle || '', e.categorie || '', e.tiers || '', MODES[e.mode], e.reference || '',
      e.sens === 'recette' ? e.montant : '', e.sens === 'depense' ? e.montant : '', e.solde, e.remarque || '', e.saisi_par || '', e.valide_par_nom || ''])];
  const csv = lignesCsv.map((r) => r.map((c) => '"' + String(c ?? '').replace(/"/g, '""') + '"').join(';')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `registre-caisse${du.value ? '-' + du.value : ''}.csv`; document.body.appendChild(a); a.click(); a.remove();
}
const imprimer = () => window.print();
onMounted(async () => {
  chantiers.value = (await api.get('/chantiers').catch(() => [])).map((c) => ({ id: c.id, nom: c.nom }));
  await chargerCats(); await charger();
});
</script>

<style scoped>
.filtre { height: 40px; border: 1px solid var(--trait-fort); border-radius: 10px; padding: 0 10px; background: #fff; }
.puces { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 4px; }
.puces .pastille { font-size: 11px; }
</style>
