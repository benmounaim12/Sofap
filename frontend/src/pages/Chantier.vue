<template>
  <div v-if="erreur && !c" class="page"><div class="alerte">{{ erreur }}</div><p><RouterLink to="/">Retour aux chantiers</RouterLink></p></div>
  <div v-else-if="c" class="fiche">
    <nav class="salons" aria-label="Salons du chantier">
      <RouterLink to="/" class="retour petit discret" style="padding: 4px 6px; margin-bottom: 6px"><Icone nom="retour" :taille="16" />Tous les chantiers</RouterLink>
      <div class="resume">
        <div class="surtitre">{{ c.code }} · marché {{ c.type_marche === 'public' ? 'public' : 'privé' }}</div>
        <div class="nom">{{ c.nom }}</div>
        <div class="jauge" style="background: rgba(255,255,255,.15); margin-top: 12px"><div :style="{ width: c.avancement + '%' }"></div></div>
        <div class="petit" style="color: #CFC8BA; margin-top: 6px">{{ Math.round(c.avancement) }} % réalisé<template v-if="c.budget_consomme != null"> · {{ Math.round(c.budget_consomme) }} % du budget</template></div>
      </div>
      <div class="etiquette" style="padding: 6px 10px">Salons</div>
      <RouterLink :to="`/chantiers/${id}`" :class="{ actif: !salon }"><Icone nom="fil" :taille="18" />Fil du chantier<span v-if="totalNonLus" class="compteur">{{ totalNonLus }}</span></RouterLink>
      <RouterLink v-for="s in salonsFil" :key="s.code" :to="`/chantiers/${id}/${s.code}`" :class="{ actif: salon === s.code }">
        <Icone :nom="s.code" :taille="18" />{{ s.libelle }}<span v-if="c.non_lus[s.code]" class="compteur">{{ c.non_lus[s.code] }}</span>
      </RouterLink>
    </nav>

    <div class="contenu-fiche">
      <div class="barre-fiche">
        <div style="min-width: 0">
          <h1 style="font-size: 26px">{{ salonCourant ? salonCourant.libelle : 'Fil du chantier' }}</h1>
          <div class="discret petit" style="margin-top: 2px">{{ sousTitre }}</div>
        </div>
        <div class="ligne" style="margin-left: auto; flex-wrap: wrap; gap: 8px">
          <button v-if="salon === 'travaux' || !salon" type="button" class="bascule" :class="{ actif: medias }" @click="medias = !medias">Photos et vidéos</button>
          <button v-if="can('chantiers', 'modifier')" type="button" class="btn petit" @click="edition = true"><Icone nom="crayon" :taille="16" />Modifier</button>
        </div>
      </div>

      <div class="zone-fil">
        <section class="colonne-fil" aria-label="Messages">
          <PanneauPointage v-if="salon === 'pointage'" :chantier-id="id" @change="actualiser" />
          <PanneauGasoil v-if="salon === 'gasoil'" :chantier-id="id" :ouvrir="$route.query.nouveau === '1'" @change="actualiser" />
          <ListeEcheances v-if="salon === 'echeances'" :chantier-id="id" @change="actualiser" />
          <PanneauBudget v-if="salon === 'budget'" :chantier-id="id" @change="actualiser" />
          <PanneauDecomptes v-if="salon === 'decomptes' && can('decomptes', 'montants')" :chantier-id="id" />
          <div v-if="salon === 'factures'" class="carte entre" style="flex-wrap: wrap"><span>Les factures envoyées ici sont lues automatiquement puis vérifiées par la direction.</span>
            <RouterLink v-if="can('factures', 'ajouter')" :to="`/factures/nouvelle?chantier=${id}`" class="btn or"><Icone nom="photo" />Photo d'une facture</RouterLink></div>
          <div v-if="['pointage', 'gasoil', 'echeances', 'budget', 'decomptes'].includes(salon)" class="etiquette" style="margin-top: 6px">Dans le salon</div>
          <Composeur v-if="salonsEcriture.length && (!salon || salonCourant?.ajouter)" :chantier-id="id" :salons="salonsEcriture" :salon-fixe="salon" @envoye="nouveau" />
          <div v-if="!messages.length && charge" class="vide carte">Aucun message{{ salonCourant ? ' dans ce salon' : '' }} pour le moment.</div>
          <Message v-for="m in messages" :key="m.id" :m="m" :avec-salon="!salon" @supprimer="supprimer" @photo="(f) => (photo = f)" />
          <button v-if="encore" class="btn" :disabled="chargement" @click="charger(true)">{{ chargement ? 'Chargement…' : 'Messages plus anciens' }}</button>
        </section>

        <aside class="cote" aria-label="Résumé du chantier">
          <div v-if="c.budget_ht != null" class="carte noire">
            <div class="etiquette" style="color: var(--or-2)">Budget</div>
            <div class="chiffre">{{ dhs(c.depenses_ht) }}</div>
            <div class="discret petit">dépensés sur {{ dhs(c.budget_ht) }} HT</div>
            <div class="jauge" style="background: rgba(255,255,255,.15)"><div :style="{ width: Math.min(100, c.budget_consomme || 0) + '%' }"></div></div>
          </div>
          <div class="carte">
            <div class="etiquette">Le chantier</div>
            <div style="display: flex; flex-direction: column; gap: 8px; margin-top: 12px; font-size: 13px">
              <div class="entre"><span class="discret">Client</span><span style="text-align: right"><RouterLink v-if="c.client_id && can('clients', 'voir')" :to="'/clients/' + c.client_id">{{ c.client_nom }}</RouterLink><template v-else>{{ c.client_nom || c.maitre_ouvrage || '—' }}</template></span></div>
              <div v-if="c.projet_nom" class="entre"><span class="discret">Projet</span><span style="text-align: right">{{ c.projet_nom }}</span></div>
              <div class="entre"><span class="discret">Statut</span><span>{{ STATUTS[c.statut] }}</span></div>
              <div v-if="c.date_debut" class="entre"><span class="discret">Début</span><span>{{ jj(c.date_debut) }}</span></div>
              <div v-if="c.date_fin_prevue" class="entre"><span class="discret">Fin prévue</span><span>{{ jj(c.date_fin_prevue) }}</span></div>
              <div class="entre"><span class="discret">Pointage</span><span>{{ REGLES[c.regle_pointage] }}</span></div>
              <div class="entre"><span class="discret">Paie</span><span>{{ PAIES[c.periodicite_paie] }}</span></div>
            </div>
          </div>
          <div class="carte">
            <div class="etiquette">Équipe</div>
            <div style="display: flex; flex-direction: column; gap: 10px; margin-top: 12px; font-size: 13px">
              <div v-for="u in c.equipe" :key="u.id" class="ligne"><span class="avatar p">{{ u.initiales }}</span><span><b>{{ u.nom }}</b><br><span class="discret petit">{{ u.role }}{{ u.id === c.chef_id ? ' · chef de ce chantier' : '' }}</span></span></div>
            </div>
            <RouterLink v-if="can('utilisateurs', 'modifier')" to="/equipe" class="petit" style="display: inline-block; margin-top: 12px; font-weight: 600">Gérer les accès</RouterLink>
          </div>
        </aside>
      </div>
    </div>
    <ChantierForm v-if="edition" :chantier="c" @fermer="edition = false" @ok="apresEdition" />
    <Visionneuse v-if="photo" :src="`/api/fichiers/${photo.id}`" :alt="photo.nom" @fermer="photo = null" />
  </div>
  <div v-else class="vide">Chargement…</div>
