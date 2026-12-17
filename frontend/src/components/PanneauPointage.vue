<template>
  <section class="carte" style="display: flex; flex-direction: column; gap: 14px" aria-label="Pointage">
    <div class="entre" style="flex-wrap: wrap">
      <div>
        <h2>Pointage du {{ libelleJour }}</h2>
        <div class="discret petit">Règle du chantier : {{ REGLES[d?.regle] }} · paie {{ PAIES[d?.periodicite_paie]?.toLowerCase() }}</div>
      </div>
      <label class="champ" style="flex-direction: row; align-items: center; gap: 8px"><span class="sr">Jour</span>
        <input v-model="jour" type="date" :max="aujourdhui()" style="height: 40px"></label>
    </div>
    <div v-if="d?.equipes?.length > 1" class="bascules" role="group" aria-label="Équipe pointée">
      <button v-for="e in d.equipes" :key="e.id" type="button" class="bascule" :class="{ actif: equipe === e.id }" @click="equipe = e.id">
        <span class="point-equipe" :style="{ background: e.couleur }"></span>{{ e.nom }}</button>
    </div>
    <div v-if="d?.recents?.length" class="ligne" style="flex-wrap: wrap; gap: 6px">
      <button v-for="r in d.recents.slice(0, 8)" :key="r.jour" type="button" class="pastille" :class="{ noire: r.jour === jour, vert: r.paye && r.jour !== jour }" style="border: 0; cursor: pointer" @click="jour = r.jour">
        {{ jjCourt(r.jour) }} · {{ r.presents }}</button>
    </div>
    <div v-if="verrou" class="info">{{ verrou }}</div>
    <div v-if="!d" class="discret">Chargement…</div>
    <template v-else>
      <div v-if="!lignes.length" class="vide" style="padding: 16px">Aucun ouvrier de {{ nomEquipe }} sur ce chantier. Ajoutez-les ci-dessous.</div>
      <div v-else class="discret petit">Touchez une personne pour changer : présent, demi-journée, absent. Le bouton à droite ouvre sa fiche (CIN, paie, avances).</div>
      <div class="liste-ouvriers">
        <div v-for="l in lignes" :key="l.ouvrier_id" class="ouvrier" :class="l.etat">
          <button type="button" class="bouton-ouvrier" :disabled="!!verrou || !peutSaisir" :aria-label="`${l.nom} : ${ETATS[l.etat]}`" @click="tourner(l)">
            <span class="avatar p" style="background: var(--trait-2); color: var(--encre)">{{ initiales(l.nom) }}</span>
            <span style="flex: 1; text-align: left; min-width: 0"><b>{{ l.nom }}</b><br><span class="discret petit">{{ l.metier || '—' }}<template v-if="voitMontants"> · {{ tarifLibelle(l) }}</template></span></span>
            <span class="etat">{{ ETATS[l.etat] }}</span>
          </button>
          <button type="button" class="btn rond petit-rond" :aria-label="'Fiche de ' + l.nom" title="Fiche de l'ouvrier" @click="ficheId = l.ouvrier_id"><Icone nom="fichier" :taille="18" /></button>
          <label v-if="d.regle === 'heure' && l.etat !== 'absent'" class="champ" style="width: 84px"><span class="sr">Heures de {{ l.nom }}</span>
            <input v-model.number="l.heures" type="number" min="0" max="16" step="0.5" :disabled="!!verrou" aria-label="Heures" style="height: 40px"></label>
          <label v-if="d.regle === 'tache' && l.etat !== 'absent' && voitMontants" class="champ" style="width: 110px"><span class="sr">Montant de {{ l.nom }}</span>
            <input v-model.number="l.montant" type="number" min="0" step="10" :disabled="!!verrou" aria-label="Montant" style="height: 40px"></label>
        </div>
      </div>
      <div v-if="lignes.length" class="barre-pointage">
        <span>Présents <b>{{ compte('present') }}</b> · demi <b>{{ compte('demi') }}</b> · absents <b>{{ compte('absent') }}</b><template v-if="voitMontants"> · <b>{{ dhs(cout) }}</b></template></span>
        <div class="ligne" style="gap: 8px; flex-wrap: wrap">
          <button v-if="!verrou && peutSaisir" type="button" class="btn petit" @click="tousPresents">Tous présents</button>
          <button v-if="d.pointage && !d.pointage.paie_id && peutSaisir && (!d.pointage.valide_le || can('pointage', 'valider'))" type="button" class="btn petit danger" @click="supprimerPointage">Supprimer ce pointage</button>
          <button v-if="d.pointage && !d.pointage.valide_le && can('pointage', 'valider')" type="button" class="btn petit" @click="valider">Valider</button>
          <button v-if="!verrou && peutSaisir" type="button" class="btn or" :disabled="envoi" @click="enregistrer">{{ d.pointage ? 'Enregistrer les changements' : 'Envoyer le pointage' }}</button>
        </div>
      </div>
      <div v-if="erreur" class="alerte" role="alert">{{ erreur }}</div>

      <details v-if="peutSaisir" class="repli">
        <summary>Ajouter un ouvrier {{ d.equipes?.length > 1 ? 'de ' + nomEquipe : 'à ce chantier' }}</summary>
        <form class="formulaire" style="margin-top: 12px" @submit.prevent="ajouterOuvrier">
          <label class="champ">Nom<input v-model="nouvel.nom" required maxlength="120"></label>
          <label class="champ">Prénom<input v-model="nouvel.prenom" maxlength="80"></label>
          <label class="champ">N° de CIN<input v-model="nouvel.cin" maxlength="20" placeholder="AB123456"></label>
          <label class="champ">Rôle / métier<input v-model="nouvel.metier" list="metiers" maxlength="60" placeholder="Maçon, ferrailleur…"></label>
          <datalist id="metiers"><option v-for="m in METIERS" :key="m" :value="m" /></datalist>
          <label class="champ">Téléphone<input v-model="nouvel.telephone" type="tel"></label>
          <label class="champ">Type de paie<select v-model="nouvel.type_paie_id"><option v-for="t in typesPaie" :key="t.id" :value="t.id">{{ t.libelle }}</option></select></label>
          <label v-if="voitMontants" class="champ">{{ LIB_MONTANT[baseNouvel] }}<input v-model="nouvel.tarif" type="number" min="0" step="5"></label>
          <div class="large discret petit">La copie de la CIN s'ajoute ensuite depuis la fiche de l'ouvrier.</div>
          <div class="large pied-fenetre"><button class="btn noir">Ajouter</button></div>
        </form>
      </details>

      <details v-if="peutSaisir" class="repli" @toggle="(e) => e.target.open && chargerOuvriers()">
        <summary>Gérer les ouvriers {{ d.equipes?.length > 1 ? 'de ' + nomEquipe : 'du chantier' }}</summary>
        <div style="display: flex; flex-direction: column; gap: 8px; margin-top: 12px">
          <div v-if="!gestion.liste.length" class="discret petit">Aucun ouvrier.</div>
          <div v-for="o in gestion.liste" :key="o.id" class="fiche-ouvrier" :class="{ retire: !o.actif }">
            <div class="entre" style="gap: 10px; flex-wrap: wrap">
              <div style="min-width: 0"><b>{{ [o.prenom, o.nom].filter(Boolean).join(' ') }}</b> <span v-if="!o.actif" class="pastille">retiré</span>
                <span v-if="o.nb_avances" class="pastille or">avance à déduire</span><br>
                <span class="discret petit">{{ o.metier || '—' }}<template v-if="o.telephone"> · {{ o.telephone }}</template>
                  · {{ o.type_paie_libelle || '—' }}<template v-if="voitMontants"> · {{ tarifLibelle({ ...o, base: o.type_paie_base }) }}</template>
                  · {{ o.nb_pointages ? o.nb_pointages + ' jour(s) pointé(s)' : 'jamais pointé' }}</span></div>
              <div class="ligne" style="gap: 6px">
                <button type="button" class="btn petit" @click="ficheId = o.id">Fiche</button>
                <button v-if="o.actif" type="button" class="btn petit" @click="basculer(o, false)">Retirer</button>
                <button v-else type="button" class="btn petit" @click="basculer(o, true)">Réactiver</button>
                <button v-if="!o.nb_pointages" type="button" class="btn petit danger" @click="supprimer(o)">Supprimer</button>
              </div>
            </div>
          </div>
          <div class="discret petit">« Retirer » enlève l'ouvrier du pointage en gardant ses jours et sa paie. « Supprimer » n'existe que pour un ouvrier jamais pointé (doublon, erreur de saisie).</div>
        </div>
      </details>

      <div v-if="voitMontants && !d.equipe_interne" class="discret petit">Les ouvriers de {{ nomEquipe }} sont suivis en présence ; l'équipe est payée sur ses situations et factures, pas par la paie SOFAP.</div>
      <details v-if="voitMontants && d.equipe_interne" class="repli" @toggle="(e) => e.target.open && chargerPaie()">
        <summary>Paie de la période</summary>
        <div style="display: flex; flex-direction: column; gap: 12px; margin-top: 12px">
          <div class="ligne" style="flex-wrap: wrap">
            <label class="champ">Du<input v-model="paie.debut" type="date"></label>
            <label class="champ">Au<input v-model="paie.fin" type="date"></label>
            <button type="button" class="btn" style="align-self: flex-end" @click="chargerPaie">Calculer</button>
          </div>
          <div v-if="paie.calc">
            <div v-if="paie.calc.jours_deja_payes" class="info" style="margin-bottom: 10px">{{ paie.calc.jours_deja_payes }} jour(s) de cette période sont déjà payés.</div>
            <div class="defile" style="border-radius: 12px">
              <table class="tableau" style="min-width: 560px">
                <thead><tr><th>Ouvrier</th><th>Paie</th><th class="d">Jours</th><th v-if="d.regle === 'heure'" class="d">Heures</th><th class="d">Brut</th><th class="d">Avances</th><th class="d">Net</th></tr></thead>
                <tbody>
                  <tr v-for="l in paie.calc.lignes" :key="l.ouvrier_id"><td><button type="button" class="btn lien" style="padding: 0; font-weight: 600" @click="ficheId = l.ouvrier_id">{{ [l.prenom, l.nom].filter(Boolean).join(' ') }}</button> <span class="discret petit">{{ l.metier }}</span></td>
                    <td class="petit">{{ l.type_paie || '—' }}</td><td class="d nb">{{ nombre(l.jours, l.jours % 1 ? 1 : 0) }}</td>
                    <td v-if="d.regle === 'heure'" class="d nb">{{ nombre(l.heures, 1) }}</td>
                    <td class="d nb"><input v-if="l.base === 'forfait'" v-model.number="paie.forfaits[l.ouvrier_id]" type="number" min="0" step="50" :aria-label="'Forfait de ' + l.nom" class="saisie-paie"><template v-else>{{ nombre(l.montant) }}</template></td>
                    <td class="d nb">{{ avanceLigne(l) ? '− ' + nombre(avanceLigne(l)) : '—' }}<div v-if="l.avances > brutLigne(l)" class="petit discret">reste {{ nombre(l.avances - brutLigne(l)) }} reporté</div></td>
                    <td class="d nb"><b>{{ nombre(brutLigne(l) - avanceLigne(l)) }}</b></td></tr>
                </tbody>
                <tfoot><tr><td colspan="3"><b>{{ paie.calc.jours_pointes }} jour(s) pointé(s)</b></td><td v-if="d.regle === 'heure'"></td><td class="d nb"><b>{{ nombre(brutPaie) }}</b></td><td class="d nb">{{ avancesPaie ? '− ' + nombre(avancesPaie) : '' }}</td><td class="d nb"><b>{{ dhs(netPaie, 2) }}</b></td></tr></tfoot>
              </table>
            </div>
            <div class="pied-fenetre" style="margin-top: 12px">
              <button v-if="can('pointage', 'valider')" type="button" class="btn noir" :disabled="!paie.calc.jours_pointes || paie.calc.jours_deja_payes > 0" @click="cloturer">Clôturer la paie et créer l'échéance</button>
            </div>
          </div>
          <div v-if="paie.calc?.paies?.length">
            <div class="etiquette" style="margin-bottom: 6px">Paies précédentes</div>
            <div v-for="p in paie.calc.paies" :key="p.id" class="entre petit" style="padding: 6px 0; border-top: 1px solid var(--trait-2)">
              <span>Du {{ jj(p.debut) }} au {{ jj(p.fin) }}</span><span><b>{{ dhs(p.total, 2) }}</b> · <span :class="p.statut === 'payee' ? '' : 'discret'">{{ p.statut === 'payee' ? 'payée' : 'à payer' }}</span>
                <button v-if="p.statut !== 'payee' && can('pointage', 'valider')" type="button" class="btn lien petit" style="margin-left: 8px" @click="annulerPaie(p)">Annuler</button></span></div>
          </div>
        </div>
      </details>
    </template>
    <OuvrierFiche v-if="ficheId" :id="ficheId" @fermer="ficheId = null" @change="ficheModifiee" />
  </section>
