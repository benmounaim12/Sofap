<template>
  <div v-if="erreurChargement" class="page"><div class="alerte">{{ erreurChargement }}</div></div>
  <div v-else-if="f" class="page facture">
    <div class="titre-page" style="align-items: center">
      <div class="ligne"><RouterLink to="/factures" class="btn rond" aria-label="Retour aux factures"><Icone nom="retour" /></RouterLink>
        <div><h1 style="font-size: 26px">Facture fournisseur</h1>
          <div class="discret petit">Envoyée par {{ f.auteur_nom }} · {{ quand(f.cree_le) }} · {{ f.chantier.nom }}
            <template v-if="f.lecture?.moteur"> · {{ MOTEURS[f.lecture.moteur] }}</template></div></div></div>
      <div class="ligne" style="gap: 8px; flex-wrap: wrap">
        <span v-if="f.statut !== 'a_verifier'" class="pastille" :class="f.statut === 'validee' ? 'vert' : 'rouge'" style="font-weight: 600">{{ f.statut === 'validee' ? `Validée par ${f.valideur_nom}` : `Rejetée : ${f.motif_rejet}` }}</span>
        <template v-else>
          <button v-if="can('factures', 'valider')" class="btn" @click="rejeter">Rejeter</button>
          <button v-if="modifiable" class="btn" :disabled="envoi" @click="enregistrer">Enregistrer</button>
          <button v-if="can('factures', 'valider')" class="btn noir" :disabled="envoi" @click="valider">Valider et enregistrer</button>
        </template>
      </div>
    </div>

    <div class="deux">
      <section class="document" aria-label="Document reçu">
        <div class="bascules" style="margin-bottom: 10px">
          <button v-for="(p, i) in f.fichiers" :key="p.id" type="button" class="bascule" :class="{ actif: page === i }" @click="page = i">{{ p.type_mime === 'application/pdf' ? 'PDF' : 'Page ' + (i + 1) }}</button>
          <a v-if="fichier" :href="`/api/fichiers/${fichier.id}?telecharger=1`" class="bascule" style="text-decoration: none"><Icone nom="telecharger" :taille="16" />Télécharger</a>
        </div>
        <div class="cadre">
          <iframe v-if="fichier?.type_mime === 'application/pdf'" :src="`/api/fichiers/${fichier.id}`" title="Facture en PDF"></iframe>
          <img v-else-if="fichier && !/heic|heif/.test(fichier.type_mime)" :src="`/api/fichiers/${fichier.id}`" alt="Photo de la facture" @click="zoom = !zoom" :class="{ zoom }">
          <div v-else class="vide" style="color: #CFC8BA">Aperçu indisponible (format HEIC) : téléchargez le fichier.</div>
        </div>
        <div v-if="f.lecture?.erreur" class="info" style="margin-top: 10px">{{ f.lecture.erreur }}</div>
        <div v-else-if="f.statut === 'a_verifier'" class="discret petit" style="margin-top: 8px">Les champs ont été pré-remplis à partir du document. Vérifiez-les avant de valider.</div>
      </section>

      <section class="carte saisie" aria-label="Informations de la facture">
        <div v-if="f.doublon" class="alerte">Attention : une facture n° {{ f.numero }} de ce fournisseur est déjà enregistrée (du {{ jj(f.doublon.date_facture) }}, {{ f.doublon.chantier_nom }}).</div>
        <fieldset :disabled="!modifiable" style="border: 0; padding: 0; margin: 0; min-width: 0; display: flex; flex-direction: column; gap: 14px">
          <div class="formulaire">
            <label class="champ">Fournisseur<input v-model="s.fournisseur_nom" list="fournisseurs" maxlength="200" @change="choisirFournisseur"></label>
            <datalist id="fournisseurs"><option v-for="x in fournisseurs" :key="x.id" :value="x.nom">{{ x.ice || '' }}</option></datalist>
            <label class="champ">ICE<input v-model="s.ice" inputmode="numeric" maxlength="15" :class="{ lu: lu('ice') }"></label>
            <label class="champ">N° de facture<input v-model="s.numero" maxlength="60" :class="{ lu: lu('numero') }"></label>
            <label class="champ">Date<input v-model="s.date_facture" type="date" :class="{ lu: lu('date') }"></label>
          </div>
          <template v-if="montants">
            <div v-if="s.lignes.length || modifiable" style="overflow-x: auto; border: 1px solid var(--trait-2); border-radius: 12px">
              <table class="tableau lignes" style="min-width: 520px">
                <thead><tr><th>Désignation</th><th class="d" style="width: 80px">Qté</th><th style="width: 70px">Unité</th><th class="d" style="width: 100px">P.U. HT</th><th class="d" style="width: 110px">Total HT</th><th v-if="modifiable" style="width: 36px"></th></tr></thead>
                <tbody>
                  <tr v-for="(l, i) in s.lignes" :key="i">
                    <td><input v-model="l.designation" :aria-label="'Désignation ligne ' + (i + 1)"></td>
                    <td><input v-model.number="l.quantite" type="number" step="any" class="d" aria-label="Quantité"></td>
                    <td><input v-model="l.unite" aria-label="Unité" placeholder="u"></td>
                    <td><input v-model.number="l.prix_unitaire" type="number" step="any" class="d" aria-label="Prix unitaire"></td>
                    <td><input v-model.number="l.montant_ht" type="number" step="0.01" class="d" aria-label="Total HT"></td>
                    <td v-if="modifiable"><button type="button" class="btn lien" aria-label="Supprimer la ligne" @click="s.lignes.splice(i, 1)"><Icone nom="fermer" :taille="16" /></button></td>
                  </tr>
                </tbody>
              </table>
              <button v-if="modifiable" type="button" class="btn lien petit" style="margin: 8px 12px" @click="s.lignes.push({ designation: '', quantite: null, unite: '', prix_unitaire: null, montant_ht: null })">+ Ajouter une ligne</button>
            </div>
            <div class="grille g3" style="gap: 10px">
              <label class="champ">Total HT<input v-model.number="s.montant_ht" type="number" step="0.01" min="0" class="nb" :class="{ lu: lu('montant_ht') }" @change="recalculer('ht')"></label>
              <label class="champ">TVA <span v-if="s.taux_tva != null">({{ s.taux_tva }} %)</span><input v-model.number="s.tva" type="number" step="0.01" min="0" class="nb" :class="{ lu: lu('tva') }"></label>
              <label class="champ">Total TTC<input v-model.number="s.montant_ttc" type="number" step="0.01" min="0" class="nb" :class="{ lu: lu('montant_ttc') }" @change="recalculer('ttc')"></label>
            </div>
            <div v-if="coherence === true" class="ligne petit" style="color: var(--vert-encre); background: var(--vert-fond); border-radius: 10px; padding: 10px 12px"><Icone nom="coche" :taille="16" />Les totaux concordent : HT + TVA = TTC.</div>
            <div v-else-if="coherence === false" class="alerte">Les totaux ne concordent pas : {{ nombre(s.montant_ht) }} + {{ nombre(s.tva) }} ≠ {{ nombre(s.montant_ttc) }}.</div>
            <div v-if="ecartLignes" class="info">La somme des lignes ({{ nombre(sommeLignes) }}) diffère du total HT.</div>
          </template>

          <b style="margin-top: 4px">Où va cette dépense ?</b>
          <div class="bascules" role="radiogroup" aria-label="Destination">
            <button type="button" role="radio" :aria-checked="s.destination === 'chantier'" class="bascule" :class="{ actif: s.destination === 'chantier' }" @click="s.destination = 'chantier'">Livré sur le chantier</button>
            <button type="button" role="radio" :aria-checked="s.destination === 'depot'" class="bascule" :class="{ actif: s.destination === 'depot' }" @click="s.destination = 'depot'">Entré au dépôt central</button>
          </div>
          <div class="formulaire">
            <label class="champ">Chantier<select v-model="s.chantier_id"><option v-for="c in state.me.chantiers" :key="c.id" :value="c.id">{{ c.nom }}</option></select></label>
            <label v-if="s.destination === 'chantier'" class="champ">Poste du budget<select v-model="s.poste_id" :disabled="s.chantier_id !== f.chantier_id"><option :value="null">—</option><option v-for="p in f.postes" :key="p.id" :value="p.id">{{ p.libelle }}</option></select></label>
            <div v-else class="info petit" style="align-self: end">Chaque ligne entre en stock au dépôt à son prix ; le coût moyen est mis à jour.</div>
            <label v-if="s.destination === 'chantier' && f.equipes?.length" class="champ">Acheté pour<select v-model="s.equipe_id" :disabled="s.chantier_id !== f.chantier_id">
              <option :value="null">SOFAP</option><option v-for="e in f.equipes" :key="e.id" :value="e.id">{{ e.nom }} (sous-traitant — sera retenu)</option></select></label>
            <label class="champ">Paiement prévu le<input v-model="s.date_paiement" type="date" :placeholder="'selon le délai du fournisseur'"></label>
            <label class="champ">Mode de paiement<select v-model="s.mode_paiement"><option :value="null">—</option><option v-for="m in MODES" :key="m">{{ m }}</option></select></label>
          </div>
          <div v-if="!s.date_paiement && f.statut === 'a_verifier'" class="discret petit">Sans date, le paiement est prévu selon le délai du fournisseur ({{ delaiFournisseur }} jours) ; une échéance est créée à la validation.</div>
        </fieldset>
        <div v-if="erreur" class="alerte" role="alert">{{ erreur }}</div>
        <button v-if="f.statut === 'a_verifier' && modifiable" type="button" class="btn lien petit" style="align-self: flex-start" @click="relire">Relancer la lecture automatique</button>
      </section>
    </div>
  </div>
  <div v-else class="vide">Chargement…</div>
