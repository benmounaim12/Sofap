<template>
  <div class="page">
    <RouterLink to="/equipes" class="petit discret" style="display: inline-flex; gap: 6px; align-items: center; margin-bottom: 10px"><Icone nom="retour" :taille="16" />Toutes les équipes</RouterLink>
    <div v-if="erreur && !e" class="alerte">{{ erreur }}</div>
    <div v-if="!e && !erreur" class="vide">Chargement…</div>
    <template v-if="e">
      <div class="titre-page">
        <div><div class="surtitre"><TagEquipe :interne="e.interne" /></div>
          <h1 style="margin-top: 6px"><span class="point-equipe" :style="{ background: e.couleur, width: '18px', height: '18px' }"></span>{{ e.nom }}</h1>
          <div class="discret petit" style="margin-top: 4px">{{ [e.responsable, e.telephone, e.ice && 'ICE ' + e.ice].filter(Boolean).join(' · ') || '—' }}</div></div>
        <div class="ligne" style="gap: 8px">
          <RouterLink v-if="e.fournisseur_id && can('fournisseurs', 'voir')" :to="`/fournisseurs/${e.fournisseur_id}`" class="btn">Fiche fournisseur</RouterLink>
          <button v-if="e.peut_demander_acompte" class="btn" @click="ouvrirDemandeAcompte"><Icone nom="plus" />Demander un acompte</button>
          <RouterLink v-if="!e.interne && can('depot', 'ajouter')" :to="{ path: '/depot', query: { nouvelle: 1, equipe: e.id, chantier: e.chantiers.find((c) => c.statut !== 'termine')?.id } }" class="btn"><Icone nom="plus" />Demander du matériel</RouterLink>
          <button v-if="e.peut_modifier" class="btn noir" @click="edition = { ...e }"><Icone nom="crayon" />Modifier</button>
        </div>
      </div>

      <div v-if="e.paiements" class="grille g4" style="gap: 10px; margin-bottom: 16px">
        <div class="carte"><div class="petit discret">Facturé (TTC)</div><b class="nb grand">{{ dhs(e.paiements.facture_ttc) }}</b><div class="petit discret">{{ e.paiements.nb }} facture(s) validée(s)</div></div>
        <div class="carte"><div class="petit discret">Réglé</div><b class="nb grand">{{ dhs(e.paiements.regle) }}</b></div>
        <div class="carte"><div class="petit discret">Reste à payer</div><b class="nb grand">{{ dhs(e.paiements.a_payer) }}</b></div>
        <div class="carte"><div class="petit discret">En retard</div><b class="nb grand" :style="{ color: e.paiements.en_retard ? 'var(--rouge)' : '' }">{{ dhs(e.paiements.en_retard) }}</b></div>
      </div>
      <div v-if="e.achats && e.a_retenir > 0" class="info" style="margin-bottom: 16px; display: flex; gap: 12px; align-items: center; flex-wrap: wrap">
        <span>Achats et acomptes de {{ e.nom }} à retenir : <b>{{ dhs(e.a_retenir, 2) }}</b>. Reste à payer après retenue : <b>{{ dhs(Math.max(0, e.paiements.a_payer - e.a_retenir), 2) }}</b>.</span>
        <button v-if="can('echeances', 'ajouter')" type="button" class="btn petit noir" style="margin-left: auto" @click="ouvrirRetenue">Retenir sur une échéance</button>
      </div>

      <div style="display: flex; flex-wrap: wrap; gap: 16px; align-items: flex-start">
        <div style="flex: 999 1 520px; min-width: 0; display: flex; flex-direction: column; gap: 16px">
          <section class="carte">
            <h2 style="margin-bottom: 10px">Chantiers</h2>
            <div v-if="!e.chantiers.length" class="discret petit">L'équipe n'est sur aucun chantier. Ajoutez-la depuis un chantier (« Équipes » → Gérer).</div>
            <div v-else class="defile" style="border-radius: 12px"><table class="tableau" style="min-width: 480px">
              <thead><tr><th>Chantier</th><th>Depuis</th><th class="d">Ouvriers</th><th class="d">Tâches en cours</th></tr></thead>
              <tbody><tr v-for="c in e.chantiers" :key="c.id" style="cursor: pointer" @click="$router.push(`/chantiers/${c.id}/equipe/${e.id}`)">
                <td><b>{{ c.nom }}</b> <span class="discret petit">{{ c.code }}</span><span v-if="c.statut === 'termine'" class="pastille" style="margin-left: 6px">Terminé</span></td>
                <td class="discret">{{ jj(c.depuis) }}</td><td class="d nb">{{ c.ouvriers }}</td><td class="d nb">{{ c.taches_ouvertes }}</td></tr></tbody>
            </table></div>
          </section>

          <section v-if="e.paiements && (e.paiements.factures.length || e.paiements.echeances.length)" class="carte">
            <h2 style="margin-bottom: 10px">Situations, factures et échéances</h2>
            <div class="defile" style="border-radius: 12px"><table class="tableau" style="min-width: 520px">
              <tbody>
                <tr v-for="f in e.paiements.factures" :key="'f' + f.id"><td><RouterLink :to="`/factures/${f.id}`">Facture {{ f.numero || '' }}</RouterLink></td><td class="discret">{{ f.chantier_nom }}</td><td class="discret">{{ jj(f.date_facture) }}</td>
                  <td><span class="pastille" :class="f.statut === 'validee' ? 'vert' : 'or'">{{ f.statut === 'validee' ? 'Validée' : 'À vérifier' }}</span></td><td class="d nb">{{ dhs(f.montant_ttc, 2) }}</td></tr>
                <tr v-for="x in e.paiements.echeances" :key="'e' + x.id"><td>{{ x.libelle }}</td><td class="discret">{{ x.chantier_nom }}</td>
                  <td :class="x.date_echeance < aujourdhui() ? 'retard-txt' : 'discret'">à payer le {{ jj(x.date_echeance) }}</td><td></td><td class="d nb">{{ dhs(x.montant, 2) }}</td></tr>
              </tbody>
            </table></div>
            <div class="discret petit" style="margin-top: 8px">Les situations de l'équipe s'enregistrent comme des factures fournisseur (photo ou PDF), sur le chantier concerné.</div>
          </section>

          <section v-if="e.acomptes" class="carte">
            <div class="entre" style="margin-bottom: 10px; flex-wrap: wrap; gap: 8px"><h2>Acomptes</h2>
              <span v-if="acomptesAttente" class="pastille or">{{ acomptesAttente }} demande(s) en attente</span></div>
            <div v-if="!e.acomptes.length" class="discret petit">Aucun acompte demandé.{{ e.peut_demander_acompte ? ' Bouton « Demander un acompte » en haut de la fiche.' : '' }}</div>
            <div v-else class="defile" style="border-radius: 12px"><table class="tableau" style="min-width: 560px">
              <thead><tr><th>Demandé le</th><th>Chantier</th><th>Motif</th><th class="d">Montant</th><th>État</th><th></th></tr></thead>
              <tbody><tr v-for="a in e.acomptes" :key="a.id" :style="{ opacity: ['refuse', 'annule'].includes(a.etat) ? 0.55 : 1 }">
                <td class="discret">{{ jj(a.demande_le) }}<br><span class="petit">{{ a.demande_par_nom }}</span></td>
                <td class="discret">{{ a.chantier_nom }}</td>
                <td>{{ a.motif || '—' }}<div v-if="a.motif_refus" class="petit discret">{{ a.motif_refus }}</div></td>
                <td class="d nb">{{ dhs(a.etat === 'verse' ? a.montant_verse : a.montant, 2) }}</td>
                <td><span class="pastille" :class="ETAT_ACOMPTE[a.etat][1]">{{ ETAT_ACOMPTE[a.etat][0] }}</span>
                  <div v-if="a.etat === 'a_verser'" class="petit discret">prévu le {{ jj(a.date_echeance) }}</div>
                  <div v-else-if="a.etat === 'verse'" class="petit discret">le {{ jj(a.reglee_le) }} · {{ a.retenue_id ? 'retenu' : 'à retenir' }}</div></td>
                <td class="d" style="white-space: nowrap">
                  <template v-if="a.etat === 'demande'">
                    <button v-if="e.peut_decider_acompte" type="button" class="btn petit noir" @click="ouvrirAccord(a)">Accorder</button>
                    <button v-if="e.peut_decider_acompte" type="button" class="btn lien petit" @click="refuserAcompte(a, false)">Refuser</button>
                    <button v-else type="button" class="btn lien petit" @click="refuserAcompte(a, true)">Annuler</button>
                  </template></td></tr></tbody>
            </table></div>
            <div class="discret petit" style="margin-top: 8px">Un acompte accordé devient une échéance de versement dans l'échéancier. Une fois versé (« Réglée »), il est déduit avec les achats sur une prochaine situation de l'équipe.</div>
          </section>

          <section v-if="e.achats" class="carte">
            <div class="entre" style="margin-bottom: 10px; flex-wrap: wrap; gap: 8px"><h2>Achats et acomptes à déduire</h2>
              <span class="pastille" :class="e.a_retenir > 0 ? 'or' : 'vert'">{{ e.a_retenir > 0 ? dhs(e.a_retenir) + ' à retenir' : 'Tout est retenu' }}</span></div>
            <div v-if="!e.achats.length" class="discret petit">Rien d'imputé à cette équipe. Choisissez l'équipe sur une facture, une demande de matériel ou un bon de gasoil ; les acomptes versés s'ajoutent ici.</div>
            <div v-else class="defile" style="border-radius: 12px"><table class="tableau" style="min-width: 560px">
              <thead><tr><th>Date</th><th>Achat</th><th>Chantier</th><th class="d">Montant</th><th>Retenue</th></tr></thead>
              <tbody><tr v-for="a in e.achats" :key="a.type + a.id">
                <td class="discret">{{ jj(a.jour) }}</td>
                <td><RouterLink v-if="a.type === 'facture'" :to="`/factures/${a.id}`">{{ a.libelle }}</RouterLink><template v-else>{{ a.libelle }}</template></td>
                <td class="discret">{{ a.chantier_nom }}</td><td class="d nb">{{ dhs(a.montant, 2) }}</td>
                <td><span class="pastille" :class="a.retenue_id ? 'vert' : 'or'">{{ a.retenue_id ? 'retenu' : 'à retenir' }}</span></td></tr></tbody>
            </table></div>
            <div v-if="e.retenues?.length" style="margin-top: 12px">
              <div class="etiquette" style="margin-bottom: 6px">Retenues effectuées</div>
              <div v-for="r in e.retenues" :key="r.id" class="entre petit" style="padding: 6px 0; border-top: 1px solid var(--trait-2); gap: 8px">
                <span><b>{{ dhs(r.montant, 2) }}</b> sur « {{ r.echeance_libelle || 'échéance supprimée' }} »<span v-if="r.date_echeance" class="discret"> (à payer le {{ jj(r.date_echeance) }})</span>
                  <span class="discret"> · {{ r.auteur_nom }}, {{ jj(r.cree_le) }}</span></span>
                <button v-if="r.echeance_statut === 'a_venir' && can('echeances', 'ajouter')" type="button" class="btn lien petit" @click="annulerRetenue(r)">Annuler</button></div>
            </div>
            <div class="discret petit" style="margin-top: 8px">Factures en TTC, gasoil en TTC, matériel livré au coût moyen, acomptes au montant versé. Une retenue réduit le montant de l'échéance choisie.</div>
          </section>
        </div>

        <div style="flex: 1 1 300px; max-width: 420px; display: flex; flex-direction: column; gap: 16px">
          <section class="carte">
            <div class="entre" style="margin-bottom: 10px"><h2>Matériel et engins</h2>
              <button v-if="e.peut_materiel" type="button" class="btn petit" @click="mat = { designation: '', reference: '', chantier_id: '' }"><Icone nom="plus" :taille="16" />Ajouter</button></div>
            <div v-if="!e.materiels.length" class="discret petit">Aucun matériel enregistré.</div>
            <div v-for="m in e.materiels" :key="m.id" class="entre petit" style="padding: 8px 0; border-top: 1px solid var(--trait-2); gap: 8px" :style="{ opacity: m.actif ? 1 : 0.5 }">
              <span><b>{{ m.designation }}</b><template v-if="m.reference"> · {{ m.reference }}</template><br><span class="discret">{{ m.chantier_nom || 'Pas sur un chantier' }}</span></span>
              <button v-if="e.peut_materiel" type="button" class="btn lien petit" @click="mat = { ...m, chantier_id: m.chantier_id || '' }">Modifier</button></div>
          </section>
          <section v-if="e.comptes" class="carte">
            <div class="entre" style="margin-bottom: 10px"><h2>Comptes d'accès</h2><RouterLink v-if="can('utilisateurs', 'ajouter')" to="/equipe" class="petit" style="font-weight: 600">Gérer</RouterLink></div>
            <div v-if="!e.comptes.length" class="discret petit">Aucun compte. {{ e.interne ? '' : 'Créez un compte « Chef d\'équipe » rattaché à cette équipe dans Utilisateurs.' }}</div>
            <div v-for="u in e.comptes" :key="u.id" class="petit" style="padding: 6px 0; border-top: 1px solid var(--trait-2)" :style="{ opacity: u.actif ? 1 : 0.5 }"><b>{{ u.nom }}</b> · {{ u.role }}<br><span class="discret">{{ u.email }}</span></div>
          </section>
        </div>
      </div>
    </template>
    <div v-if="retenue" class="voile" @click.self="retenue = null">
      <form class="fenetre" role="dialog" aria-modal="true" style="max-width: 520px" @submit.prevent="retenir">
        <div class="entre"><h2>Retenir les achats</h2><button type="button" class="btn rond" aria-label="Fermer" @click="retenue = null"><Icone nom="fermer" /></button></div>
        <p style="margin: 0">Les achats et acomptes à retenir (<b>{{ dhs(e.a_retenir, 2) }}</b>) seront déduits de l'échéance choisie.</p>
        <div v-if="!e.paiements?.echeances?.length" class="alerte">Aucune échéance à venir pour ce sous-traitant. Enregistrez d'abord sa situation (facture) ou une échéance.</div>
        <label v-else class="champ">Échéance<select v-model="retenue.echeance_id" required>
          <option v-for="x in e.paiements.echeances" :key="x.id" :value="x.id" :disabled="x.montant < e.a_retenir">{{ x.libelle }} — {{ dhs(x.montant, 2) }} — le {{ jj(x.date_echeance) }}{{ x.montant < e.a_retenir ? ' (trop faible)' : '' }}</option></select></label>
        <div v-if="erreurRetenue" class="alerte">{{ erreurRetenue }}</div>
        <div class="pied-fenetre"><button type="button" class="btn" @click="retenue = null">Annuler</button><button class="btn noir" :disabled="!retenue.echeance_id">Retenir</button></div>
      </form>
    </div>
    <div v-if="acompte" class="voile" @click.self="acompte = null">
      <form class="fenetre" role="dialog" aria-modal="true" style="max-width: 480px" @submit.prevent="envoyerAcompte">
        <div class="entre"><h2>{{ acompte.id ? 'Accorder l\'acompte' : 'Demander un acompte' }}</h2><button type="button" class="btn rond" aria-label="Fermer" @click="acompte = null"><Icone nom="fermer" /></button></div>
        <p v-if="!acompte.id" class="petit discret" style="margin: 0">L'acompte sera déduit d'une prochaine situation de l'équipe.</p>
        <div class="formulaire">
          <label v-if="!acompte.id" class="champ large">Chantier<select v-model="acompte.chantier_id" required><option value="" disabled>Choisir…</option>
            <option v-for="c in e.chantiers.filter((c) => c.statut !== 'termine')" :key="c.id" :value="c.id">{{ c.nom }}</option></select></label>
          <label class="champ">Montant (Dhs)<input v-model="acompte.montant" type="number" min="1" step="0.01" required></label>
          <template v-if="acompte.id">
            <label class="champ">Versement prévu le<input v-model="acompte.date_versement" type="date" required></label>
            <label class="champ">Mode<select v-model="acompte.mode"><option value="especes">Espèces</option><option value="cheque">Chèque</option><option value="virement">Virement</option></select></label>
          </template>
          <label v-else class="champ large">Motif<input v-model="acompte.motif" maxlength="300" placeholder="Paie des ouvriers, avance sur travaux…"></label>
        </div>
        <p v-if="acompte.id" class="petit discret" style="margin: 0">Une échéance de versement est créée dans l'échéancier ; on la marque « Réglée » au moment du paiement.</p>
        <div v-if="erreurAcompte" class="alerte">{{ erreurAcompte }}</div>
        <div class="pied-fenetre"><button type="button" class="btn" @click="acompte = null">Annuler</button><button class="btn noir">{{ acompte.id ? 'Accorder' : 'Envoyer la demande' }}</button></div>
      </form>
    </div>
    <EquipeForm v-if="edition" :equipe="edition" @fermer="edition = null" @ok="() => { edition = null; charger(); }" />
    <div v-if="mat" class="voile" @click.self="mat = null">
      <form class="fenetre" role="dialog" aria-modal="true" style="max-width: 480px" @submit.prevent="enregistrerMateriel">
        <div class="entre"><h2>{{ mat.id ? 'Modifier le matériel' : 'Nouveau matériel' }}</h2><button type="button" class="btn rond" aria-label="Fermer" @click="mat = null"><Icone nom="fermer" /></button></div>
        <div class="formulaire">
          <label class="champ large">Désignation<input v-model="mat.designation" required maxlength="120" placeholder="Pelle hydraulique, bétonnière, camion…"></label>
          <label class="champ">Immatriculation ou n° de série<input v-model="mat.reference" maxlength="60"></label>
          <label class="champ">Sur le chantier<select v-model="mat.chantier_id"><option value="">—</option><option v-for="c in e.chantiers" :key="c.id" :value="c.id">{{ c.nom }}</option></select></label>
          <label v-if="mat.id" class="coche large"><input v-model="mat.actif" type="checkbox">En service</label>
        </div>
        <div class="pied-fenetre"><button type="button" class="btn" @click="mat = null">Annuler</button><button class="btn noir">Enregistrer</button></div>
      </form>
    </div>
  </div>
