<template>
  <div class="page" style="max-width: 760px">
    <RouterLink to="/factures" class="petit discret ligne" style="text-decoration: none; margin-bottom: 10px"><Icone nom="retour" :taille="16" />Factures</RouterLink>
    <h1 style="margin-bottom: 6px">Nouvelle facture fournisseur</h1>
    <p class="discret" style="margin-top: 0">Prenez la facture en photo (une photo par page) ou joignez le PDF. L'application lit le fournisseur, le numéro, la date et les montants ; vous vérifiez ensuite.</p>
    <form class="carte" style="display: flex; flex-direction: column; gap: 16px" @submit.prevent="envoyer">
      <label class="champ">Chantier<select v-model="chantier" required><option v-for="c in state.me.chantiers" :key="c.id" :value="c.id">{{ c.nom }}</option></select></label>
      <div class="grille g2">
        <label class="depot-fichier"><Icone nom="photo" :taille="30" /><b>Prendre en photo</b><span class="petit discret">une photo par page</span>
          <input type="file" accept="image/*" capture="environment" class="sr" @change="ajouter"></label>
        <label class="depot-fichier"><Icone nom="fichier" :taille="30" /><b>Joindre un PDF ou une image</b><span class="petit discret">depuis le téléphone ou l'ordinateur</span>
          <input type="file" accept="image/*,application/pdf" multiple class="sr" @change="ajouter"></label>
      </div>
      <div v-if="pages.length" class="ligne" style="flex-wrap: wrap; gap: 10px">
        <div v-for="(p, i) in pages" :key="i" class="page-facture">
          <img v-if="p.apercu" :src="p.apercu" :alt="'Page ' + (i + 1)"><span v-else class="petit"><Icone nom="fichier" /><br>{{ p.file.name }}</span>
          <button type="button" :aria-label="'Retirer la page ' + (i + 1)" @click="retirer(i)"><Icone nom="fermer" :taille="12" /></button>
        </div>
      </div>
      <label class="champ">Note (facultatif)<input v-model="note" maxlength="500" placeholder="ex. livraison du 5 décembre, bloc B"></label>
      <div v-if="erreur" class="alerte" role="alert">{{ erreur }}</div>
      <div v-if="envoi" class="info">{{ progression < 100 ? `Envoi… ${progression} %` : 'Lecture de la facture…' }}</div>
      <div class="pied-fenetre"><button class="btn or" style="height: 52px; padding: 0 26px" :disabled="envoi || !pages.length || !chantier">Envoyer et lire la facture</button></div>
    </form>
  </div>
</template>
<script setup>
import { ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api } from '../api.js';
import { state, toast } from '../store.js';
import { compresser } from '../images.js';
import Icone from '../components/Icone.vue';
const route = useRoute(), router = useRouter();
const chantier = ref(state.me.chantiers.find((c) => c.id === route.query.chantier)?.id || state.me.chantiers.find((c) => c.statut === 'en_cours')?.id || state.me.chantiers[0]?.id);
const pages = ref([]), note = ref(''), envoi = ref(false), progression = ref(0), erreur = ref('');
async function ajouter(e) {
  const fichiers = [...e.target.files]; e.target.value = '';
  for (const f of fichiers) {
    if (pages.value.length >= 6) { erreur.value = '6 pages au maximum.'; break; }
    const file = await compresser(f, 2400);
    pages.value.push({ file, apercu: /^image\/(jpeg|png|webp)/.test(file.type) ? URL.createObjectURL(file) : null });
  }
}
function retirer(i) { const p = pages.value[i]; if (p.apercu) URL.revokeObjectURL(p.apercu); pages.value.splice(i, 1); }
async function envoyer() {
  erreur.value = ''; envoi.value = true; progression.value = 0;
  const fd = new FormData(); fd.append('chantier_id', chantier.value); fd.append('note', note.value);
  for (const p of pages.value) fd.append('fichiers', p.file, p.file.name);
  try {
    const r = await api.envoyer('/factures', fd, (x) => { progression.value = x; });
    toast(r.lecture?.erreur || (r.lecture?.coherent ? 'Facture lue : vérifiez les champs' : 'Facture envoyée : complétez les champs'));
    router.replace(`/factures/${r.id}`);
  } catch (x) { erreur.value = x.message; } finally { envoi.value = false; }
}
</script>
<style scoped>
.depot-fichier { min-height: 130px; border: 1.5px dashed var(--or-2); border-radius: 16px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; text-align: center; cursor: pointer; padding: 14px; color: var(--encre); }
.depot-fichier svg { color: var(--or-texte); }
.depot-fichier:hover { background: var(--or-fond); }
.page-facture { position: relative; width: 96px; height: 128px; border-radius: 10px; overflow: hidden; border: 1px solid var(--trait); background: var(--fond); display: flex; align-items: center; justify-content: center; text-align: center; padding: 4px; }
.page-facture img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.page-facture button { position: absolute; top: 4px; right: 4px; width: 24px; height: 24px; border-radius: 50%; border: 0; background: rgba(17,17,17,.75); color: #fff; display: flex; align-items: center; justify-content: center; cursor: pointer; }
</style>
