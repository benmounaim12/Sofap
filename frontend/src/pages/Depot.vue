<template>
  <div class="page">
    <div class="titre-page">
      <div><div class="surtitre">Stock commun</div><h1 style="margin-top: 6px">Dépôt central</h1></div>
      <div class="ligne" style="gap: 8px; flex-wrap: wrap">
        <div class="bascules"><button v-for="o in onglets" :key="o.code" type="button" class="bascule" :class="{ actif: onglet === o.code }" @click="onglet = o.code">{{ o.libelle }}<span v-if="o.code === 'demandes' && enAttente" class="compteur" style="background: var(--or-1)">{{ enAttente }}</span></button></div>
        <button v-if="can('depot', 'ajouter')" class="btn noir" @click="ouvrirDemande()"><Icone nom="plus" />Demande de matériel</button>
      </div>
    </div>

    <template v-if="onglet === 'stock'">
      <div class="ligne" style="margin-bottom: 14px; flex-wrap: wrap">
        <div class="recherche" style="background: var(--carte)"><Icone nom="recherche" /><label class="sr" for="rech-art">Rechercher un article</label><input id="rech-art" v-model="recherche" placeholder="Ciment, fer, coffrage…"></div>
        <label class="coche petit"><input v-model="catalogueComplet" type="checkbox">Catalogue complet (aussi les articles sans stock)</label>
        <span v-if="montants" class="discret">Valeur du stock : <b style="color: var(--encre)">{{ dhs(valeur) }}</b> HT</span>
        <button v-if="can('depot', 'valider')" class="btn" style="margin-left: auto" @click="article = { designation: '', unite: 'u', categorie: '', seuil_alerte: 0 }"><Icone nom="plus" />Article</button>
      </div>
      <div class="defile">
        <table class="tableau" style="min-width: 700px">
          <thead><tr><th>Article</th><th>Catégorie</th><th class="d">Stock</th><th>Unité</th><th v-if="montants" class="d">Coût moyen HT</th><th v-if="montants" class="d">Valeur</th><th></th></tr></thead>
          <tbody>
            <tr v-for="a in filtres" :key="a.id">
              <td><b>{{ a.designation }}</b></td><td class="discret">{{ a.categorie || '—' }}</td>
              <td class="d nb"><span :class="{ 'pastille rouge': a.stock <= a.seuil_alerte }" style="font-weight: 700">{{ nombre(a.stock, a.stock % 1 ? 2 : 0) }}</span></td><td>{{ a.unite }}</td>
              <td v-if="montants" class="d nb">{{ nombre(a.cmup) }}</td><td v-if="montants" class="d nb">{{ nombre(a.valeur, 0) }}</td>
              <td class="d"><button v-if="can('depot', 'valider')" class="btn lien petit" @click="inventaire = { ...a, compte: a.stock }">Inventaire</button>
                <button v-if="can('depot', 'valider')" class="btn lien petit" style="margin-left: 10px" @click="article = { ...a }">Modifier</button></td>
            </tr>
          </tbody>
        </table>
        <div v-if="!filtres.length" class="vide">{{ catalogueComplet || recherche ? 'Aucun article.' : 'Aucun article en stock. Cochez « Catalogue complet » pour voir tout le matériel prédéfini.' }}</div>
      </div>
    </template>

    <template v-if="onglet === 'demandes'">
      <div v-if="!demandes.length" class="vide carte">Aucune demande de matériel.</div>
      <div style="display: flex; flex-direction: column; gap: 12px">
        <div v-for="d in demandes" :key="d.id" class="carte" style="display: flex; flex-direction: column; gap: 10px">
          <div class="entre" style="flex-wrap: wrap"><div><b>{{ d.chantier_nom }}</b> <span class="discret petit">· {{ d.auteur_nom }} · {{ quand(d.cree_le) }}</span></div>
            <span class="pastille" :class="{ or: d.statut === 'demandee', vert: d.statut === 'livree', rouge: d.statut === 'refusee' }">{{ { demandee: 'En attente', livree: 'Livrée', refusee: 'Refusée' }[d.statut] }}</span></div>
          <div v-if="d.note" class="discret">{{ d.note }}</div>
          <table class="tableau">
            <thead><tr><th>Article</th><th class="d">Demandé</th><th class="d">Au dépôt</th><th class="d">{{ d.statut === 'demandee' ? 'À livrer' : 'Livré' }}</th></tr></thead>
            <tbody><tr v-for="l in d.lignes" :key="l.article_id"><td>{{ l.designation }}</td><td class="d nb">{{ nombre(l.quantite, 0) }} {{ l.unite }}</td>
              <td class="d nb" :style="{ color: l.stock < l.quantite ? 'var(--rouge)' : '' }">{{ nombre(l.stock, 0) }}</td>
              <td class="d"><input v-if="d.statut === 'demandee' && can('depot', 'valider')" v-model.number="livraisons[d.id][l.article_id]" type="number" min="0" :max="l.stock" step="any" class="saisie" :aria-label="'Quantité livrée ' + l.designation">
                <span v-else class="nb">{{ l.quantite_livree != null ? nombre(l.quantite_livree, 0) : '—' }}</span></td></tr></tbody>
          </table>
          <div v-if="d.motif_refus" class="discret petit">Motif : {{ d.motif_refus }}</div>
          <div v-if="d.statut === 'demandee' && can('depot', 'valider')" class="pied-fenetre">
            <button class="btn danger" @click="refuser(d)">Refuser</button><button class="btn noir" @click="livrer(d)">Livrer au chantier</button></div>
          <div v-else-if="d.statut === 'demandee' && d.auteur_id === state.me.id" class="pied-fenetre">
            <button class="btn danger" @click="annulerDemande(d)">Annuler ma demande</button></div>
        </div>
      </div>
    </template>

    <div v-if="onglet === 'mouvements'" class="defile">
      <table class="tableau" style="min-width: 760px">
        <thead><tr><th>Date</th><th>Article</th><th class="d">Quantité</th><th>Mouvement</th><th>Par</th></tr></thead>
        <tbody><tr v-for="m in mouvements" :key="m.id"><td>{{ jj(m.jour) }}</td><td>{{ m.designation }}</td>
          <td class="d nb" :style="{ color: m.quantite < 0 ? 'var(--rouge)' : 'var(--vert)' }">{{ m.quantite > 0 ? '+' : '' }}{{ nombre(m.quantite, m.quantite % 1 ? 2 : 0) }} {{ m.unite }}</td>
          <td>{{ m.type === 'sortie' ? `Vers ${m.chantier_nom}` : m.type === 'ajustement' ? `Inventaire${m.note && m.note !== 'Inventaire' ? ' · ' + m.note : ''}` : m.note || 'Entrée' }}</td><td class="discret">{{ m.auteur_nom }}</td></tr></tbody>
      </table>
    </div>

    <div v-if="demande" class="voile" @click.self="demande = null">
      <form class="fenetre" role="dialog" aria-modal="true" @submit.prevent="envoyerDemande">
        <div class="entre"><h2>Demande de matériel</h2><button type="button" class="btn rond" aria-label="Fermer" @click="demande = null"><Icone nom="fermer" /></button></div>
        <label class="champ">Pour le chantier<select v-model="demande.chantier" required><option v-for="c in state.me.chantiers" :key="c.id" :value="c.id">{{ c.nom }}</option></select></label>
        <div v-for="(l, i) in demande.lignes" :key="i" class="ligne" style="align-items: flex-end">
          <div style="flex: 1; display: flex; flex-direction: column; gap: 6px">
          <label class="champ">Matériel<select v-model="l.article_id" required><option value="" disabled>Choisir…</option>
            <optgroup v-for="g in catalogue" :key="g.nom" :label="g.nom">
              <option v-for="a in g.articles" :key="a.id" :value="a.id">{{ a.designation }}{{ a.stock > 0 ? ` (${nombre(a.stock, 0)} ${a.unite} au dépôt)` : ` — ${a.unite}, à acheter` }}</option></optgroup>
            <option value="__autre">➕ Autre matériel (pas dans la liste)…</option></select></label>
          <div v-if="l.article_id === '__autre'" class="ligne" style="gap: 6px; align-items: flex-end">
            <label class="champ" style="flex: 2">Désignation<input v-model="l.designation" required maxlength="200" placeholder="ex. Grillage avertisseur"></label>
            <label class="champ" style="width: 90px">Unité<input v-model="l.unite" required maxlength="20" list="unites-materiel" placeholder="u"></label>
            <label class="champ" style="flex: 1">Catégorie<select v-model="l.categorie"><option value="">Autres</option><option v-for="g in catalogue" :key="g.nom" :value="g.nom">{{ g.nom }}</option></select></label>
          </div></div>
          <label class="champ" style="width: 100px; flex-shrink: 0">Quantité<input v-model.number="l.quantite" type="number" min="0" step="any" required></label>
          <button v-if="demande.lignes.length > 1" type="button" class="btn rond" aria-label="Retirer" @click="demande.lignes.splice(i, 1)"><Icone nom="fermer" /></button>
        </div>
        <datalist id="unites-materiel"><option v-for="u in ['u', 'sac', 'm³', 'm²', 'ml', 'kg', 'tonne', 'barre', 'litre', 'rouleau', 'paire']" :key="u" :value="u" /></datalist>
        <button type="button" class="btn lien" style="align-self: flex-start" @click="demande.lignes.push({ article_id: '', quantite: null, categorie: '', unite: 'u' })">+ Autre article</button>
        <p class="petit discret" style="margin: 0">Le matériel absent du dépôt est acheté puis livré ; un nouveau matériel est ajouté au catalogue.</p>
        <label v-if="equipesDemande.length && !state.me.equipeRestreinte" class="champ">Pour l'équipe<select v-model="demande.equipe_id"><option value="">SOFAP</option>
          <option v-for="e in equipesDemande" :key="e.id" :value="e.id">{{ e.nom }} (sous-traitant — sera retenu)</option></select></label>
        <label v-if="postesDemande.length" class="champ">Poste du budget<select v-model="demande.poste_id"><option v-for="p in postesDemande" :key="p.id" :value="p.id">{{ p.libelle }}</option></select></label>
        <label class="champ">Note<input v-model="demande.note" maxlength="500" placeholder="ex. pour le coffrage du bloc C"></label>
        <div v-if="erreur" class="alerte">{{ erreur }}</div>
        <div class="pied-fenetre"><button type="button" class="btn" @click="demande = null">Annuler</button><button class="btn noir">Envoyer la demande</button></div>
      </form>
    </div>

    <div v-if="article" class="voile" @click.self="article = null">
      <form class="fenetre" role="dialog" aria-modal="true" @submit.prevent="enregistrerArticle">
        <h2>{{ article.id ? 'Modifier l\'article' : 'Nouvel article' }}</h2>
        <div class="formulaire">
          <label class="champ large">Désignation<input v-model="article.designation" required maxlength="200"></label>
          <label class="champ">Unité<input v-model="article.unite" required maxlength="20" placeholder="sac, barre, m³, u…"></label>
          <label class="champ">Catégorie<input v-model="article.categorie" maxlength="60"></label>
          <label class="champ">Seuil d'alerte<input v-model.number="article.seuil_alerte" type="number" min="0" step="any"></label>
          <template v-if="!article.id">
            <label class="champ">Stock initial<input v-model="article.stock_initial" type="number" min="0" step="any" placeholder="0"></label>
            <label class="champ">Coût unitaire HT (Dhs)<input v-model="article.cout_unitaire" type="number" min="0" step="any" placeholder="0"></label>
            <div class="large discret petit">Pour reprendre le stock existant du dépôt : la quantité entre en « Stock initial » à ce coût, qui sert ensuite de coût moyen.</div>
          </template>
        </div>
        <div v-if="erreur" class="alerte">{{ erreur }}</div>
        <div class="pied-fenetre"><button v-if="article.id" type="button" class="btn danger" style="margin-right: auto" @click="supprimerArticle">Supprimer</button><button type="button" class="btn" @click="article = null">Annuler</button><button class="btn noir">Enregistrer</button></div>
      </form>
    </div>

    <div v-if="inventaire" class="voile" @click.self="inventaire = null">
      <form class="fenetre" role="dialog" aria-modal="true" style="max-width: 460px" @submit.prevent="ajuster">
        <h2>Inventaire</h2><div><b>{{ inventaire.designation }}</b><div class="discret petit">Stock calculé : {{ nombre(inventaire.stock, 2) }} {{ inventaire.unite }}</div></div>
        <label class="champ">Quantité comptée<input v-model.number="inventaire.compte" type="number" min="0" step="any" required></label>
        <label class="champ">Note<input v-model="inventaire.note" maxlength="200" placeholder="ex. casse, perte, comptage annuel"></label>
        <div class="pied-fenetre"><button type="button" class="btn" @click="inventaire = null">Annuler</button><button class="btn noir">Enregistrer</button></div>
      </form>
    </div>
  </div>