</template>

<script setup>
import { ref, reactive, computed, onMounted, watch } from 'vue';
import { useRouter } from 'vue-router';
import { api } from '../api.js';
import { state, can, toast, confirmDialog, promptDialog } from '../store.js';
import { jj, nombre, quand } from '../utils.js';
import Icone from '../components/Icone.vue';

const props = defineProps({ id: String });
const router = useRouter();
const MOTEURS = { claude: 'lue par Claude', ocr: 'lue sur la photo', pdf: 'lue dans le PDF', aucun: 'non lue' };
const MODES = ['chèque', 'traite', 'virement', 'espèces', 'effet'];
const f = ref(null), page = ref(0), zoom = ref(false), erreur = ref(''), erreurChargement = ref(''), envoi = ref(false), fournisseurs = ref([]);
const s = reactive({ fournisseur_id: null, fournisseur_nom: '', ice: '', numero: '', date_facture: '', montant_ht: null, tva: null, taux_tva: null, montant_ttc: null,
  lignes: [], destination: 'chantier', chantier_id: null, poste_id: null, date_paiement: '', mode_paiement: null, equipe_id: null });
const montants = computed(() => can('factures', 'montants'));
const modifiable = computed(() => f.value?.statut === 'a_verifier' && can('factures', 'ajouter') && montants.value);
const fichier = computed(() => f.value?.fichiers[page.value]);
const lu = (k) => f.value?.statut === 'a_verifier' && f.value?.lecture && f.value.lecture[k] != null && String(f.value.lecture[k]) === String(s[k === 'date' ? 'date_facture' : k] ?? '');
const coherence = computed(() => (s.montant_ht == null || s.tva == null || s.montant_ttc == null || s.montant_ht === '' ? null : Math.abs(Number(s.montant_ht) + Number(s.tva) - Number(s.montant_ttc)) <= 0.05));
const sommeLignes = computed(() => s.lignes.reduce((t, l) => t + (Number(l.montant_ht) || 0), 0));
const ecartLignes = computed(() => s.lignes.length && s.montant_ht != null && Math.abs(sommeLignes.value - s.montant_ht) > 0.05);
const delaiFournisseur = computed(() => fournisseurs.value.find((x) => x.id === s.fournisseur_id)?.delai_paiement_jours ?? 60);

