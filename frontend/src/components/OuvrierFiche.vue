<template>
  <div class="voile" @click.self="$emit('fermer')">
    <div class="fenetre" role="dialog" aria-modal="true" :aria-label="o ? 'Fiche de ' + nomComplet : 'Fiche ouvrier'" style="max-width: 760px; max-height: 92vh; overflow-y: auto; display: flex; flex-direction: column; gap: 16px">
      <div class="entre" style="align-items: flex-start; gap: 10px">
        <div v-if="o">
          <div class="surtitre">{{ o.equipe_nom }} · {{ o.chantier_nom }}</div>
          <h2 style="margin-top: 4px">{{ nomComplet }} <span v-if="!o.actif" class="pastille">retiré</span></h2>
          <div class="discret petit">{{ o.metier || 'Rôle non renseigné' }} · {{ o.type_paie_libelle || '—' }}</div>
        </div>
        <h2 v-else>Fiche ouvrier</h2>
        <button type="button" class="btn rond" aria-label="Fermer" @click="$emit('fermer')"><Icone nom="fermer" /></button>
      </div>
      <div v-if="!o" class="discret">{{ erreur || 'Chargement…' }}</div>
      <template v-else>
        <!-- Identité et paie -->
        <form class="formulaire" @submit.prevent="enregistrer">
          <label class="champ">Nom<input v-model="f.nom" required maxlength="120" :disabled="!peutModifier"></label>
          <label class="champ">Prénom<input v-model="f.prenom" maxlength="80" :disabled="!peutModifier"></label>
          <label class="champ">N° de CIN<input v-model="f.cin" maxlength="20" placeholder="AB123456" autocapitalize="characters" :disabled="!peutModifier"></label>
          <label class="champ">Téléphone<input v-model="f.telephone" type="tel" :disabled="!peutModifier"></label>
          <label class="champ">Rôle / métier<input v-model="f.metier" list="metiers-fiche" maxlength="60" :disabled="!peutModifier"></label>
          <datalist id="metiers-fiche"><option v-for="m in METIERS" :key="m" :value="m" /></datalist>
          <label class="champ">Type de paie
            <select v-model="f.type_paie_id" :disabled="!peutModifier"><option v-for="t in types" :key="t.id" :value="t.id">{{ t.libelle }}</option></select></label>
          <template v-if="voitMontants">
            <label v-if="base === 'jour'" class="champ">Tarif par jour (Dhs)<input v-model="f.tarif_jour" type="number" min="0" step="5" :disabled="!peutModifier"></label>
            <label v-if="base === 'heure'" class="champ">Tarif par heure (Dhs)<input v-model="f.tarif_heure" type="number" min="0" step="1" :disabled="!peutModifier"></label>
            <label v-if="base === 'mois'" class="champ">Salaire mensuel (Dhs)<input v-model="f.salaire_mensuel" type="number" min="0" step="100" :disabled="!peutModifier"></label>
            <label v-if="base === 'forfait'" class="champ">Forfait habituel (Dhs)<input v-model="f.forfait" type="number" min="0" step="50" :disabled="!peutModifier"></label>
            <div class="large discret petit">{{ AIDE[base] }}</div>
          </template>
          <div v-if="peutModifier" class="large pied-fenetre"><button class="btn noir" :disabled="envoi">Enregistrer la fiche</button></div>
        </form>

        <!-- Copie de la CIN -->
        <div>
          <div class="entre" style="margin-bottom: 8px"><div class="etiquette">Copie de la CIN</div>
            <label v-if="peutModifier" class="btn petit" style="cursor: pointer"><Icone nom="trombone" :taille="16" />{{ prepa ? 'Préparation…' : 'Ajouter recto / verso' }}
              <input type="file" accept="image/*,application/pdf" multiple class="sr" @change="ajouterDocs"></label></div>
          <div v-if="!o.documents.length" class="discret petit">Aucune copie. Prenez en photo le recto et le verso de la CIN.</div>
          <div v-else class="vignettes-cin">
            <div v-for="doc in o.documents" :key="doc.id" class="cin">
              <button v-if="doc.type_mime.startsWith('image/')" type="button" :aria-label="'Agrandir ' + doc.nom" @click="photo = { id: doc.id, nom: doc.nom, type_mime: doc.type_mime }"><img :src="`/api/fichiers/${doc.id}`" :alt="doc.nom" loading="lazy"></button>
              <a v-else :href="`/api/fichiers/${doc.id}`" target="_blank" rel="noopener" class="doc"><Icone nom="fichier" />{{ doc.nom }}</a>
              <button v-if="peutModifier" type="button" class="btn lien petit" @click="supprimerDoc(doc)">Supprimer</button>
            </div>
          </div>
        </div>

        <!-- Présence -->
        <div class="grille g3" style="gap: 10px">
          <div class="carte" style="padding: 12px 14px; background: var(--fond); border: 0"><div class="petit">Jours présents</div><b class="nb">{{ o.presence.presents }}<template v-if="o.presence.demis"> + {{ o.presence.demis }} demi</template></b></div>
          <div class="carte" style="padding: 12px 14px; background: var(--fond); border: 0"><div class="petit">Absences</div><b class="nb">{{ o.presence.absents }}</b></div>
          <div class="carte" style="padding: 12px 14px; background: var(--fond); border: 0"><div class="petit">Dernier jour pointé</div><b>{{ o.presence.dernier_jour ? jj(o.presence.dernier_jour) : '—' }}</b></div>
        </div>

        <!-- Avances -->
        <div v-if="voitMontants && o.avances">
          <div class="entre" style="margin-bottom: 8px; flex-wrap: wrap; gap: 8px">
            <div class="etiquette">Avances <span v-if="o.avances_a_deduire" class="pastille or">{{ dhs(o.avances_a_deduire) }} à déduire à la prochaine paie</span></div>
          </div>
          <form v-if="peutModifier && o.equipe_interne" class="ligne" style="gap: 8px; flex-wrap: wrap; align-items: flex-end; margin-bottom: 10px" @submit.prevent="ajouterAvance">
            <label class="champ" style="width: 140px">Date<input v-model="av.date_avance" type="date" :max="aujourdhui()" required></label>
            <label class="champ" style="width: 130px">Montant (Dhs)<input v-model="av.montant" type="number" min="1" step="any" required></label>
            <label class="champ" style="flex: 1; min-width: 160px">Note<input v-model="av.note" maxlength="200" placeholder="Motif (facultatif)"></label>
            <button class="btn or">Enregistrer l'avance</button>
          </form>
          <div v-if="!o.equipe_interne" class="discret petit" style="margin-bottom: 8px">Les avances et la paie concernent les ouvriers de l'équipe SOFAP.</div>
          <div v-if="!o.avances.length" class="discret petit">Aucune avance.</div>
          <table v-else class="tableau">
            <thead><tr><th>Date</th><th>Note</th><th class="d">Montant</th><th>Situation</th><th></th></tr></thead>
            <tbody>
              <tr v-for="a in o.avances" :key="a.id">
                <td>{{ jj(a.date_avance) }}</td><td class="petit">{{ a.note || '—' }}<div class="discret">{{ a.auteur_nom }}</div></td><td class="d nb">{{ dhs(a.montant) }}</td>
                <td><span v-if="a.paie_id" class="pastille vert">déduite (paie du {{ jj(a.paie_debut) }})</span><span v-else class="pastille or">à déduire</span></td>
                <td class="d"><button v-if="!a.paie_id && !a.report_de && peutModifier" type="button" class="btn lien petit" @click="supprimerAvance(a)">Supprimer</button></td></tr>
            </tbody>
          </table>
        </div>

        <!-- Paies -->
        <div v-if="voitMontants && o.paies?.length">
          <div class="etiquette" style="margin-bottom: 8px">Paies</div>
          <table class="tableau">
            <thead><tr><th>Période</th><th class="d">Jours</th><th class="d">Brut</th><th class="d">Avances</th><th class="d">Net</th><th>Statut</th></tr></thead>
            <tbody><tr v-for="p in o.paies" :key="p.id"><td>{{ jj(p.debut) }} → {{ jj(p.fin) }}</td><td class="d nb">{{ nombre(p.jours, p.jours % 1 ? 1 : 0) }}</td>
              <td class="d nb">{{ nombre(p.montant) }}</td><td class="d nb">{{ Number(p.avance) ? '− ' + nombre(p.avance) : '—' }}</td><td class="d nb"><b>{{ nombre(p.net) }}</b></td>
              <td><span class="pastille" :class="{ vert: p.statut === 'payee' }">{{ p.statut === 'payee' ? 'payée' : 'à payer' }}</span></td></tr></tbody>
          </table>
        </div>
        <div v-if="erreur" class="alerte" role="alert">{{ erreur }}</div>
      </template>
    </div>
    <Visionneuse v-if="photo" :src="`/api/fichiers/${photo.id}`" :alt="photo.nom" @fermer="photo = null" />
  </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted } from 'vue';
