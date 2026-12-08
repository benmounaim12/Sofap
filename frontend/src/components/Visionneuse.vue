<template>
  <div class="visionneuse" role="dialog" aria-modal="true" aria-label="Photo" @click.self="$emit('fermer')" @keydown.esc="$emit('fermer')">
    <button ref="b" class="btn rond fermer" aria-label="Fermer" @click="$emit('fermer')"><Icone nom="fermer" /></button>
    <img :src="src" :alt="alt">
  </div>
</template>
<script setup>
import { ref, onMounted } from 'vue';
import Icone from './Icone.vue';
defineProps({ src: String, alt: String });
defineEmits(['fermer']);
const b = ref(null);
onMounted(() => b.value?.focus());
</script>
