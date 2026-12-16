<template>
  <div v-if="c" class="page" style="max-width: 1200px">
    <div class="titre-page">
      <div><div class="surtitre"><RouterLink to="/clients">Clients</RouterLink> · {{ c.code }}</div><h1 style="margin-top: 6px">{{ c.nom }} <span v-if="c.actif === false" class="pastille">archivé</span></h1>
        <div class="discret petit">{{ [TYPES[c.type], c.ice && 'ICE ' + c.ice, c.contact, c.telephone, c.email, c.ville].filter(Boolean).join(' · ') }}</div></div>
      <div class="ligne" style="gap: 8px">
        <button v-if="can('clients', 'modifier')" class="btn" @click="edition = c">Modifier</button>
        <button v-if="can('clients', 'ajouter')" class="btn noir" @click="projet = { client_id: c.id, statut: 'en_cours' }"><Icone nom="plus" />Projet</button>
      </div>
    </div>

    <div v-if="c.compte" class="grille g4" style="gap: 10px; margin-bottom: 16px">
      <div class="carte"><div class="petit discret">Décomptes envoyés (TTC)</div><b class="nb grand">{{ dhs(c.compte.facture) }}</b></div>
      <div class="carte"><div class="petit discret">Encaissé</div><b class="nb grand" style="color: var(--vert-encre)">{{ dhs(c.compte.encaisse) }}</b></div>
      <div class="carte"><div class="petit discret">Reste à encaisser</div><b class="nb grand">{{ dhs(c.compte.reste) }}</b>
        <div v-if="c.compte.echu" class="petit" style="color: var(--rouge); font-weight: 600">dont {{ dhs(c.compte.echu) }} en retard</div></div>
      <div class="carte"><div class="petit discret">Retenues de garantie</div><b class="nb grand">{{ dhs(c.compte.retenue) }}</b><div class="petit discret">à libérer à la réception définitive</div></div>
    </div>

    <h2 style="margin: 8px 0 10px">Projets</h2>
    <div v-if="!c.projets.length" class="vide carte">Aucun projet. Créez un projet puis rattachez-y les chantiers.</div>
    <section v-for="p in c.projets" :key="p.id" class="carte" style="margin-bottom: 14px">
      <div class="entre" style="flex-wrap: wrap; gap: 8px">
        <div><span class="discret petit">{{ p.code }}</span> <b style="font-size: 17px">{{ p.nom }}</b> <span class="pastille" :class="{ vert: p.statut === 'en_cours', or: p.statut === 'suspendu' }">{{ STATUTS[p.statut] }}</span>
          <div v-if="p.description || p.ville" class="petit discret">{{ [p.ville, p.description].filter(Boolean).join(' · ') }}</div></div>
        <div class="ligne" style="gap: 6px">
          <button v-if="can('chantiers', 'ajouter')" class="btn petit" @click="nouveauChantier = p.id"><Icone nom="plus" />Chantier</button>
          <button v-if="can('clients', 'modifier')" class="btn lien petit" @click="projet = { ...p }">Modifier</button>
        </div>
      </div>
      <div v-if="p.synthese" class="grille g5" style="gap: 8px; margin: 12px 0">
        <div><div class="petit discret">Marchés HT</div><b class="nb">{{ dhs(p.synthese.marche_ht) }}</b></div>
        <div><div class="petit discret">Travaux décomptés HT</div><b class="nb">{{ dhs(p.synthese.travaux_ht) }}</b></div>
        <div><div class="petit discret">Reste à réaliser HT</div><b class="nb">{{ dhs(p.synthese.reste_a_realiser_ht) }}</b></div>
        <div><div class="petit discret">Dépenses HT</div><b class="nb">{{ dhs(p.synthese.depenses_ht) }}</b></div>
        <div><div class="petit discret">Marge HT</div><b class="nb" :style="{ color: p.synthese.marge_ht < 0 ? 'var(--rouge)' : 'var(--vert-encre)' }">{{ dhs(p.synthese.marge_ht) }}</b></div>
      </div>
      <table v-if="p.chantiers.length" class="tableau">
        <thead><tr><th>Chantier</th><th>Statut</th><th class="d">Avancement</th><template v-if="p.synthese"><th class="d">Marché HT</th><th class="d">Décompté HT</th><th class="d">Dépenses HT</th><th class="d">Marge HT</th></template></tr></thead>
        <tbody><tr v-for="ch in p.chantiers" :key="ch.id" style="cursor: pointer" @click="$router.push('/chantiers/' + ch.id)">
          <td><span class="discret petit">{{ ch.code }}</span> <b>{{ ch.nom }}</b></td><td>{{ STATUTS[ch.statut] }}</td><td class="d nb">{{ Math.round(ch.avancement) }} %</td>
          <template v-if="p.synthese"><td class="d nb">{{ dhs(ch.montant_marche_ht) }}</td><td class="d nb">{{ dhs(ch.travaux_ht) }}</td><td class="d nb">{{ dhs(ch.depenses_ht) }}</td>
            <td class="d nb" :style="{ color: ch.travaux_ht - ch.depenses_ht < 0 ? 'var(--rouge)' : '' }">{{ dhs(ch.travaux_ht - ch.depenses_ht) }}</td></template>
        </tr></tbody>
      </table>
      <div v-else class="petit discret">Aucun chantier rattaché.</div>
    </section>

    <div v-if="c.a_encaisser?.length" class="carte" style="margin-bottom: 14px">
      <h2 style="margin-top: 0">À encaisser</h2>
      <table class="tableau"><thead><tr><th>Échéance</th><th>Objet</th><th>Chantier</th><th class="d">Montant</th></tr></thead>
        <tbody><tr v-for="e in c.a_encaisser" :key="e.id"><td :style="{ color: e.en_retard ? 'var(--rouge)' : '' }">{{ jj(e.date_echeance) }}{{ e.en_retard ? ' · en retard' : '' }}</td>
          <td>{{ e.libelle }}</td><td>{{ e.chantier_nom }}</td><td class="d nb"><b>{{ dhs(e.montant, 2) }}</b></td></tr></tbody></table>
      <div class="petit discret" style="margin-top: 6px">L'encaissement se confirme dans Échéances : le montant arrive alors sur le compte bancaire choisi.</div>
    </div>

    <div v-if="c.releve" class="carte">
      <h2 style="margin-top: 0">Relevé de compte</h2>
      <div v-if="!c.releve.length" class="petit discret">Aucun décompte envoyé.</div>
      <table v-else class="tableau"><thead><tr><th>Date</th><th>Opération</th><th class="d">Dû (décompte)</th><th class="d">Encaissé</th><th class="d">Solde</th></tr></thead>
        <tbody><tr v-for="(l, k) in c.releve" :key="k"><td>{{ jj(l.date) }}</td><td>{{ l.libelle }}</td><td class="d nb">{{ l.debit != null ? nombre(l.debit) : '' }}</td>
          <td class="d nb" style="color: var(--vert-encre)">{{ l.credit != null ? nombre(l.credit) : '' }}</td><td class="d nb"><b>{{ nombre(l.solde) }}</b></td></tr></tbody></table>
    </div>

    <ClientForm v-if="edition" :client="edition" @fermer="edition = null" @ok="() => { edition = null; charger(); }" @supprime="(r) => (r.archive ? (edition = null, charger()) : $router.push('/clients'))" />
    <ChantierForm v-if="nouveauChantier" :chantier="{}" :projet-id="nouveauChantier" @fermer="nouveauChantier = null" @ok="(id) => $router.push('/chantiers/' + id)" />
    <div v-if="projet" class="voile" @click.self="projet = null">
      <form class="fenetre" role="dialog" aria-modal="true" @submit.prevent="enregistrerProjet">
        <div class="entre"><h2>{{ projet.id ? 'Modifier le projet' : 'Nouveau projet' }}</h2><button type="button" class="btn rond" aria-label="Fermer" @click="projet = null"><Icone nom="fermer" /></button></div>
        <div class="formulaire">
          <label class="champ large">Nom du projet<input v-model="projet.nom" required maxlength="200" placeholder="ex. Résidence Al Andalous"></label>
          <label class="champ">Ville<input v-model="projet.ville" maxlength="80"></label>
          <label class="champ">Statut<select v-model="projet.statut"><option v-for="(l, k) in STATUTS" :key="k" :value="k">{{ l }}</option></select></label>
          <label class="champ">Début<input v-model="projet.date_debut" type="date"></label>
          <label class="champ large">Description<input v-model="projet.description" maxlength="1000"></label>
        </div>
        <div v-if="erreur" class="alerte">{{ erreur }}</div>
        <div class="pied-fenetre"><button v-if="projet.id" type="button" class="btn danger" style="margin-right: auto" @click="supprimerProjet">Supprimer</button><button type="button" class="btn" @click="projet = null">Annuler</button><button class="btn noir">Enregistrer</button></div>
      </form>
    </div>
  </div>