</template>
<script setup>
import { ref, computed, onMounted } from 'vue';
import { api } from '../api.js';
import { can, toast, confirmDialog } from '../store.js';
import { dhs, jj, aujourdhui } from '../utils.js';
import Icone from '../components/Icone.vue';
import EquipeForm from '../components/EquipeForm.vue';
import TagEquipe from '../components/TagEquipe.vue';
const props = defineProps({ id: String });
const e = ref(null), erreur = ref(''), edition = ref(null), mat = ref(null);
async function charger() { try { e.value = await api.get(`/equipes/${props.id}`); erreur.value = ''; } catch (x) { erreur.value = x.message; } }
async function enregistrerMateriel() {
  const corps = { designation: mat.value.designation, reference: mat.value.reference, chantier_id: mat.value.chantier_id || null, actif: mat.value.actif };
  try {
    if (mat.value.id) await api.put(`/materiels/${mat.value.id}`, corps); else await api.post(`/equipes/${props.id}/materiels`, corps);
    mat.value = null; toast('Matériel enregistré'); await charger();
  } catch (x) { toast(x.message); }
}
// Retenue des achats sur une échéance du sous-traitant
const retenue = ref(null), erreurRetenue = ref('');
function ouvrirRetenue() { erreurRetenue.value = ''; retenue.value = { echeance_id: e.value.paiements?.echeances?.find((x) => x.montant >= e.value.a_retenir)?.id || '' }; }
async function retenir() {
  erreurRetenue.value = '';
  try { await api.post(`/equipes/${props.id}/retenues`, { echeance_id: retenue.value.echeance_id }); retenue.value = null; toast('Achats retenus sur l\'échéance'); await charger(); }
  catch (x) { erreurRetenue.value = x.message; }
}
async function annulerRetenue(r) {
  if (!(await confirmDialog(`Annuler la retenue de ${dhs(r.montant, 2)} ?\nL'échéance retrouve son montant et les achats redeviennent à retenir.`, 'Annuler la retenue'))) return;
  try { await api.del(`/retenues/${r.id}`); toast('Retenue annulée'); await charger(); } catch (x) { toast(x.message); }
}
// Acomptes
const ETAT_ACOMPTE = { demande: ['En attente', 'or'], a_verser: ['Accordé, à verser', 'noire'], verse: ['Versé', 'vert'], refuse: ['Refusé', ''], annule: ['Annulé', ''] };
const acomptesAttente = computed(() => (e.value?.acomptes || []).filter((a) => a.etat === 'demande').length);
const acompte = ref(null), erreurAcompte = ref('');
function ouvrirDemandeAcompte() {
  erreurAcompte.value = '';
  const ouverts = e.value.chantiers.filter((c) => c.statut !== 'termine');
  acompte.value = { chantier_id: ouverts.length === 1 ? ouverts[0].id : '', montant: '', motif: '' };
}
function ouvrirAccord(a) { erreurAcompte.value = ''; acompte.value = { id: a.id, montant: a.montant, date_versement: aujourdhui(), mode: 'especes' }; }
async function envoyerAcompte() {
  erreurAcompte.value = '';
  const a = acompte.value;
  try {
    if (a.id) { await api.post(`/acomptes/${a.id}/accorder`, { montant: a.montant, date_versement: a.date_versement, mode: a.mode }); toast('Acompte accordé : échéance de versement créée'); }
    else { await api.post(`/equipes/${props.id}/acomptes`, { chantier_id: a.chantier_id, montant: a.montant, motif: a.motif }); toast('Demande d\'acompte envoyée'); }
    acompte.value = null; await charger();
  } catch (x) { erreurAcompte.value = x.message; }
}
async function refuserAcompte(a, annulation) {
  if (!(await confirmDialog(annulation ? `Annuler la demande d'acompte de ${dhs(a.montant, 2)} ?` : `Refuser la demande d'acompte de ${dhs(a.montant, 2)} ?`, annulation ? 'Annuler la demande' : 'Refuser'))) return;
  try { await api.post(`/acomptes/${a.id}/refuser`, {}); toast(annulation ? 'Demande annulée' : 'Demande refusée'); await charger(); } catch (x) { toast(x.message); }
}
onMounted(charger);
</script>