</template>

<script setup>
import { ref, reactive, computed, watch, onMounted } from 'vue';
import { api, qs } from '../api.js';
import { can, toast, confirmDialog } from '../store.js';
import { dhs, jj, nombre, aujourdhui, REGLES, PAIES } from '../utils.js';
import Icone from './Icone.vue';
import OuvrierFiche from './OuvrierFiche.vue';

const props = defineProps({ chantierId: String, equipeInitiale: String });
const emit = defineEmits(['change']);
const ETATS = { present: 'Présent', demi: 'Demi', absent: 'Absent' };
const SUIVANT = { present: 'demi', demi: 'absent', absent: 'present' };
const METIERS = ['Maçon', 'Ferrailleur', 'Coffreur', 'Manœuvre', 'Conducteur d\'engin', 'Électricien', 'Plombier', 'Carreleur', 'Peintre', 'Menuisier', 'Gardien'];
const jour = ref(aujourdhui()), d = ref(null), lignes = ref([]), envoi = ref(false), erreur = ref(''), equipe = ref(props.equipeInitiale || '');
const nomEquipe = computed(() => d.value?.equipes?.find((e) => e.id === d.value.equipe)?.nom || 'l\'équipe');
const nouvel = reactive({ nom: '', prenom: '', cin: '', metier: '', telephone: '', tarif: '', type_paie_id: '' });
const gestion = reactive({ liste: [], edition: null, f: {} });
const paie = reactive({ debut: '', fin: '', calc: null, forfaits: {} });
const voitMontants = computed(() => can('pointage', 'montants'));
const peutSaisir = computed(() => can('pointage', 'ajouter'));
const initiales = (n) => n.split(/\s+/).slice(0, 2).map((x) => x[0]).join('').toUpperCase();
const libelleJour = computed(() => (jour.value === aujourdhui() ? 'jour' : new Date(jour.value + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })));
const jjCourt = (x) => new Date(x + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric' });
const verrou = computed(() => {
  const p = d.value?.pointage; if (!p) return '';
  if (p.paie_id) return 'Ce jour est compris dans une paie : il ne peut plus être modifié.';
  if (p.valide_le && !can('pointage', 'valider')) return `Pointage validé par ${p.valideur_nom || 'la direction'} : il ne peut plus être modifié.`;
  return '';
});
const compte = (e) => lignes.value.filter((l) => l.etat === e).length;
// Coût du jour selon le type de paie de chacun (mêmes règles que le serveur)
const cout = computed(() => lignes.value.reduce((s, l) => {
  if (l.etat === 'absent') return s;
  if (d.value.regle === 'tache') return s + (Number(l.montant) || 0);
  const heures = d.value.regle === 'heure' ? Number(l.heures) || 0 : (l.etat === 'demi' ? 4 : 8);
  const jours = d.value.regle === 'heure' ? heures / 8 : (l.etat === 'demi' ? 0.5 : 1);
  if (l.base === 'heure') return s + (Number(l.tarif_heure) || 0) * heures;
  if (l.base === 'mois') return s + (Number(l.salaire_mensuel) || 0) / 26 * jours;
  if (l.base === 'forfait') return s;
  return s + (Number(l.tarif_jour) || 0) * jours;
}, 0));
function tarifLibelle(l) {
  const b = l.base || 'jour';
  if (b === 'heure') return dhs(l.tarif_heure) + '/h';
  if (b === 'mois') return dhs(l.salaire_mensuel) + '/mois';
  if (b === 'forfait') return 'forfait' + (Number(l.forfait) ? ' ' + dhs(l.forfait) : '');
  return dhs(l.tarif_jour) + '/j';
}
const LIB_MONTANT = { jour: 'Tarif par jour (Dhs)', heure: 'Tarif par heure (Dhs)', mois: 'Salaire mensuel (Dhs)', forfait: 'Forfait habituel (Dhs)' };
const CHAMP_MONTANT = { jour: 'tarif_jour', heure: 'tarif_heure', mois: 'salaire_mensuel', forfait: 'forfait' };
const typesPaie = ref([]), ficheId = ref(null);
const baseNouvel = computed(() => typesPaie.value.find((t) => t.id === nouvel.type_paie_id)?.base || 'jour');
async function chargerTypes() {
  try {
    typesPaie.value = await api.get('/types-paie');
    if (!nouvel.type_paie_id) nouvel.type_paie_id = typesPaie.value.find((t) => t.base === (d.value?.regle === 'heure' ? 'heure' : 'jour'))?.id || typesPaie.value[0]?.id || '';
  } catch { /* liste vide : le serveur choisira « journalier » */ }
}
async function ficheModifiee() { await charger(); if (gestion.liste.length) await chargerOuvriers(); }
// Brut (forfait saisi pour les ouvriers à la tâche), avances non déduites retenues dans la limite du brut
const brutLigne = (l) => (l.base === 'forfait' ? Number(paie.forfaits[l.ouvrier_id]) || 0 : 0) + l.montant;
const avanceLigne = (l) => Math.min(l.avances || 0, brutLigne(l));
const brutPaie = computed(() => (paie.calc ? paie.calc.lignes.reduce((s, l) => s + brutLigne(l), 0) : 0));
const avancesPaie = computed(() => (paie.calc ? paie.calc.lignes.reduce((s, l) => s + avanceLigne(l), 0) : 0));
const netPaie = computed(() => brutPaie.value - avancesPaie.value);

async function charger() {
  erreur.value = '';
  try {
    d.value = await api.get(`/chantiers/${props.chantierId}/pointage` + qs({ jour: jour.value, equipe: equipe.value }));
    equipe.value = d.value.equipe;
    const existantes = new Map((d.value.pointage?.lignes || []).map((l) => [l.ouvrier_id, l]));
    const regle = d.value.regle;
    const base = d.value.ouvriers.map((o) => {
      const l = existantes.get(o.id);
      return { ouvrier_id: o.id, nom: [o.prenom, o.nom].filter(Boolean).join(' '), metier: o.metier, base: o.type_paie_base || (regle === 'heure' ? 'heure' : 'jour'),
        tarif_jour: o.tarif_jour, tarif_heure: o.tarif_heure, salaire_mensuel: o.salaire_mensuel, forfait: o.forfait,
        tarif: regle === 'heure' ? o.tarif_heure : o.tarif_jour, etat: l?.etat || 'present', heures: l?.heures ?? 8, montant: l?.montant ?? 0 };
    });
    for (const [id, l] of existantes) if (!base.find((b) => b.ouvrier_id === id)) base.push({ ouvrier_id: id, nom: l.nom, metier: l.metier, tarif: l.tarif, etat: l.etat, heures: l.heures ?? 8, montant: l.montant ?? 0 });
    lignes.value = base;
    if (!paie.debut) periodeParDefaut();
  } catch (e) { erreur.value = e.message; }
}
function periodeParDefaut() {
  const fin = new Date(Date.now() - 86400000);
  const n = { semaine: 6, quinzaine: 14, mois: 29 }[d.value.periodicite_paie] || 14;
  const debut = new Date(fin.getTime() - n * 86400000);
  paie.fin = fin.toISOString().slice(0, 10); paie.debut = debut.toISOString().slice(0, 10);
}
function tourner(l) { l.etat = SUIVANT[l.etat]; }
function tousPresents() { for (const l of lignes.value) l.etat = 'present'; }
async function enregistrer() {
  erreur.value = ''; envoi.value = true;
  try {
    await api.put(`/chantiers/${props.chantierId}/pointage/${jour.value}`, { equipe_id: equipe.value, lignes: lignes.value.map((l) => ({ ouvrier_id: l.ouvrier_id, etat: l.etat, heures: l.heures, montant: l.montant })) });
    toast('Pointage envoyé'); await charger(); emit('change');
  } catch (e) { erreur.value = e.message; } finally { envoi.value = false; }
}
async function valider() {
  try { await api.post(`/pointages/${d.value.pointage.id}/valider`); toast('Pointage validé'); await charger(); emit('change'); } catch (e) { erreur.value = e.message; }
}
async function ajouterOuvrier() {
  try {
    const corps = { nom: nouvel.nom, prenom: nouvel.prenom, cin: nouvel.cin, metier: nouvel.metier, telephone: nouvel.telephone, equipe_id: equipe.value, type_paie_id: nouvel.type_paie_id };
    if (voitMontants.value && nouvel.tarif !== '') corps[CHAMP_MONTANT[baseNouvel.value]] = nouvel.tarif;
    await api.post(`/chantiers/${props.chantierId}/ouvriers`, corps);
    Object.assign(nouvel, { nom: '', prenom: '', cin: '', metier: '', telephone: '', tarif: '' }); toast('Ouvrier ajouté'); await charger(); if (gestion.liste.length) await chargerOuvriers();
  } catch (e) { erreur.value = e.message; }
}
async function supprimerPointage() {
  if (!(await confirmDialog(`Supprimer le pointage du ${jj(jour.value)}${d.value.equipes?.length > 1 ? ' pour ' + nomEquipe.value : ''} ?`, 'Supprimer'))) return;
  try { await api.del(`/chantiers/${props.chantierId}/pointage/${jour.value}` + qs({ equipe: equipe.value })); toast('Pointage supprimé'); await charger(); emit('change'); }
  catch (e) { erreur.value = e.message; }
}
async function annulerPaie(p) {
  if (!(await confirmDialog(`Annuler la paie du ${jj(p.debut)} au ${jj(p.fin)} (${dhs(p.total, 2)}) ?\nSon échéance est supprimée et les jours pointés redeviennent modifiables.`, 'Annuler la paie'))) return;
  try { await api.del(`/paies/${p.id}`); toast('Paie annulée'); await chargerPaie(); await charger(); emit('change'); }
  catch (e) { erreur.value = e.message; }
}
async function chargerOuvriers() {
  try { gestion.liste = await api.get(`/chantiers/${props.chantierId}/ouvriers` + qs({ tous: '1', equipe: equipe.value })); } catch (e) { erreur.value = e.message; }
}
async function basculer(o, actif) {
  if (!actif && !(await confirmDialog(`Retirer ${o.nom} du chantier ?\nIl n'apparaîtra plus au pointage ; ses jours déjà pointés et sa paie sont conservés. Vous pourrez le réactiver.`, 'Retirer'))) return;
  try { await api.put(`/ouvriers/${o.id}`, { actif }); toast(actif ? 'Ouvrier réactivé' : 'Ouvrier retiré'); await Promise.all([chargerOuvriers(), charger()]); }
  catch (e) { erreur.value = e.message; }
}
async function supprimer(o) {
  if (!(await confirmDialog(`Supprimer définitivement ${o.nom} ?`, 'Supprimer'))) return;
  try { await api.del(`/ouvriers/${o.id}`); toast('Ouvrier supprimé'); await Promise.all([chargerOuvriers(), charger()]); }
  catch (e) { erreur.value = e.message; }
}
async function chargerPaie() {
  if (!paie.debut || !paie.fin) return;
  try { paie.calc = await api.get(`/chantiers/${props.chantierId}/paie` + qs({ debut: paie.debut, fin: paie.fin })); paie.forfaits = Object.fromEntries(paie.calc.lignes.filter((l) => l.base === 'forfait').map((l) => [l.ouvrier_id, l.forfait_defaut || 0])); }
  catch (e) { erreur.value = e.message; }
}
async function cloturer() {
  if (!(await confirmDialog(`Clôturer la paie du ${jj(paie.debut)} au ${jj(paie.fin)} pour ${dhs(netPaie.value, 2)} ?\nLes pointages de la période ne pourront plus être modifiés. Une échéance « paie » sera créée.`, 'Clôturer'))) return;
  try {
    await api.post(`/chantiers/${props.chantierId}/paies`, { debut: paie.debut, fin: paie.fin, forfaits: paie.forfaits });
    toast('Paie clôturée'); await chargerPaie(); await charger(); emit('change');
  } catch (e) { erreur.value = e.message; }
}
onMounted(async () => { await charger(); await chargerTypes(); });
watch(jour, charger);
watch(equipe, (v, avant) => { if (avant && v !== avant) { charger(); gestion.edition = null; if (gestion.liste.length) chargerOuvriers(); } });
</script>

<style scoped>
.fiche-ouvrier { padding: 10px 12px; border: 1px solid var(--trait); border-radius: 12px; }
.saisie-paie { width: 100px; height: 34px; border: 1px solid var(--trait-fort); border-radius: 8px; padding: 0 8px; text-align: right; }
.petit-rond { width: 40px; height: 40px; flex: none; }
.fiche-ouvrier.retire { background: var(--fond); color: var(--texte-2); }
.liste-ouvriers { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 8px; }
.ouvrier { display: flex; gap: 8px; align-items: center; }
.bouton-ouvrier { flex: 1; min-width: 0; display: flex; align-items: center; gap: 12px; min-height: 60px; padding: 8px 12px; border-radius: 14px; border: 1.5px solid var(--or-2); background: var(--carte); cursor: pointer; font: inherit; color: inherit; }
.bouton-ouvrier:disabled { cursor: default; }
.ouvrier.demi .bouton-ouvrier { background: var(--or-fond); border-color: var(--trait); }
.ouvrier.absent .bouton-ouvrier { background: var(--fond); border-color: var(--trait); color: var(--texte-2); }
.etat { padding: 6px 10px; border-radius: 999px; font-size: 12px; font-weight: 700; background: var(--encre); color: var(--or-2); white-space: nowrap; }
.ouvrier.demi .etat { background: var(--or-1); color: #fff; }
.ouvrier.absent .etat { background: var(--trait-fort); color: #3A3732; }
.barre-pointage { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px; padding: 12px 14px; border-radius: 14px; background: var(--encre); color: #fff; position: sticky; bottom: 12px; z-index: 5; }
.barre-pointage b { color: var(--or-2); }
.repli { border-top: 1px solid var(--trait-2); padding-top: 12px; }
.repli summary { cursor: pointer; font-weight: 600; }
@media (max-width: 860px) { .liste-ouvriers { grid-template-columns: minmax(0, 1fr); } .barre-pointage { bottom: 76px; } }
</style>