</template>

<script setup>
import { ref, reactive, computed, watch, onMounted } from 'vue';
import { useRoute } from 'vue-router';
import { api } from '../api.js';
import { state, can, toast, confirmDialog, promptDialog } from '../store.js';
import { dhs, jj, nombre, quand } from '../utils.js';
import Icone from '../components/Icone.vue';
const route = useRoute();
const onglets = [{ code: 'stock', libelle: 'Stock' }, { code: 'demandes', libelle: 'Demandes' }, { code: 'mouvements', libelle: 'Mouvements' }];
const onglet = ref(route.query.demande ? 'demandes' : 'stock'), articles = ref([]), demandes = ref([]), mouvements = ref([]), recherche = ref('');
const demande = ref(null), article = ref(null), inventaire = ref(null), erreur = ref('');
const livraisons = reactive({});
const montants = computed(() => can('depot', 'montants'));
const catalogueComplet = ref(false);
const filtres = computed(() => { const t = recherche.value.trim().toLowerCase(); return t ? articles.value.filter((a) => (a.designation + ' ' + (a.categorie || '')).toLowerCase().includes(t)) : catalogueComplet.value ? articles.value : articles.value.filter((a) => Number(a.stock) !== 0); });
// Liste prédéfinie du matériel, groupée par catégorie, pour les demandes
const catalogue = computed(() => {
  const m = new Map();
  for (const a of articles.value) { const k = a.categorie || 'Autres'; if (!m.has(k)) m.set(k, []); m.get(k).push(a); }
  return [...m.entries()].map(([nom, l]) => ({ nom, articles: l.sort((x, y) => x.designation.localeCompare(y.designation, 'fr', { numeric: true })) }));
});
const valeur = computed(() => articles.value.reduce((s, a) => s + (a.valeur || 0), 0));
const enAttente = computed(() => demandes.value.filter((d) => d.statut === 'demandee').length);

