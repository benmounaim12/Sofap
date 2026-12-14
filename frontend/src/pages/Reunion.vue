<template>
  <div class="page" style="max-width: 1100px">
    <RouterLink v-if="r" :to="`/chantiers/${r.chantier_id}/pv`" class="petit discret" style="display: inline-flex; gap: 6px; align-items: center; margin-bottom: 10px"><Icone nom="retour" :taille="16" />{{ r.chantier.nom }} · PV de réunion</RouterLink>
    <div v-if="erreur && !r" class="alerte">{{ erreur }}</div>
    <div v-if="!r && !erreur" class="vide">Chargement…</div>
    <template v-if="r">
      <div class="titre-page">
        <div>
          <div class="surtitre">{{ r.chantier.code }} · {{ r.chantier.nom }}</div>
          <h1>PV de réunion n° {{ r.numero }}</h1>
          <div class="discret petit" style="margin-top: 4px">
            <span class="pastille" :class="r.statut === 'diffuse' ? 'vert' : 'or'">{{ r.statut === 'diffuse' ? `Diffusé le ${jj(String(r.diffuse_le).slice(0, 10))}` : 'En rédaction' }}</span>
            <template v-if="r.auteur_nom"> · rédigé par {{ r.auteur_nom }}</template></div>
        </div>
        <div class="ligne" style="gap: 8px; flex-wrap: wrap">
          <a :href="`/api/reunions/${id}/pdf`" target="_blank" rel="noopener" class="btn"><Icone nom="telecharger" />PDF à signer</a>
          <button v-if="r.peut_rediger" class="btn" :disabled="envoi" @click="enregistrer()">Enregistrer</button>
          <button v-if="r.peut_diffuser" class="btn or" :disabled="envoi" @click="diffuser">Diffuser le PV</button>
        </div>
      </div>
      <div v-if="erreur" class="alerte" style="margin-bottom: 12px">{{ erreur }}</div>
      <div v-if="r.statut === 'brouillon'" class="info" style="margin-bottom: 14px">Tant que le PV n'est pas diffusé, les équipes ne le voient pas et ne peuvent pas suivre ses tâches. La diffusion publie le PV dans le salon et fige l'état des tâches reprises.</div>

      <section class="carte" style="margin-bottom: 16px">
        <div class="formulaire">
          <label class="champ">Date<input v-model="f.date_reunion" type="date" :disabled="!r.peut_rediger" required></label>
          <label class="champ">Heure<input v-model="f.heure" :disabled="!r.peut_rediger" maxlength="10" placeholder="10h00"></label>
          <label class="champ">Lieu<input v-model="f.lieu" :disabled="!r.peut_rediger" maxlength="200"></label>
          <label class="champ">Objet<input v-model="f.objet" :disabled="!r.peut_rediger" maxlength="200"></label>
          <label class="champ large">Ordre du jour<textarea v-model="f.ordre_du_jour" rows="3" :disabled="!r.peut_rediger" maxlength="4000" placeholder="1. Avancement des travaux&#10;2. Planning&#10;3. Sécurité"></textarea></label>
        </div>
      </section>

      <section class="carte" style="margin-bottom: 16px">
        <div class="entre" style="margin-bottom: 10px"><h2>Participants</h2><span class="discret petit">{{ f.participants.filter((p) => p.present).length }} présent(s) sur {{ f.participants.length }}</span></div>
        <div class="defile" style="border-radius: 12px"><table class="tableau table-edit" style="min-width: 640px">
          <thead><tr><th>Nom</th><th>Qualité / organisme</th><th>Équipe</th><th class="c">Présent</th><th></th></tr></thead>
          <tbody>
            <tr v-for="(p, k) in f.participants" :key="k">
              <td><input v-model="p.nom" :disabled="!r.peut_rediger" maxlength="120" aria-label="Nom"></td>
              <td><input v-model="p.qualite" :disabled="!r.peut_rediger" maxlength="120" aria-label="Qualité" placeholder="Maître d'ouvrage, BET, architecte…"></td>
              <td><select v-model="p.equipe_id" :disabled="!r.peut_rediger" aria-label="Équipe"><option :value="null">—</option><option v-for="e in equipes" :key="e.id" :value="e.id">{{ e.nom }}</option></select></td>
              <td class="c"><input v-model="p.present" type="checkbox" :disabled="!r.peut_rediger" style="width: 20px; height: 20px" :aria-label="`${p.nom} présent`"></td>
              <td class="d"><button v-if="r.peut_rediger" type="button" class="btn lien" :aria-label="`Retirer ${p.nom}`" @click="f.participants.splice(k, 1)"><Icone nom="corbeille" :taille="16" /></button></td>
            </tr>
          </tbody>
        </table></div>
        <button v-if="r.peut_rediger" type="button" class="btn petit" style="margin-top: 10px" @click="f.participants.push({ nom: '', qualite: '', equipe_id: null, present: true })"><Icone nom="plus" :taille="16" />Ajouter un participant</button>
      </section>

      <section class="carte" style="margin-bottom: 16px">
        <h2>1. Suivi des tâches en cours</h2>
        <div class="discret petit" style="margin: 4px 0 10px">Les tâches encore ouvertes sont reprises automatiquement{{ r.statut === 'diffuse' ? ' ; leur état est celui du jour de la diffusion.' : '.' }}</div>
        <div v-if="!r.reprises.length" class="discret petit">Aucune tâche à reprendre.</div>
        <div v-else class="defile" style="border-radius: 12px"><table class="tableau" style="min-width: 640px">
          <thead><tr><th>N°</th><th>Tâche</th><th>Équipe</th><th>Échéance</th><th class="d">Avancement</th><th></th></tr></thead>
          <tbody><tr v-for="t in r.reprises" :key="t.id">
            <td><b>T{{ t.numero }}</b></td>
            <td><button type="button" class="btn lien" style="color: inherit; font-weight: 600; text-align: left" @click="tache = t.id">{{ t.titre }}</button>
              <div v-if="t.dernier_commentaire" class="discret petit">{{ t.dernier_commentaire }}</div></td>
            <td><span v-if="t.equipe_nom" class="pastille-equipe" style="padding: 2px 8px"><span class="point-equipe" :style="{ background: t.equipe_couleur, margin: 0 }"></span>{{ t.equipe_nom }}</span></td>
            <td :class="{ 'retard-txt': t.en_retard }">{{ t.echeance ? jj(t.echeance) : '—' }}</td>
            <td class="d" style="min-width: 140px"><div class="ligne" style="gap: 8px"><div class="barre-avancement" :class="{ fini: t.statut === 'terminee' }" style="flex: 1"><div :style="{ width: t.avancement + '%' }"></div></div><b class="nb">{{ Math.round(t.avancement) }} %</b></div></td>
            <td class="d"><button v-if="r.peut_rediger && r.statut === 'brouillon'" type="button" class="btn lien petit" title="Ne pas reprendre dans ce PV" @click="retirerReprise(t)">Retirer</button></td>
          </tr></tbody>
        </table></div>
      </section>

      <section class="carte" style="margin-bottom: 16px">
        <h2>2. Décisions et nouvelles tâches</h2>
        <div v-if="!r.taches.length" class="discret petit" style="margin-top: 6px">Aucune nouvelle tâche.</div>
        <div v-else class="defile" style="border-radius: 12px; margin-top: 10px"><table class="tableau" style="min-width: 640px">
          <thead><tr><th>N°</th><th>Tâche</th><th>Équipe chargée</th><th>Échéance</th><th class="d">Avancement</th></tr></thead>
          <tbody><tr v-for="t in r.taches" :key="t.id">
            <td><b>T{{ t.numero }}</b></td>
            <td><button type="button" class="btn lien" style="color: inherit; font-weight: 600; text-align: left" @click="tache = t.id">{{ t.titre }}</button>
              <div v-if="t.description" class="discret petit" style="white-space: pre-line">{{ t.description }}</div></td>
            <td><span v-if="t.equipe_nom" class="pastille-equipe" style="padding: 2px 8px"><span class="point-equipe" :style="{ background: t.equipe_couleur, margin: 0 }"></span>{{ t.equipe_nom }}</span><span v-else class="discret">—</span></td>
            <td :class="{ 'retard-txt': t.en_retard }">{{ t.echeance ? jj(t.echeance) : '—' }}</td>
            <td class="d nb">{{ Math.round(t.avancement) }} %</td>
          </tr></tbody>
        </table></div>
        <form v-if="r.peut_rediger" class="formulaire" style="margin-top: 14px; padding: 14px; border-radius: 14px; background: var(--fond)" @submit.prevent="ajouterTache">
          <label class="champ large">Nouvelle tâche<input v-model="nt.titre" required maxlength="200" placeholder="ex. Reprendre le coffrage des voiles du bloc C"></label>
          <label class="champ large">Détail (facultatif)<textarea v-model="nt.description" rows="2" maxlength="2000"></textarea></label>
          <label class="champ">Équipe chargée<select v-model="nt.equipe_id"><option value="">—</option><option v-for="e in equipes" :key="e.id" :value="e.id">{{ e.nom }}</option></select></label>
          <label class="champ">Échéance<input v-model="nt.echeance" type="date"></label>
          <div class="large pied-fenetre"><button class="btn noir"><Icone nom="plus" />Ajouter la tâche</button></div>
        </form>
      </section>

      <section class="carte" style="margin-bottom: 16px">
        <div class="formulaire">
          <label class="champ large">3. Observations<textarea v-model="f.observations" rows="4" :disabled="!r.peut_rediger" maxlength="6000" placeholder="Remarques du maître d'ouvrage, points de sécurité, réserves…"></textarea></label>
          <label class="champ">Prochaine réunion<input v-model="f.prochaine_reunion" type="date" :disabled="!r.peut_rediger"></label>
        </div>
      </section>

      <div class="pied-fenetre">
        <button v-if="r.peut_supprimer" class="btn danger" style="margin-right: auto" @click="supprimer">Supprimer le brouillon</button>
        <button v-if="r.peut_rediger" class="btn" :disabled="envoi" @click="enregistrer()">Enregistrer</button>
        <button v-if="r.peut_diffuser" class="btn or" :disabled="envoi" @click="diffuser">Diffuser le PV</button>
      </div>
    </template>
    <TacheFenetre v-if="tache" :id="tache" :equipes="equipes" @fermer="tache = null" @change="charger" />
  </div>