</template>

<script setup>
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue';
import { api, qs } from '../api.js';
import { state, can, confirmDialog, toast } from '../store.js';
import { dhs, jj, STATUTS, REGLES, PAIES } from '../utils.js';
import Icone from '../components/Icone.vue';
import Message from '../components/Message.vue';
import Composeur from '../components/Composeur.vue';
import ChantierForm from '../components/ChantierForm.vue';
import Visionneuse from '../components/Visionneuse.vue';
import PanneauPointage from '../components/PanneauPointage.vue';
import PanneauGasoil from '../components/PanneauGasoil.vue';
import ListeEcheances from '../components/ListeEcheances.vue';
import PanneauBudget from '../components/PanneauBudget.vue';
import PanneauDecomptes from '../components/PanneauDecomptes.vue';

const props = defineProps({ id: String, salon: String });
const c = ref(null), erreur = ref(''), messages = ref([]), charge = ref(false), chargement = ref(false), encore = ref(false);
const edition = ref(false), photo = ref(null), medias = ref(false);
const salon = computed(() => props.salon || '');
const salonsFil = computed(() => c.value?.salons || []);
const salonsEcriture = computed(() => salonsFil.value.filter((s) => s.ajouter));
const salonCourant = computed(() => salonsFil.value.find((s) => s.code === salon.value));
const totalNonLus = computed(() => Object.values(c.value?.non_lus || {}).reduce((a, b) => a + b, 0));
const SOUS_TITRES = { pointage: 'Présences du jour et paie des ouvriers.', echeances: 'Paiements à venir : fournisseurs, paie, décomptes.', gasoil: 'Bons de gasoil des engins et véhicules.',
  factures: 'Factures fournisseurs envoyées en photo ou en PDF.', travaux: 'Photos et vidéos de l\'avancement.', plans: 'Plans en vigueur et leurs mises à jour.',
  etudes: 'Études techniques, rapports de laboratoire, notes de calcul.', decomptes: 'Situations de travaux envoyées au maître d\'ouvrage.', budget: 'Dépenses par poste et matériel reçu.' };
