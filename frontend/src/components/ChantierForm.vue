<template>
  <div class="voile" @click.self="$emit('fermer')">
    <form class="fenetre large" role="dialog" aria-modal="true" @submit.prevent="enregistrer">
      <div class="entre"><h2>{{ chantier.id ? 'Modifier le chantier' : 'Nouveau chantier' }}</h2>
        <button type="button" class="btn rond" aria-label="Fermer" @click="$emit('fermer')"><Icone nom="fermer" /></button></div>
      <div class="formulaire">
        <label class="champ large">Nom du chantier<input v-model="f.nom" required maxlength="120" placeholder="ex. Jnane Azzahrae"></label>
        <label class="champ">Projet (client)<select v-model="f.projet_id"><option value="">— Sans projet —</option>
          <option v-for="p in projets" :key="p.id" :value="p.id">{{ p.client_nom }} — {{ p.nom }}</option></select></label>
        <label v-if="!f.projet_id" class="champ">Maître d'ouvrage<input v-model="f.maitre_ouvrage" maxlength="200"></label>
        <label class="champ">Ville<input v-model="f.ville" maxlength="80"></label>
        <label class="champ large">Adresse<input v-model="f.adresse" maxlength="300"></label>
        <label class="champ">Type de marché<select v-model="f.type_marche"><option value="prive">Privé</option><option value="public">Public</option></select></label>
        <label class="champ">Chef de chantier<select v-model="f.chef_id"><option value="">—</option><option v-for="u in utilisateurs" :key="u.id" :value="u.id">{{ u.nom }} ({{ u.role }})</option></select></label>
        <template v-if="can('budget', 'montants')">
          <label class="champ">Montant du marché HT (Dhs)<input v-model="f.montant_marche_ht" type="number" min="0" step="0.01" inputmode="decimal"></label>
          <label class="champ">Budget de dépenses HT (Dhs)<input v-model="f.budget_ht" type="number" min="0" step="0.01" inputmode="decimal" :disabled="!c.id && totalPostes > 0">
            <span v-if="!c.id && totalPostes > 0" class="petit discret">Total des postes ci-dessous</span></label>
        </template>
        <label class="champ">Début<input v-model="f.date_debut" type="date"></label>
        <label class="champ">Fin prévue<input v-model="f.date_fin_prevue" type="date"></label>
        <label class="champ">Statut<select v-model="f.statut"><option v-for="(l, k) in STATUTS" :key="k" :value="k">{{ l }}</option></select></label>
        <label class="champ">Avancement (%)<input v-model.number="f.avancement" type="number" min="0" max="100" step="1"></label>
      </div>
      <template v-if="!c.id && can('budget', 'montants') && postes.length">
        <div class="etiquette">Budget par poste <span class="discret" style="text-transform: none; letter-spacing: 0">— facultatif, modifiable ensuite dans « Budget et stock »</span></div>
        <div class="postes-creation">
          <div v-for="(p, i) in postes" :key="p.code || i" class="ligne" style="gap: 8px">
            <input v-if="!p.code" v-model="p.libelle" placeholder="Nouveau poste" maxlength="80" class="saisie" style="flex: 1" aria-label="Nom du poste">
            <span v-else style="flex: 1">{{ p.libelle }}</span>
            <input v-model.number="p.montant_ht" type="number" min="0" step="1000" class="saisie" style="width: 160px; text-align: right" :aria-label="'Budget ' + (p.libelle || 'poste')">
          </div>
          <div class="entre"><button type="button" class="btn lien petit" @click="postes.push({ libelle: '', montant_ht: '' })">+ Ajouter un poste</button>
            <span class="petit">Total : <b>{{ totalPostes.toLocaleString('fr-FR') }} Dhs HT</b></span></div>
        </div>
      </template>
      <div class="etiquette">Règles propres à ce chantier</div>
      <div class="formulaire">
        <label class="champ">Pointage<select v-model="f.regle_pointage"><option v-for="(l, k) in REGLES" :key="k" :value="k">{{ l }}</option></select></label>
        <label class="champ">Paie des ouvriers<select v-model="f.periodicite_paie"><option v-for="(l, k) in PAIES" :key="k" :value="k">{{ l }}</option></select></label>
        <label class="champ">Retenue de garantie sur décomptes (%)<input v-model.number="f.retenue_garantie_pct" type="number" min="0" max="20" step="0.5"></label>
      </div>
      <div v-if="erreur" class="alerte" role="alert">{{ erreur }}</div>
      <div class="pied-fenetre">
        <button v-if="chantier.id && can('chantiers', 'supprimer')" type="button" class="btn danger" style="margin-right: auto" @click="supprimer">Supprimer</button>
        <button type="button" class="btn" @click="$emit('fermer')">Annuler</button>
        <button class="btn noir" :disabled="envoi">Enregistrer</button>
      </div>
    </form>
  </div>
