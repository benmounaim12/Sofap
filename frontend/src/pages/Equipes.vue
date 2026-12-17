<template>
  <div class="page">
    <div class="titre-page">
      <div><div class="surtitre">SOFAP et prestataires</div><h1 style="margin-top: 6px">Équipes</h1>
        <div class="discret petit" style="margin-top: 4px">Chaque équipe a son salon et son suivi sur les chantiers où elle travaille. Les prestataires sont payés sur leurs situations et factures.</div></div>
      <button v-if="can('equipes', 'ajouter')" class="btn noir" @click="edition = { couleur: '#2563EB' }"><Icone nom="plus" />Nouvelle équipe</button>
    </div>
    <div v-if="erreur" class="alerte">{{ erreur }}</div>
    <div class="mur-equipes">
      <RouterLink v-for="e in equipes" :key="e.id" :to="`/equipes/${e.id}`" class="tuile" :style="{ opacity: e.actif ? 1 : 0.55 }">
        <div style="height: 8px" :style="{ background: e.couleur }"></div>
        <div class="corps">
          <div class="entre" style="align-items: flex-start; gap: 10px">
            <div><h2 style="font-size: 20px">{{ e.nom }}</h2>
              <div class="discret petit"><TagEquipe :interne="e.interne" /><template v-if="e.responsable"> · {{ e.responsable }}</template><template v-if="e.telephone"> · {{ e.telephone }}</template></div></div>
            <span v-if="!e.actif" class="pastille rouge">Inactive</span>
            <span v-else-if="e.taches_retard" class="pastille rouge">{{ e.taches_retard }} en retard</span>
          </div>
          <div class="grille g4" style="gap: 8px">
            <div class="mini"><b>{{ e.nb_chantiers }}</b><span>chantier(s)</span></div>
            <div class="mini"><b>{{ e.nb_ouvriers }}</b><span>ouvrier(s)</span></div>
            <div class="mini"><b>{{ e.taches_ouvertes }}</b><span>tâche(s)</span></div>
            <div class="mini"><b>{{ e.nb_comptes }}</b><span>compte(s)</span></div>
          </div>
        </div>
      </RouterLink>
    </div>
    <EquipeForm v-if="edition" :equipe="edition" @fermer="edition = null" @ok="(id) => { edition = null; $router.push('/equipes/' + id); }" />
  </div>
</template>
<script setup>
import { ref, onMounted } from 'vue';
import { api } from '../api.js';
import { can } from '../store.js';
import Icone from '../components/Icone.vue';
import EquipeForm from '../components/EquipeForm.vue';
import TagEquipe from '../components/TagEquipe.vue';
const equipes = ref([]), erreur = ref(''), edition = ref(null);
onMounted(async () => { try { equipes.value = await api.get('/equipes'); } catch (e) { erreur.value = e.message; } });
</script>
<style scoped>
.mur-equipes { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 16px; }
.mini { display: flex; flex-direction: column; padding: 8px 10px; border-radius: 12px; background: var(--fond); }
.mini b { font-family: var(--titre); font-size: 20px; }
.mini span { font-size: 11.5px; color: var(--texte-2); }
</style>
