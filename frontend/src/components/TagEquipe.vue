<template>
  <span class="tag-equipe" :title="interne ? 'Équipe SOFAP' : 'Équipe sous-traitante'" :class="interne ? 'sofap' : 'st'">{{ interne ? 'SOFAP' : court ? 'S-T' : 'Sous-traitant' }}</span>
</template>
<script setup>
// Étiquette d'équipe : SOFAP (doré) ou sous-traitant (bleu)
defineProps({ interne: Boolean, court: Boolean });
</script>
<style scoped>
.tag-equipe { display: inline-flex; align-items: center; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; vertical-align: middle; white-space: nowrap; }
.sofap { background: var(--or-fond); color: var(--or-encre); border: 1px solid #E5C98A; }
.st { background: #E7EEF8; color: #1E4E8C; border: 1px solid #B9CCE6; }
</style>
