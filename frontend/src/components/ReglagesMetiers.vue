<template>
  <section class="carte" style="max-width: 860px; display: flex; flex-direction: column; gap: 14px" aria-label="Rôles des ouvriers">
    <div><h2>Rôles des ouvriers</h2>
      <div class="discret petit">La liste proposée dans la fiche de chaque ouvrier. Renommer un rôle met à jour les ouvriers qui l'ont ; un rôle retiré n'est plus proposé.</div></div>
    <table class="tableau">
      <thead><tr><th>Rôle</th><th class="d">Ouvriers</th><th></th></tr></thead>
      <tbody>
        <tr v-for="m in metiers" :key="m.id" :style="{ opacity: m.actif ? 1 : 0.55 }">
          <td><input v-if="edition === m.id" v-model="libelle" maxlength="60" class="saisie" @keydown.enter.prevent="renommer(m)"><b v-else>{{ m.libelle }}</b>
            <span v-if="!m.actif" class="pastille">retiré</span></td>
          <td class="d nb">{{ m.nb_ouvriers }}</td>
          <td class="d" style="white-space: nowrap"><template v-if="peut">
            <template v-if="edition === m.id"><button class="btn petit" @click="edition = null">Annuler</button> <button class="btn petit noir" @click="renommer(m)">OK</button></template>
            <template v-else><button class="btn lien petit" @click="edition = m.id; libelle = m.libelle">Renommer</button>
              <button class="btn lien petit" @click="basculer(m)">{{ m.actif ? 'Retirer' : 'Rétablir' }}</button></template></template></td>
        </tr>
      </tbody>
    </table>
    <form v-if="can('pointage', 'ajouter')" class="ligne" style="gap: 8px; align-items: flex-end" @submit.prevent="ajouter">
      <label class="champ" style="flex: 1">Nouveau rôle<input v-model="nouveau" maxlength="60" placeholder="Ex. Étancheur, Aide-maçon, Topographe…" required></label>
      <button class="btn noir">Ajouter</button>
    </form>
    <div v-if="erreur" class="alerte">{{ erreur }}</div>
  </section>
</template>
<script setup>
import { ref, computed, onMounted } from 'vue';
import { api } from '../api.js';
import { can, toast } from '../store.js';
const metiers = ref([]), edition = ref(null), libelle = ref(''), nouveau = ref(''), erreur = ref('');
const peut = computed(() => can('parametres', 'modifier'));
async function charger() { try { metiers.value = await api.get('/metiers?tous=1'); } catch (e) { erreur.value = e.message; } }
async function renommer(m) { erreur.value = ''; try { await api.put(`/metiers/${m.id}`, { libelle: libelle.value }); edition.value = null; toast('Rôle renommé'); await charger(); } catch (e) { erreur.value = e.message; } }
async function basculer(m) { erreur.value = ''; try { await api.put(`/metiers/${m.id}`, { actif: !m.actif }); await charger(); } catch (e) { erreur.value = e.message; } }
async function ajouter() { erreur.value = ''; try { await api.post('/metiers', { libelle: nouveau.value }); nouveau.value = ''; toast('Rôle ajouté'); await charger(); } catch (e) { erreur.value = e.message; } }
onMounted(charger);
</script>
<style scoped>.saisie { height: 36px; border: 1px solid var(--trait-fort); border-radius: 8px; padding: 0 8px; }</style>
