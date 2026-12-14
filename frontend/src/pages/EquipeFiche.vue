<template>
  <div class="page">
    <RouterLink to="/equipes" class="petit discret" style="display: inline-flex; gap: 6px; align-items: center; margin-bottom: 10px"><Icone nom="retour" :taille="16" />Toutes les équipes</RouterLink>
    <div v-if="erreur && !e" class="alerte">{{ erreur }}</div>
    <div v-if="!e && !erreur" class="vide">Chargement…</div>
    <template v-if="e">
      <div class="titre-page">
        <div><div class="surtitre">{{ e.interne ? 'Équipe interne' : 'Prestataire' }}</div>
          <h1 style="margin-top: 6px"><span class="point-equipe" :style="{ background: e.couleur, width: '18px', height: '18px' }"></span>{{ e.nom }}</h1>
          <div class="discret petit" style="margin-top: 4px">{{ [e.responsable, e.telephone, e.ice && 'ICE ' + e.ice].filter(Boolean).join(' · ') || '—' }}</div></div>
        <div class="ligne" style="gap: 8px">
          <RouterLink v-if="e.fournisseur_id && can('fournisseurs', 'voir')" :to="`/fournisseurs/${e.fournisseur_id}`" class="btn">Fiche fournisseur</RouterLink>
          <button v-if="e.peut_modifier" class="btn noir" @click="edition = { ...e }"><Icone nom="crayon" />Modifier</button>
        </div>
      </div>

      <div v-if="e.paiements" class="grille g4" style="gap: 10px; margin-bottom: 16px">
        <div class="carte"><div class="petit discret">Facturé (TTC)</div><b class="nb grand">{{ dhs(e.paiements.facture_ttc) }}</b><div class="petit discret">{{ e.paiements.nb }} facture(s) validée(s)</div></div>
        <div class="carte"><div class="petit discret">Réglé</div><b class="nb grand">{{ dhs(e.paiements.regle) }}</b></div>
        <div class="carte"><div class="petit discret">Reste à payer</div><b class="nb grand">{{ dhs(e.paiements.a_payer) }}</b></div>
        <div class="carte"><div class="petit discret">En retard</div><b class="nb grand" :style="{ color: e.paiements.en_retard ? 'var(--rouge)' : '' }">{{ dhs(e.paiements.en_retard) }}</b></div>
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
import { ref, onMounted } from 'vue';
import { api } from '../api.js';
import { can, toast } from '../store.js';
import { dhs, jj, aujourdhui } from '../utils.js';
import Icone from '../components/Icone.vue';
import EquipeForm from '../components/EquipeForm.vue';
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
onMounted(charger);
</script>
