<template>
  <div class="page">
    <div class="titre-page">
      <div>
        <div class="surtitre">{{ dateLongue() }}</div>
        <h1 style="margin-top: 6px; text-transform: uppercase">Chantiers</h1>
      </div>
      <div class="bascules" role="tablist">
        <button v-for="f in filtres" :key="f.code" type="button" role="tab" :aria-selected="filtre === f.code" class="bascule" :class="{ actif: filtre === f.code }" @click="filtre = f.code">{{ f.libelle }} · {{ f.n }}</button>
        <button v-if="can('chantiers', 'ajouter')" class="btn noir" @click="edition = {}"><Icone nom="plus" />Nouveau chantier</button>
      </div>
    </div>

    <div class="grille g4" style="margin-bottom: 22px">
      <div v-if="voitMontants" class="carte"><div class="discret petit">Marchés en cours (HT)</div><div class="chiffre">{{ millions(totalMarches) }}</div><div class="discret petit">{{ actifs.length }} chantier(s)</div></div>
      <div v-if="voitMontants" class="carte"><div class="discret petit">Dépenses enregistrées (HT)</div><div class="chiffre">{{ millions(totalDepenses) }}</div><div class="discret petit">tous chantiers en cours</div></div>
      <div class="carte"><div class="discret petit">Pointés aujourd'hui</div><div class="chiffre">{{ pointes ?? '—' }}<small v-if="pointes != null"> ouvriers</small></div><div class="discret petit">{{ chantiersPointes }} chantier(s) sur {{ actifs.length }} pointé(s)</div></div>
      <div class="carte noire"><div class="discret petit">Nouveaux messages</div><div class="chiffre" style="color: var(--or-2)">{{ totalNonLus }}</div><div class="discret petit">depuis votre dernière visite</div></div>
    </div>

    <div v-if="erreur" class="alerte">{{ erreur }}</div>
    <div v-else-if="charge && !visibles.length" class="vide">
      <p>{{ chantiers.length ? 'Aucun chantier dans ce filtre.' : 'Aucun chantier ne vous est ouvert pour le moment.' }}</p>
      <p v-if="!chantiers.length && !can('chantiers', 'tous')" class="petit">La direction peut vous ouvrir un chantier depuis l'écran Équipe.</p>
    </div>
    <div class="mur">
      <RouterLink v-for="c in visibles" :key="c.id" :to="`/chantiers/${c.id}`" class="tuile">
        <div class="bandeau">
          <div class="entre"><span class="surtitre">{{ c.code }} · marché {{ c.type_marche === 'public' ? 'public' : 'privé' }}</span>
            <span class="statut" :class="{ rouge: aSurveiller(c) }">{{ aSurveiller(c) ? 'À surveiller' : STATUTS[c.statut] }}</span></div>
          <div class="nom">{{ c.nom }}</div>
        </div>
        <div class="corps">
          <div class="discret petit">{{ [c.client_nom ? c.client_nom + (c.projet_nom && c.projet_nom !== c.nom ? ' — ' + c.projet_nom : '') : c.maitre_ouvrage, c.ville].filter(Boolean).join(' · ') || '—' }}</div>
          <div class="grille g2" style="gap: 16px">
            <div><div class="entre petit"><span>Avancement</span><b>{{ pct(c.avancement) }}</b></div><div class="jauge"><div :style="{ width: c.avancement + '%' }"></div></div></div>
            <div v-if="c.budget_consomme != null"><div class="entre petit"><span>Budget consommé</span><b :style="{ color: aSurveiller(c) ? 'var(--rouge)' : '' }">{{ pct(c.budget_consomme) }}</b></div>
              <div class="jauge" :class="aSurveiller(c) ? 'rouge' : 'noire'"><div :style="{ width: Math.min(100, c.budget_consomme) + '%' }"></div></div></div>
          </div>
          <div class="ligne" style="flex-wrap: wrap; gap: 6px">
            <span v-if="c.pointe_aujourdhui != null" class="pastille vert">Pointage ✓ <b>{{ c.pointe_aujourdhui }}</b></span>
            <span v-else-if="can('pointage', 'voir') && c.statut === 'en_cours'" class="pastille rouge">Pointage <b>non fait</b></span>
            <span v-for="s in salonsAvecNonLus(c)" :key="s.code" class="pastille or">{{ s.libelle }} <b>{{ c.non_lus[s.code] }}</b></span>
          </div>
          <div v-if="c.equipes?.length > 1" class="ligne" style="flex-wrap: wrap; gap: 6px">
            <span v-for="e in c.equipes" :key="e.id" class="pastille-equipe" style="padding: 2px 8px"><span class="point-equipe" :style="{ background: e.couleur, margin: 0 }"></span>{{ e.nom }}
              <b v-if="c.non_lus['equipe:' + e.id]" style="color: var(--or-texte)">{{ c.non_lus['equipe:' + e.id] }}</b></span>
          </div>
          <div class="pied">
            <span>Chef de chantier : <b style="color: var(--encre)">{{ c.chef_nom || '—' }}</b></span>
            <span v-if="c.dernier">{{ c.dernier.auteur }} · {{ depuis(c.dernier.quand) }}</span>
          </div>
        </div>
      </RouterLink>
    </div>
    <ChantierForm v-if="edition" :chantier="edition" @fermer="edition = null" @ok="ouvrir" />
  </div>
