<template>
  <div class="voile" @click.self="$emit('fermer')">
    <div class="fenetre" role="dialog" aria-modal="true" :aria-label="t ? `Tâche T${t.numero}` : 'Tâche'" style="max-width: 720px; max-height: 92vh; overflow-y: auto; display: flex; flex-direction: column; gap: 16px">
      <div class="entre" style="align-items: flex-start; gap: 10px">
        <div v-if="t">
          <div class="surtitre">Tâche T{{ t.numero }}<template v-if="t.pv_numero"> · décidée au PV n° {{ t.pv_numero }}</template></div>
          <h2 style="margin-top: 4px">{{ t.titre }}</h2>
        </div>
        <h2 v-else>Tâche</h2>
        <button type="button" class="btn rond" aria-label="Fermer" @click="$emit('fermer')"><Icone nom="fermer" /></button>
      </div>
      <div v-if="!t" class="discret">{{ erreur || 'Chargement…' }}</div>
      <template v-else>
        <div v-if="t.description" style="white-space: pre-line">{{ t.description }}</div>
        <div class="ligne" style="flex-wrap: wrap; gap: 8px">
          <span v-if="t.equipe_nom" class="pastille-equipe"><span class="point-equipe" :style="{ background: t.equipe_couleur, margin: 0 }"></span>{{ t.equipe_nom }}</span>
          <span class="pastille" :class="{ vert: t.statut === 'terminee', rouge: t.statut === 'annulee', or: t.statut === 'en_cours' }">{{ STATUTS_TACHE[t.statut] }}</span>
          <span v-if="t.echeance" class="pastille" :class="{ rouge: enRetard }">Échéance {{ jj(t.echeance) }}{{ enRetard ? ' · en retard' : '' }}</span>
          <span v-if="t.terminee_le" class="pastille vert">Terminée le {{ jj(t.terminee_le) }}</span>
        </div>
        <div class="ligne" style="gap: 12px"><div class="barre-avancement" :class="{ fini: t.statut === 'terminee' }" style="flex: 1; height: 12px; border-radius: 6px"><div :style="{ width: t.avancement + '%' }"></div></div>
          <b class="nb" style="font-size: 20px">{{ Math.round(t.avancement) }} %</b></div>

        <form v-if="t.peut_suivre" class="carte" style="background: var(--fond); border: 0; display: flex; flex-direction: column; gap: 12px" @submit.prevent="envoyerSuivi">
          <div class="etiquette">Nouveau point d'avancement</div>
          <div class="ligne" style="gap: 12px">
            <input v-model.number="s.avancement" type="range" min="0" max="100" step="5" style="flex: 1; accent-color: var(--or-1)" aria-label="Avancement en pourcentage">
            <label class="champ" style="width: 96px"><span class="sr">Avancement</span><input v-model.number="s.avancement" type="number" min="0" max="100" step="1" aria-label="Avancement (%)"></label><b>%</b>
          </div>
          <label class="champ">Commentaire<textarea v-model="s.commentaire" rows="2" maxlength="2000" placeholder="Ce qui a été fait, ce qui bloque…"></textarea></label>
          <div v-if="pieces.length" class="vignettes"><div v-for="(p, i) in pieces" :key="i" style="position: relative">
            <img v-if="p.apercu" :src="p.apercu" alt="" style="width: 92px; height: 92px; object-fit: cover; border-radius: 10px">
            <span v-else class="pastille">{{ p.file.name.slice(0, 16) }}</span>
            <button type="button" class="btn rond petit" style="position: absolute; top: 2px; right: 2px; width: 26px; height: 26px" :aria-label="'Retirer ' + p.file.name" @click="retirer(i)"><Icone nom="fermer" :taille="12" /></button></div></div>
          <div class="ligne" style="flex-wrap: wrap; gap: 8px">
            <label class="btn petit"><Icone nom="photo" :taille="16" />Prendre une photo<input type="file" accept="image/*,video/*" capture="environment" class="sr" @change="ajouter"></label>
            <label class="btn petit"><Icone nom="trombone" :taille="16" />Joindre<input type="file" multiple accept="image/*,video/*,application/pdf" class="sr" @change="ajouter"></label>
            <span style="flex: 1"></span>
            <button v-if="t.statut !== 'terminee'" type="button" class="btn petit" :disabled="envoi" @click="s.avancement = 100">Marquer terminée</button>
            <button class="btn noir" :disabled="envoi || prepa > 0">{{ envoi ? 'Envoi…' : 'Enregistrer le suivi' }}</button>
          </div>
          <div v-if="erreurSuivi" class="alerte" role="alert">{{ erreurSuivi }}</div>
        </form>
        <div v-else-if="t.statut !== 'annulee' && t.pv_statut === 'brouillon'" class="info">Le suivi s'ouvre quand le PV n° {{ t.pv_numero }} est diffusé.</div>

        <div>
          <div class="etiquette" style="margin-bottom: 10px">Suivi ({{ t.suivis.length }})</div>
          <div v-if="!t.suivis.length" class="discret petit">Aucun suivi pour le moment.</div>
          <div v-else class="fil-suivi">
            <div v-for="x in t.suivis" :key="x.id" class="etape">
              <div class="entre petit" style="gap: 8px"><span><b>{{ Math.round(x.avancement) }} %</b> · {{ STATUTS_TACHE[x.statut] }}</span><span class="discret">{{ x.auteur_nom }} · {{ quand(x.cree_le) }}
                <button v-if="peutSupprimerSuivi(x)" type="button" class="btn lien petit" style="margin-left: 6px" @click="supprimerSuivi(x)">Supprimer</button></span></div>
              <div v-if="x.commentaire" style="margin-top: 4px; white-space: pre-line">{{ x.commentaire }}</div>
              <div v-if="x.fichiers.length" class="vignettes">
                <template v-for="f in x.fichiers" :key="f.id">
                  <button v-if="f.type_mime.startsWith('image/')" type="button" :aria-label="'Agrandir ' + f.nom" @click="photo = f"><img :src="`/api/fichiers/${f.id}`" :alt="f.nom" loading="lazy"></button>
                  <a v-else :href="`/api/fichiers/${f.id}`" target="_blank" rel="noopener" class="doc"><Icone nom="fichier" />{{ f.nom }}</a>
                </template>
              </div>
            </div>
          </div>
        </div>

        <details v-if="t.peut_modifier" class="repli" style="border-top: 1px solid var(--trait-2); padding-top: 12px">
          <summary style="cursor: pointer; font-weight: 600">Modifier la tâche</summary>
          <form class="formulaire" style="margin-top: 12px" @submit.prevent="modifier">
            <label class="champ large">Tâche<input v-model="e.titre" required maxlength="200"></label>
            <label class="champ large">Détail<textarea v-model="e.description" rows="2" maxlength="2000"></textarea></label>
            <label class="champ">Équipe<select v-model="e.equipe_id"><option value="">—</option><option v-for="q in equipes" :key="q.id" :value="q.id">{{ q.nom }}</option></select></label>
            <label class="champ">Échéance<input v-model="e.echeance" type="date"></label>
            <label class="champ">Statut<select v-model="e.statut"><option v-for="(l, k) in STATUTS_TACHE" :key="k" :value="k">{{ l }}</option></select></label>
            <div class="large pied-fenetre">
              <button v-if="t.pv_statut === 'brouillon' && !t.suivis.length" type="button" class="btn danger" style="margin-right: auto" @click="supprimer">Supprimer</button>
              <button class="btn noir">Enregistrer</button></div>
          </form>
        </details>
      </template>
    </div>
    <Visionneuse v-if="photo" :src="`/api/fichiers/${photo.id}`" :alt="photo.nom" @fermer="photo = null" />
  </div>