import { api } from '../api.js';
import { can, toast, confirmDialog } from '../store.js';
import { dhs, jj, nombre, aujourdhui } from '../utils.js';
import { compresser } from '../images.js';
import Icone from './Icone.vue';
import Visionneuse from './Visionneuse.vue';

const props = defineProps({ id: String });
const emit = defineEmits(['fermer', 'change']);
const METIERS = ['Chef d\'équipe', 'Maçon', 'Ferrailleur', 'Coffreur', 'Manœuvre', 'Conducteur d\'engin', 'Électricien', 'Plombier', 'Carreleur', 'Peintre', 'Menuisier', 'Gardien'];
const AIDE = {
  jour: 'Payé à la journée : tarif × jours présents (une demi-journée compte pour moitié).',
  heure: 'Payé à l\'heure : tarif × heures pointées (8 h pour une journée, 4 h pour une demi-journée).',
  mois: 'Payé au mois : salaire ÷ 26 × jours présents sur la période de paie.',
  forfait: 'À la tâche : le montant convenu se saisit à la clôture de la paie (le forfait habituel est proposé).',
};
const o = ref(null), types = ref([]), erreur = ref(''), envoi = ref(false), prepa = ref(false), photo = ref(null);
const f = reactive({});
const av = reactive({ date_avance: aujourdhui(), montant: '', note: '' });
const voitMontants = computed(() => can('pointage', 'montants'));
const peutModifier = computed(() => can('pointage', 'ajouter'));
const nomComplet = computed(() => [o.value?.prenom, o.value?.nom].filter(Boolean).join(' '));
const base = computed(() => types.value.find((t) => t.id === f.type_paie_id)?.base || 'jour');

