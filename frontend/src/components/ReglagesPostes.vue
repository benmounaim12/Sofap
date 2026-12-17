<template>
  <section class="carte" style="max-width: 860px; display: flex; flex-direction: column; gap: 14px" aria-label="Postes de budget">
    <div><h2>Postes de budget par défaut</h2>
      <div class="discret petit">Ces postes sont créés à chaque nouveau chantier ; leurs montants se saisissent dès la création du chantier, puis dans « Budget et stock ».
        Les chantiers existants gardent leurs postes.</div></div>
    <table class="tableau">
      <thead><tr><th>Poste</th><th></th></tr></thead>
      <tbody>
        <tr v-for="p in postes" :key="p.code" :style="{ opacity: p.actif ? 1 : 0.55 }">
          <td><input v-if="edition === p.code" v-model="libelle" maxlength="80" class="saisie"><b v-else>{{ p.libelle }}</b>
            <span v-if="AUTO[p.code]" class="discret petit"> · {{ AUTO[p.code] }}</span> <span v-if="!p.actif" class="pastille">retiré</span></td>
          <td class="d" style="white-space: nowrap"><template v-if="peut">
            <template v-if="edition === p.code"><button class="btn petit" @click="edition = null">Annuler</button> <button class="btn petit noir" @click="renommer(p)">OK</button></template>
            <template v-else><button class="btn lien petit" @click="edition = p.code; libelle = p.libelle">Renommer</button>
              <button v-if="!AUTO[p.code]" class="btn lien petit" @click="basculer(p)">{{ p.actif ? 'Retirer' : 'Rétablir' }}</button></template></template></td>
        </tr>
      </tbody>
    </table>
    <form v-if="peut" class="ligne" style="gap: 8px; align-items: flex-end" @submit.prevent="ajouter">
      <label class="champ" style="flex: 1">Nouveau poste<input v-model="nouveau" maxlength="80" placeholder="Ex. Étanchéité, Menuiserie aluminium…" required></label>
      <button class="btn noir">Ajouter</button>
    </form>
    <div v-if="erreur" class="alerte">{{ erreur }}</div>
  </section>
</template>
<script setup>
import { ref, computed, onMounted } from 'vue';
import { api } from '../api.js';
import { can, toast } from '../store.js';
// Postes alimentés automatiquement (pointage, bons de gasoil, sorties du dépôt) : toujours présents
const AUTO = { main_oeuvre: 'alimenté par le pointage et la paie', gasoil: 'proposé par défaut pour les bons de gasoil', depot: 'proposé par défaut pour les sorties du dépôt' };
const postes = ref([]), edition = ref(null), libelle = ref(''), nouveau = ref(''), erreur = ref('');
const peut = computed(() => can('parametres', 'modifier'));
async function charger() { try { postes.value = await api.get('/postes-modele?tous=1'); } catch (e) { erreur.value = e.message; } }
async function renommer(p) { erreur.value = ''; try { await api.put(`/postes-modele/${p.code}`, { libelle: libelle.value }); edition.value = null; await charger(); } catch (e) { erreur.value = e.message; } }
async function basculer(p) { erreur.value = ''; try { await api.put(`/postes-modele/${p.code}`, { actif: !p.actif }); await charger(); } catch (e) { erreur.value = e.message; } }
async function ajouter() { erreur.value = ''; try { await api.post('/postes-modele', { libelle: nouveau.value }); nouveau.value = ''; toast('Poste ajouté'); await charger(); } catch (e) { erreur.value = e.message; } }
onMounted(charger);
</script>
<style scoped>.saisie { height: 36px; border: 1px solid var(--trait-fort); border-radius: 8px; padding: 0 8px; }</style>