async function charger() {
  articles.value = await api.get('/depot/articles').catch(() => []);
  demandes.value = await api.get('/depot/demandes').catch(() => []);
  for (const d of demandes.value) if (d.statut === 'demandee') livraisons[d.id] = Object.fromEntries(d.lignes.map((l) => [l.article_id, Math.min(l.quantite, Math.max(0, l.stock))]));
  if (onglet.value === 'mouvements') mouvements.value = await api.get('/depot/mouvements').catch(() => []);
}
// Poste du budget de la demande : « Matériel sorti du dépôt » par défaut
const postesDemande = ref([]), equipesDemande = ref([]);
watch(() => demande.value?.chantier, async (id) => {
  postesDemande.value = id ? (await api.get(`/chantiers/${id}/postes`).catch(() => [])).filter((p) => !['main_oeuvre', 'gasoil'].includes(p.code)) : [];
  equipesDemande.value = id ? (await api.get(`/chantiers/${id}/equipes`).catch(() => [])).filter((e) => !e.interne) : [];
  if (demande.value) { demande.value.poste_id = postesDemande.value.find((p) => p.code === 'depot')?.id || ''; demande.value.equipe_id = equipesDemande.value.some((e) => e.id === demande.value.equipePref) ? demande.value.equipePref : ''; }
});
function ouvrirDemande(chantier, equipePref = '') { erreur.value = ''; demande.value = { chantier: chantier || state.me.chantiers.find((c) => c.statut === 'en_cours')?.id || state.me.chantiers[0]?.id, lignes: [{ article_id: '', quantite: null, categorie: '', unite: 'u' }], note: '', equipePref }; }
async function envoyerDemande() {
  erreur.value = '';
  try { await api.post(`/chantiers/${demande.value.chantier}/demandes`, { lignes: demande.value.lignes.map((l) => (l.article_id === '__autre' ? { designation: l.designation, unite: l.unite, categorie: l.categorie, quantite: l.quantite } : { article_id: l.article_id, quantite: l.quantite })), note: demande.value.note, poste_id: demande.value.poste_id || undefined, equipe_id: demande.value.equipe_id || undefined }); demande.value = null; toast('Demande envoyée au dépôt'); onglet.value = 'demandes'; await charger(); }
  catch (e) { erreur.value = e.message; }
}
async function livrer(d) {
  if (!(await confirmDialog(`Livrer ce matériel au chantier ${d.chantier_nom} ? Le stock du dépôt diminue et le coût est imputé au chantier.`, 'Livrer'))) return;
  try { const r = await api.post(`/depot/demandes/${d.id}/livrer`, { quantites: livraisons[d.id] }); toast(montants.value ? `Livré : ${dhs(r.valeur)} HT imputés au chantier` : 'Livré'); await charger(); }
  catch (e) { toast(e.message); }
}
async function refuser(d) {
  const motif = await promptDialog('Motif du refus de cette demande', 'Refuser'); if (motif === null) return;
  try { await api.post(`/depot/demandes/${d.id}/refuser`, { motif }); await charger(); } catch (e) { toast(e.message); }
}
async function enregistrerArticle() {
  erreur.value = '';
  try { if (article.value.id) await api.put(`/depot/articles/${article.value.id}`, article.value); else await api.post('/depot/articles', article.value); article.value = null; await charger(); }
  catch (e) { erreur.value = e.message; }
}
async function ajuster() {
  try { const r = await api.post(`/depot/articles/${inventaire.value.id}/ajuster`, { stock_compte: inventaire.value.compte, note: inventaire.value.note }); inventaire.value = null; toast(r.ecart ? `Écart enregistré : ${r.ecart > 0 ? '+' : ''}${r.ecart}` : 'Aucun écart'); await charger(); }
  catch (e) { toast(e.message); }
}
onMounted(async () => { await charger(); if (route.query.demande && can('depot', 'ajouter')) ouvrirDemande(route.query.demande); else if (route.query.nouvelle && can('depot', 'ajouter')) ouvrirDemande(state.me.chantiers.some((c) => c.id === route.query.chantier) ? route.query.chantier : null, route.query.equipe || ''); });
watch(onglet, charger);
async function annulerDemande(d) {
  if (!(await confirmDialog('Annuler cette demande de matériel ?', 'Annuler la demande'))) return;
  try { await api.post(`/depot/demandes/${d.id}/annuler`); toast('Demande annulée'); await charger(); } catch (e) { toast(e.message); }
}
async function supprimerArticle() {
  if (!(await confirmDialog(`Supprimer l'article ${article.value.designation} ?\nS'il a déjà des mouvements, il sera archivé (retiré du stock affiché) pour garder l'historique.`, 'Supprimer'))) return;
  try { const r = await api.del(`/depot/articles/${article.value.id}`); article.value = null; toast(r.archive ? 'Article archivé' : 'Article supprimé'); await charger(); }
  catch (e) { erreur.value = e.message; }
}
</script>
<style scoped>.saisie { width: 90px; height: 36px; border: 1px solid var(--trait-fort); border-radius: 8px; padding: 0 8px; text-align: right; }</style>