</template>
<script setup>
import { reactive, ref, computed, onMounted, watch } from 'vue';
import { useRouter } from 'vue-router';
import { api } from '../api.js';
import { can, confirmDialog, state, toast } from '../store.js';
import { STATUTS, REGLES, PAIES } from '../utils.js';
import Icone from './Icone.vue';

const props = defineProps({ chantier: Object, projetId: String });
const emit = defineEmits(['fermer', 'ok']);
const router = useRouter();
const c = props.chantier;
const f = reactive({ nom: c.nom || '', maitre_ouvrage: c.maitre_ouvrage || '', ville: c.ville || '', adresse: c.adresse || '', type_marche: c.type_marche || 'prive',
  chef_id: c.chef_id || '', montant_marche_ht: c.montant_marche_ht ?? '', budget_ht: c.budget_ht ?? '', date_debut: c.date_debut || '', date_fin_prevue: c.date_fin_prevue || '',
  statut: c.statut || 'en_cours', avancement: Number(c.avancement ?? 0), regle_pointage: c.regle_pointage || 'journee', periodicite_paie: c.periodicite_paie || 'quinzaine',
  retenue_garantie_pct: Number(c.retenue_garantie_pct ?? 7), projet_id: c.projet_id || props.projetId || '' });
const projets = ref([]);
const utilisateurs = ref([]), erreur = ref(''), envoi = ref(false);
// Création : budget saisi poste par poste (postes par défaut réglés en Paramètres)
const postes = ref([]);
const totalPostes = computed(() => postes.value.reduce((t, p) => t + (Number(p.montant_ht) || 0), 0));
watch(totalPostes, (t) => { if (!c.id && t > 0) f.budget_ht = t; });
onMounted(async () => {
  utilisateurs.value = await api.get('/utilisateurs/options').catch(() => []); projets.value = await api.get('/projets').catch(() => []);
  if (!c.id && can('budget', 'montants')) postes.value = (await api.get('/postes-modele').catch(() => [])).map((p) => ({ code: p.code, libelle: p.libelle, montant_ht: '' }));
});

async function enregistrer() {
  erreur.value = ''; envoi.value = true;
  const corps = { ...f };
  if (!can('budget', 'montants')) { delete corps.montant_marche_ht; delete corps.budget_ht; }
  else if (!c.id) corps.postes = postes.value.filter((p) => Number(p.montant_ht) > 0 || (!p.code && p.libelle)).map((p) => ({ code: p.code, libelle: p.libelle, montant_ht: Number(p.montant_ht) || 0 }));
  try {
    if (c.id) { await api.put(`/chantiers/${c.id}`, corps); emit('ok', c.id); }
    else { const r = await api.post('/chantiers', corps); emit('ok', r.id); }
    toast('Chantier enregistré');
  } catch (e) { erreur.value = e.message; } finally { envoi.value = false; }
}
async function supprimer() {
  if (!(await confirmDialog(`Supprimer le chantier « ${c.nom} » ?`, 'Supprimer'))) return;
  try { await api.del(`/chantiers/${c.id}`); state.me = await api.get('/auth/me'); emit('fermer'); router.push('/'); }
  catch (e) { erreur.value = e.message; }
}
</script>
<style scoped>
.postes-creation { display: flex; flex-direction: column; gap: 6px; }
.saisie { height: 38px; border: 1px solid var(--trait-fort); border-radius: 8px; padding: 0 10px; }
</style>