async function charger() {
  try {
    f.value = await api.get(`/factures/${props.id}`);
    Object.assign(s, { fournisseur_id: f.value.fournisseur_id, fournisseur_nom: f.value.fournisseur_nom || '', ice: f.value.ice || '', numero: f.value.numero || '', date_facture: f.value.date_facture || '',
      montant_ht: f.value.montant_ht ?? null, tva: f.value.tva ?? null, taux_tva: f.value.taux_tva ?? null, montant_ttc: f.value.montant_ttc ?? null,
      lignes: (f.value.lignes || []).map((l) => ({ designation: l.designation, quantite: l.quantite, unite: l.unite || '', prix_unitaire: l.prix_unitaire, montant_ht: l.montant_ht, article_id: l.article_id })),
      destination: f.value.destination, chantier_id: f.value.chantier_id, poste_id: f.value.poste_id, date_paiement: f.value.date_paiement || '', mode_paiement: f.value.mode_paiement, equipe_id: f.value.equipe_id || null });
  } catch (e) { erreurChargement.value = e.status === 404 ? 'Cette facture n\'existe pas ou ne vous est pas ouverte.' : e.message; }
}
function choisirFournisseur() {
  const x = fournisseurs.value.find((y) => y.nom.toLowerCase() === s.fournisseur_nom.trim().toLowerCase());
  s.fournisseur_id = x?.id || null; if (x?.ice) s.ice = x.ice;
}
function recalculer(depuis) {
  const t = s.taux_tva ?? 20;
  if (depuis === 'ht' && s.montant_ht != null) { s.tva = Math.round(s.montant_ht * t) / 100; s.montant_ttc = Math.round((s.montant_ht + s.tva) * 100) / 100; }
  if (depuis === 'ttc' && s.montant_ttc != null && s.montant_ht == null) { s.montant_ht = Math.round((s.montant_ttc / (1 + t / 100)) * 100) / 100; s.tva = Math.round((s.montant_ttc - s.montant_ht) * 100) / 100; }
}
const corps = () => ({ ...s, date_paiement: s.date_paiement || null, date_facture: s.date_facture || null, lignes: s.lignes.filter((l) => l.designation) });
async function enregistrer() {
  erreur.value = ''; envoi.value = true;
  try { await api.put(`/factures/${props.id}`, corps()); toast('Facture enregistrée'); await charger(); } catch (e) { erreur.value = e.message; } finally { envoi.value = false; }
}
async function valider() {
  erreur.value = '';
  if (!(await confirmDialog(`Valider la facture ${s.fournisseur_nom} n° ${s.numero} de ${nombre(s.montant_ttc)} Dhs TTC ?\n${s.destination === 'depot' ? 'Les lignes entrent en stock au dépôt.' : 'La dépense est imputée au budget du chantier.'} Une échéance de paiement est créée.`, 'Valider'))) return;
  envoi.value = true;
  try { await api.post(`/factures/${props.id}/valider`, corps()); toast('Facture validée'); await charger(); } catch (e) { erreur.value = e.message; } finally { envoi.value = false; }
}
async function rejeter() {
  const motif = await promptDialog('Motif du rejet de cette facture', 'Rejeter', 'doublon, photo illisible, pas pour SOFAP…');
  if (!motif) return;
  try { await api.post(`/factures/${props.id}/rejeter`, { motif }); toast('Facture rejetée'); router.push('/factures'); } catch (e) { erreur.value = e.message; }
}
async function relire() {
  try {
    const l = await api.post(`/factures/${props.id}/relire`);
    for (const [k, c] of [['fournisseur', 'fournisseur_nom'], ['ice', 'ice'], ['numero', 'numero'], ['date', 'date_facture'], ['montant_ht', 'montant_ht'], ['tva', 'tva'], ['taux_tva', 'taux_tva'], ['montant_ttc', 'montant_ttc']])
      if (l[k] != null) s[c] = l[k];
    if (l.lignes?.length) s.lignes = l.lignes.map((x) => ({ ...x, unite: x.unite || '' }));
    f.value.lecture = l; toast(l.erreur || 'Lecture relancée : vérifiez les champs');
  } catch (e) { erreur.value = e.message; }
}
onMounted(async () => { await charger(); fournisseurs.value = await api.get('/fournisseurs').catch(() => []); if (s.fournisseur_id) choisirFournisseur(); });
watch(() => s.chantier_id, (v) => { if (f.value && v !== f.value.chantier_id) s.poste_id = null; else if (f.value) s.poste_id = f.value.poste_id; });
</script>

<style scoped>
.deux { display: flex; flex-wrap: wrap; gap: 22px; align-items: flex-start; }
.document { flex: 1 1 420px; min-width: 0; position: sticky; top: 92px; }
.cadre { background: #2A2620; border-radius: 18px; padding: 16px; display: flex; justify-content: center; min-height: 420px; max-height: calc(100vh - 200px); overflow: auto; }
.cadre img { max-width: 100%; height: auto; object-fit: contain; border-radius: 4px; cursor: zoom-in; align-self: flex-start; }
.cadre img.zoom { max-width: none; width: 180%; cursor: zoom-out; }
.cadre iframe { width: 100%; min-height: 70vh; border: 0; background: #fff; border-radius: 4px; }
.saisie { flex: 1 1 480px; min-width: 0; display: flex; flex-direction: column; gap: 14px; }
.lu { background: #FBF6EE !important; border-color: var(--or-2) !important; }
.lignes td { padding: 4px 6px; }
.lignes input { width: 100%; height: 36px; border: 1px solid var(--trait); border-radius: 8px; padding: 0 8px; background: var(--carte); }
.lignes input.d { text-align: right; }
@media (max-width: 860px) { .document { position: static; } .cadre { min-height: 260px; max-height: 60vh; } }
</style>
