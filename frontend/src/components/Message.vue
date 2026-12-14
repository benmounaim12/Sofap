<template>
  <article class="message" :class="{ supprime: m.supprime }">
    <div class="tete">
      <span class="avatar p" :class="{ noir: !direction }">{{ m.auteur.initiales || '?' }}</span>
      <b>{{ m.auteur.nom || 'Utilisateur supprimé' }}</b>
      <RouterLink v-if="avecSalon" :to="m.salon === 'equipe' ? `/chantiers/${m.chantier_id}/equipe/${m.equipe.id}` : `/chantiers/${m.chantier_id}/${m.salon}`" class="pastille" style="text-decoration: none; color: inherit; font-weight: 600">{{ m.salon_libelle }}</RouterLink>
      <span v-if="m.equipe && m.salon !== 'equipe'" class="pastille-equipe" style="padding: 2px 8px"><span class="point-equipe" :style="{ background: m.equipe.couleur, margin: 0 }"></span>{{ m.equipe.nom }}</span>
      <span class="heure">{{ quand(m.cree_le) }}</span>
      <button v-if="m.peut_supprimer" class="btn lien" :aria-label="'Supprimer le message'" title="Supprimer" @click="$emit('supprimer', m)"><Icone nom="corbeille" :taille="16" /></button>
    </div>
    <div v-if="m.supprime" class="texte discret">Message supprimé.</div>
    <template v-else>
      <Resume :m="m" @tache="(id) => $emit('tache', id)" />
      <div v-if="m.texte" class="texte">{{ m.texte }}</div>
      <div v-if="medias.length" class="medias">
        <template v-for="f in medias" :key="f.id">
          <button v-if="f.type_mime.startsWith('image/') && !f.type_mime.includes('heic') && !f.type_mime.includes('heif')" class="vignette" :aria-label="'Agrandir ' + f.nom" @click="$emit('photo', f)">
            <img :src="`/api/fichiers/${f.id}`" :alt="f.nom" loading="lazy">
          </button>
          <div v-else class="vignette" style="cursor: default"><video :src="`/api/fichiers/${f.id}`" controls preload="metadata" playsinline></video></div>
        </template>
      </div>
      <div v-if="docs.length" class="ligne" style="flex-wrap: wrap; gap: 8px">
        <a v-for="f in docs" :key="f.id" class="doc" :href="`/api/fichiers/${f.id}`" target="_blank" rel="noopener"><Icone nom="fichier" /><span>{{ f.nom }}</span><span class="discret petit">{{ taille(f.taille) }}</span></a>
      </div>
    </template>
  </article>
</template>
<script setup>
import { computed } from 'vue';
import { quand, taille } from '../utils.js';
import Icone from './Icone.vue';
import Resume from './Resume.vue';
const props = defineProps({ m: Object, avecSalon: Boolean });
defineEmits(['supprimer', 'photo', 'tache']);
const estMedia = (f) => /^(image\/(jpeg|png|webp|gif)|video\/)/.test(f.type_mime);
const medias = computed(() => props.m.fichiers.filter(estMedia));
const docs = computed(() => props.m.fichiers.filter((f) => !estMedia(f)));
const direction = computed(() => /directeur|gérant/i.test(props.m.auteur.role || ''));
</script>