</template>

<script setup>
import { ref, computed, onMounted, watch } from 'vue';
import { useRouter } from 'vue-router';
import { api } from '../api.js';
import { state, can } from '../store.js';
import { millions, depuis, dateLongue, STATUTS } from '../utils.js';
import Icone from '../components/Icone.vue';
import ChantierForm from '../components/ChantierForm.vue';

const router = useRouter();
const chantiers = ref([]), charge = ref(false), erreur = ref(''), filtre = ref('en_cours'), edition = ref(null);
const voitMontants = computed(() => can('budget', 'montants'));
const pct = (v) => (v == null ? '—' : Math.round(v) + ' %');
const aSurveiller = (c) => c.statut === 'en_cours' && c.budget_consomme != null && c.budget_consomme > Number(c.avancement) + 5;
const actifs = computed(() => chantiers.value.filter((c) => c.statut === 'en_cours'));
const filtres = computed(() => [
  { code: 'en_cours', libelle: 'En cours', n: actifs.value.length },
  { code: 'surveiller', libelle: 'À surveiller', n: chantiers.value.filter(aSurveiller).length },
  { code: 'autres', libelle: 'Autres', n: chantiers.value.filter((c) => c.statut !== 'en_cours').length },
  { code: 'tous', libelle: 'Tous', n: chantiers.value.length },
]);
const visibles = computed(() => chantiers.value.filter((c) => filtre.value === 'tous' || (filtre.value === 'en_cours' && c.statut === 'en_cours')
  || (filtre.value === 'surveiller' && aSurveiller(c)) || (filtre.value === 'autres' && c.statut !== 'en_cours')));
const totalMarches = computed(() => actifs.value.reduce((s, c) => s + (c.montant_marche_ht || 0), 0));
const totalDepenses = computed(() => actifs.value.reduce((s, c) => s + (c.depenses_ht || 0), 0));
const pointes = computed(() => { const p = actifs.value.filter((c) => c.pointe_aujourdhui != null); return p.length ? p.reduce((s, c) => s + c.pointe_aujourdhui, 0) : null; });
const chantiersPointes = computed(() => actifs.value.filter((c) => c.pointe_aujourdhui != null).length);
const totalNonLus = computed(() => chantiers.value.reduce((s, c) => s + Object.values(c.non_lus).reduce((a, b) => a + b, 0), 0));
const salonsAvecNonLus = (c) => state.me.salons.filter((s) => c.non_lus[s.code]);

async function charger() {
  try { chantiers.value = await api.get('/chantiers'); erreur.value = ''; if (!actifs.value.length && chantiers.value.length) filtre.value = 'tous'; }
  catch (e) { erreur.value = e.message; } finally { charge.value = true; }
}
async function ouvrir(id) { edition.value = null; state.me = await api.get('/auth/me'); router.push(`/chantiers/${id}`); }
onMounted(charger);
watch(() => state.version, charger);
</script>