const sousTitre = computed(() => (salon.value ? SOUS_TITRES[salon.value] : `Tout ce qui se passe sur ${c.value?.nom}, dans l'ordre. Chaque message est rangé dans son salon.`));

async function chargerChantier() {
  try { c.value = await api.get(`/chantiers/${props.id}`); erreur.value = ''; }
  catch (e) { erreur.value = e.status === 404 ? 'Ce chantier n\'existe pas ou ne vous est pas ouvert.' : e.message; }
}
async function charger(suite = false) {
  if (!c.value) return;
  if (salon.value && !salonCourant.value) { erreur.value = 'Salon introuvable.'; messages.value = []; return; }
  chargement.value = true;
  try {
    const avant = suite && messages.value.length ? messages.value[messages.value.length - 1].cree_le : '';
    const lot = await api.get(`/chantiers/${props.id}/fil` + qs({ salon: salon.value, avant, medias: medias.value ? 1 : '' }));
    messages.value = suite ? [...messages.value, ...lot] : lot;
    encore.value = lot.length === 40;
    marquerLu();
  } catch (e) { toast(e.message); } finally { chargement.value = false; charge.value = true; }
}
let minuteur;
function marquerLu() {
  clearTimeout(minuteur);
  minuteur = setTimeout(async () => {
    await api.post(`/chantiers/${props.id}/lu`, salon.value ? { salon: salon.value } : {}).catch(() => {});
    if (!c.value) return;
    if (salon.value) { const n = { ...c.value.non_lus }; delete n[salon.value]; c.value.non_lus = n; } else c.value.non_lus = {};
  }, 1200);
}
function nouveau(m) { messages.value = [m, ...messages.value]; toast('Message envoyé'); }
async function supprimer(m) {
  if (!(await confirmDialog('Supprimer ce message et ses fichiers ?', 'Supprimer'))) return;
  try { await api.del(`/messages/${m.id}`); messages.value = messages.value.filter((x) => x.id !== m.id); }
  catch (e) { toast(e.message); }
}
async function actualiser() { await charger(); await chargerChantier(); }
async function apresEdition() { edition.value = false; await chargerChantier(); state.me = await api.get('/auth/me'); }

// rafraîchissement discret toutes les 30 s tant que la page est ouverte
let horloge;
async function rafraichir() {
  if (document.hidden || !c.value || chargement.value) return;
  try {
    const lot = await api.get(`/chantiers/${props.id}/fil` + qs({ salon: salon.value, medias: medias.value ? 1 : '', limite: 20 }));
    const connus = new Set(messages.value.map((m) => m.id));
    const neufs = lot.filter((m) => !connus.has(m.id));
    if (neufs.length) { messages.value = [...neufs, ...messages.value]; marquerLu(); }
  } catch { /* hors connexion : on réessaiera */ }
}
onMounted(async () => { await chargerChantier(); await charger(); horloge = setInterval(rafraichir, 30000); });
onBeforeUnmount(() => { clearInterval(horloge); clearTimeout(minuteur); });
watch(() => [props.salon, medias.value], () => { charge.value = false; charger(); });
watch(() => props.salon, () => { if (props.salon !== 'travaux' && props.salon) medias.value = false; });
watch(() => state.version, async () => { await chargerChantier(); await charger(); });
</script>
