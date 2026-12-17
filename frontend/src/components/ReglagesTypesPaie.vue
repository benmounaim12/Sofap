<template>
  <section class="carte" style="max-width: 860px; display: flex; flex-direction: column; gap: 14px" aria-label="Types de paie">
    <div><h2>Types de paie des ouvriers</h2>
      <div class="discret petit">Chaque type repose sur une base de calcul. Le type se choisit dans la fiche de chaque ouvrier.</div></div>
    <table class="tableau">
      <thead><tr><th>Type</th><th>Base de calcul</th><th class="d">Ouvriers</th><th></th></tr></thead>
      <tbody>
        <tr v-for="t in types" :key="t.id" :style="{ opacity: t.actif ? 1 : 0.55 }">
          <td><input v-if="edition === t.id" v-model="f.libelle" maxlength="60" class="saisie"><b v-else>{{ t.libelle }}</b> <span v-if="!t.actif" class="pastille">désactivé</span></td>
          <td><select v-if="edition === t.id" v-model="f.base" class="saisie"><option v-for="(l, k) in BASES" :key="k" :value="k">{{ l }}</option></select><span v-else class="petit">{{ BASES[t.base] }}</span></td>
          <td class="d nb">{{ t.nb_ouvriers }}</td>
          <td class="d" style="white-space: nowrap"><template v-if="peut">
            <template v-if="edition === t.id"><button class="btn petit" @click="edition = null">Annuler</button> <button class="btn petit noir" @click="enregistrer(t)">OK</button></template>
            <template v-else><button class="btn lien petit" @click="editer(t)">Modifier</button>
              <button class="btn lien petit" @click="basculer(t)">{{ t.actif ? 'Désactiver' : 'Réactiver' }}</button></template></template></td>
        </tr>
      </tbody>
    </table>
    <form v-if="peut" class="ligne" style="gap: 8px; flex-wrap: wrap; align-items: flex-end" @submit.prevent="ajouter">
      <label class="champ" style="flex: 1; min-width: 200px">Nouveau type<input v-model="n.libelle" maxlength="60" placeholder="Ex. Hebdomadaire, Gardien de nuit…" required></label>
      <label class="champ" style="width: 260px">Base de calcul<select v-model="n.base"><option v-for="(l, k) in BASES" :key="k" :value="k">{{ l }}</option></select></label>
      <button class="btn noir">Ajouter</button>
    </form>
    <div v-if="erreur" class="alerte">{{ erreur }}</div>
  </section>
</template>
<script setup>
import { ref, reactive, computed, onMounted } from 'vue';
import { api } from '../api.js';
import { can, toast } from '../store.js';
const BASES = { jour: 'Par jour (tarif × jours présents)', heure: 'Par heure (tarif × heures)', mois: 'Au mois (salaire ÷ 26 × jours présents)', forfait: 'Forfait (montant saisi à la paie)' };
const types = ref([]), edition = ref(null), erreur = ref('');
const f = reactive({ libelle: '', base: 'jour' }), n = reactive({ libelle: '', base: 'jour' });
const peut = computed(() => can('parametres', 'modifier'));
async function charger() { try { types.value = await api.get('/types-paie?tous=1'); } catch (e) { erreur.value = e.message; } }
function editer(t) { edition.value = t.id; Object.assign(f, { libelle: t.libelle, base: t.base }); }
async function enregistrer(t) { erreur.value = ''; try { await api.put(`/types-paie/${t.id}`, { ...f }); edition.value = null; toast('Type de paie modifié'); await charger(); } catch (e) { erreur.value = e.message; } }
async function basculer(t) { erreur.value = ''; try { await api.put(`/types-paie/${t.id}`, { actif: !t.actif }); await charger(); } catch (e) { erreur.value = e.message; } }
async function ajouter() { erreur.value = ''; try { await api.post('/types-paie', { ...n }); Object.assign(n, { libelle: '', base: 'jour' }); toast('Type de paie ajouté'); await charger(); } catch (e) { erreur.value = e.message; } }
onMounted(charger);
</script>
<style scoped>.saisie { height: 36px; border: 1px solid var(--trait-fort); border-radius: 8px; padding: 0 8px; }</style>