</template>
<script setup>
import { ref, reactive, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { api } from '../api.js';
import { toast, confirmDialog } from '../store.js';
import { jj } from '../utils.js';
import Icone from '../components/Icone.vue';
import TacheFenetre from '../components/TacheFenetre.vue';

const props = defineProps({ id: String });
const router = useRouter();
const r = ref(null), erreur = ref(''), envoi = ref(false), equipes = ref([]), tache = ref(null);
const f = reactive({ date_reunion: '', heure: '', lieu: '', objet: '', ordre_du_jour: '', observations: '', prochaine_reunion: '', participants: [] });
const nt = reactive({ titre: '', description: '', equipe_id: '', echeance: '' });
const d10 = (x) => (x ? String(x).slice(0, 10) : '');

async function charger() {
  try {
    r.value = await api.get(`/reunions/${props.id}`);
    Object.assign(f, { date_reunion: d10(r.value.date_reunion), heure: r.value.heure || '', lieu: r.value.lieu || '', objet: r.value.objet || '', ordre_du_jour: r.value.ordre_du_jour || '',
      observations: r.value.observations || '', prochaine_reunion: d10(r.value.prochaine_reunion),
      participants: r.value.participants.map((p) => ({ nom: p.nom, qualite: p.qualite || '', equipe_id: p.equipe_id, present: p.present })) });
    if (!equipes.value.length) equipes.value = (await api.get(`/chantiers/${r.value.chantier_id}`)).equipes || [];
    erreur.value = '';
  } catch (e) { erreur.value = e.message; }
}
async function enregistrer(silencieux = false) {
  envoi.value = true; erreur.value = '';
  try {
    await api.put(`/reunions/${props.id}`, { ...f, participants: f.participants.filter((p) => p.nom.trim()) });
    if (!silencieux) toast('PV enregistré');
    await charger(); return true;
  } catch (e) { erreur.value = e.message; return false; } finally { envoi.value = false; }
}
async function ajouterTache() {
  if (!(await enregistrer(true))) return;
  try { await api.post(`/reunions/${props.id}/taches`, { ...nt }); Object.assign(nt, { titre: '', description: '', equipe_id: nt.equipe_id, echeance: '' }); toast('Tâche ajoutée'); await charger(); }
  catch (e) { erreur.value = e.message; }
}
async function retirerReprise(t) {
  try { await api.del(`/reunions/${props.id}/reprises/${t.id}`); await charger(); } catch (e) { toast(e.message); }
}
async function diffuser() {
  if (!(await enregistrer(true))) return;
  if (!(await confirmDialog(`Diffuser le PV n° ${r.value.numero} ?\nIl sera publié dans le salon PV, visible par les équipes, et l'état des tâches reprises sera figé.`, 'Diffuser'))) return;
  try { await api.post(`/reunions/${props.id}/diffuser`); toast('PV diffusé'); await charger(); } catch (e) { erreur.value = e.message; }
}
async function supprimer() {
  if (!(await confirmDialog(`Supprimer le brouillon du PV n° ${r.value.numero} et ses nouvelles tâches ?`, 'Supprimer'))) return;
  try { await api.del(`/reunions/${props.id}`); router.push(`/chantiers/${r.value.chantier_id}/pv`); } catch (e) { erreur.value = e.message; }
}
onMounted(charger);
</script>