</template>
<script setup>
import { ref, reactive, computed, onMounted } from 'vue';
import { api } from '../api.js';
import { state, can, toast, confirmDialog } from '../store.js';
import { jj, quand, aujourdhui } from '../utils.js';
import { compresser } from '../images.js';
import Icone from './Icone.vue';
import Visionneuse from './Visionneuse.vue';

const STATUTS_TACHE = { a_faire: 'À faire', en_cours: 'En cours', terminee: 'Terminée', annulee: 'Annulée' };
const props = defineProps({ id: String, equipes: { type: Array, default: () => [] } });
const emit = defineEmits(['fermer', 'change']);
const t = ref(null), erreur = ref(''), photo = ref(null), envoi = ref(false), prepa = ref(0), erreurSuivi = ref(''), pieces = ref([]);
const s = reactive({ avancement: 0, commentaire: '' });
const e = reactive({ titre: '', description: '', equipe_id: '', echeance: '', statut: 'a_faire' });
const enRetard = computed(() => t.value && ['a_faire', 'en_cours'].includes(t.value.statut) && t.value.echeance && String(t.value.echeance).slice(0, 10) < aujourdhui());

// Un suivi se supprime par son auteur dans les 24 h, ou par la direction (PV · supprimer)
const peutSupprimerSuivi = (x) => can('pv', 'supprimer') || (x.auteur_id === state.me?.id && Date.now() - new Date(x.cree_le) < 24 * 3600_000);
async function supprimerSuivi(x) {
  if (!(await confirmDialog('Supprimer ce suivi et ses photos ?\nL\'avancement de la tâche revient au suivi précédent.', 'Supprimer'))) return;
  try { await api.del(`/suivis/${x.id}`); toast('Suivi supprimé'); await charger(); emit('change'); } catch (err) { erreur.value = err.message; }
}
async function charger() {
  try {
    t.value = await api.get(`/taches/${props.id}`);
    s.avancement = Math.round(t.value.avancement); s.commentaire = '';
    Object.assign(e, { titre: t.value.titre, description: t.value.description || '', equipe_id: t.value.equipe_id || '', echeance: t.value.echeance ? String(t.value.echeance).slice(0, 10) : '', statut: t.value.statut });
  } catch (x) { erreur.value = x.message; }
}
async function ajouter(ev) {
  const fichiers = [...ev.target.files]; ev.target.value = '';
  prepa.value++;
  try { for (const f of fichiers) { if (pieces.value.length >= 8) break; const file = await compresser(f); pieces.value.push({ file, apercu: /^image\//.test(file.type) ? URL.createObjectURL(file) : null }); } }
  finally { prepa.value--; }
}
function retirer(i) { const p = pieces.value[i]; if (p.apercu) URL.revokeObjectURL(p.apercu); pieces.value.splice(i, 1); }
async function envoyerSuivi() {
  erreurSuivi.value = ''; envoi.value = true;
  const fd = new FormData();
  fd.append('avancement', String(s.avancement)); if (s.commentaire.trim()) fd.append('commentaire', s.commentaire.trim());
  if (s.avancement >= 100) fd.append('statut', 'terminee');
  for (const p of pieces.value) fd.append('fichiers', p.file, p.file.name);
  try {
    await api.envoyer(`/taches/${props.id}/suivis`, fd);
    pieces.value.forEach((p) => p.apercu && URL.revokeObjectURL(p.apercu)); pieces.value = [];
    toast('Suivi enregistré'); await charger(); emit('change');
  } catch (x) { erreurSuivi.value = x.message; } finally { envoi.value = false; }
}
async function modifier() {
  try { await api.put(`/taches/${props.id}`, { ...e }); toast('Tâche modifiée'); await charger(); emit('change'); } catch (x) { toast(x.message); }
}
async function supprimer() {
  if (!(await confirmDialog(`Supprimer la tâche T${t.value.numero} ?`, 'Supprimer'))) return;
  try { await api.del(`/taches/${props.id}`); emit('change'); emit('fermer'); } catch (x) { toast(x.message); }
}
onMounted(charger);
</script>
