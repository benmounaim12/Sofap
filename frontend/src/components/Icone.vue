<template>
  <svg :width="taille" :height="taille" viewBox="0 0 24 24" fill="none" stroke="currentColor" :stroke-width="epaisseur" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" v-html="ICONES[nom] || ''" />
</template>
<script setup>
import { ICONES } from '../icones.js';
defineProps({ nom: String, taille: { type: [Number, String], default: 20 }, epaisseur: { type: [Number, String], default: 1.8 } });
</script>