async function charger() {
  try {
    const [fiche, t] = await Promise.all([api.get(`/ouvriers/${props.id}`), types.value.length ? types.value : api.get('/types-paie')]);
    o.value = fiche; types.value = t;
    if (fiche.type_paie_id && !t.some((x) => x.id === fiche.type_paie_id)) types.value = [...t, { id: fiche.type_paie_id, libelle: fiche.type_paie_libelle, base: fiche.type_paie_base }];
    Object.assign(f, { nom: fiche.nom, prenom: fiche.prenom || '', cin: fiche.cin || '', telephone: fiche.telephone || '', metier: fiche.metier || '', type_paie_id: fiche.type_paie_id,
      tarif_jour: fiche.tarif_jour ?? '', tarif_heure: fiche.tarif_heure ?? '', salaire_mensuel: fiche.salaire_mensuel ?? '', forfait: fiche.forfait ?? '' });
  } catch (e) { erreur.value = e.message; }
}
async function enregistrer() {
  erreur.value = ''; envoi.value = true;
  try {
    const corps = { nom: f.nom, prenom: f.prenom, cin: f.cin, telephone: f.telephone, metier: f.metier, type_paie_id: f.type_paie_id };
    if (voitMontants.value) Object.assign(corps, { tarif_jour: f.tarif_jour, tarif_heure: f.tarif_heure, salaire_mensuel: f.salaire_mensuel, forfait: f.forfait });
    await api.put(`/ouvriers/${props.id}`, corps);
    toast('Fiche enregistrée'); await charger(); emit('change');
  } catch (e) { erreur.value = e.message; } finally { envoi.value = false; }
}
async function ajouterDocs(ev) {
  const fichiers = [...ev.target.files]; ev.target.value = '';
  if (!fichiers.length) return;
  erreur.value = ''; prepa.value = true;
  try {
    const fd = new FormData();
    for (const x of fichiers.slice(0, 4)) { const file = await compresser(x); fd.append('fichiers', file, file.name); }
    await api.envoyer(`/ouvriers/${props.id}/documents`, fd);
    toast('Copie de la CIN ajoutée'); await charger();
  } catch (e) { erreur.value = e.message; } finally { prepa.value = false; }
}
async function supprimerDoc(doc) {
  if (!(await confirmDialog(`Supprimer ${doc.nom} ?`, 'Supprimer'))) return;
  try { await api.del(`/ouvriers/${props.id}/documents/${doc.id}`); await charger(); } catch (e) { erreur.value = e.message; }
}
async function ajouterAvance() {
  erreur.value = '';
  try {
    await api.post(`/ouvriers/${props.id}/avances`, { ...av });
    toast('Avance enregistrée : elle sera déduite à la prochaine paie'); Object.assign(av, { montant: '', note: '' }); await charger(); emit('change');
  } catch (e) { erreur.value = e.message; }
}
async function supprimerAvance(a) {
  if (!(await confirmDialog(`Supprimer l'avance de ${dhs(a.montant)} du ${jj(a.date_avance)} ?`, 'Supprimer'))) return;
  try { await api.del(`/avances/${a.id}`); await charger(); emit('change'); } catch (e) { erreur.value = e.message; }
}
onMounted(charger);
</script>

<style scoped>
.vignettes-cin { display: flex; gap: 10px; flex-wrap: wrap; }
.cin { display: flex; flex-direction: column; align-items: center; gap: 4px; }
.cin button:first-child { padding: 0; border: 1px solid var(--trait); border-radius: 10px; overflow: hidden; background: none; cursor: zoom-in; }
.cin img { width: 200px; height: 128px; object-fit: cover; display: block; }
.doc { display: inline-flex; gap: 6px; align-items: center; padding: 10px 12px; border: 1px solid var(--trait); border-radius: 10px; }
</style>