</template>
<script setup>
import { ref, onMounted } from 'vue';
import { api } from '../api.js';
import { can, toast, confirmDialog } from '../store.js';
import { dhs, nombre, jj, STATUTS } from '../utils.js';
import Icone from '../components/Icone.vue';
import ClientForm from '../components/ClientForm.vue';
import ChantierForm from '../components/ChantierForm.vue';
const props = defineProps({ id: String });
const TYPES = { prive: 'Privé', public: 'Public', particulier: 'Particulier' };
const c = ref(null), edition = ref(null), projet = ref(null), nouveauChantier = ref(null), erreur = ref('');
async function charger() { c.value = await api.get('/clients/' + props.id); }
async function enregistrerProjet() {
  erreur.value = '';
  try {
    if (projet.value.id) await api.put('/projets/' + projet.value.id, projet.value); else await api.post('/projets', projet.value);
    projet.value = null; toast('Projet enregistré'); await charger();
  } catch (e) { erreur.value = e.message; }
}
async function supprimerProjet() {
  if (!(await confirmDialog(`Supprimer le projet ${projet.value.nom} ?`, 'Supprimer'))) return;
  try { await api.del('/projets/' + projet.value.id); projet.value = null; toast('Projet supprimé'); await charger(); } catch (e) { erreur.value = e.message; }
}
onMounted(charger);
</script>
