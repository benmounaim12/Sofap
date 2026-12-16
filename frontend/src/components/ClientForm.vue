<template>
  <div class="voile" @click.self="$emit('fermer')">
    <form class="fenetre large" role="dialog" aria-modal="true" @submit.prevent="enregistrer">
      <div class="entre"><h2>{{ client.id ? 'Modifier le client' : 'Nouveau client' }}</h2>
        <button type="button" class="btn rond" aria-label="Fermer" @click="$emit('fermer')"><Icone nom="fermer" /></button></div>
      <div class="formulaire">
        <label class="champ large">Nom ou raison sociale<input v-model="f.nom" required maxlength="200"></label>
        <label class="champ">Type<select v-model="f.type"><option value="prive">Privé (promoteur, société)</option><option value="public">Public (État, commune, office)</option><option value="particulier">Particulier</option></select></label>
        <label class="champ">ICE<input v-model="f.ice" maxlength="20" inputmode="numeric"></label>
        <label class="champ">IF<input v-model="f.if_fiscal" maxlength="30"></label>
        <label class="champ">RC<input v-model="f.rc" maxlength="30"></label>
        <label class="champ">Interlocuteur<input v-model="f.contact" maxlength="120"></label>
        <label class="champ">Téléphone<input v-model="f.telephone" maxlength="40" inputmode="tel"></label>
        <label class="champ">E-mail<input v-model="f.email" type="email" maxlength="120"></label>
        <label class="champ">Ville<input v-model="f.ville" maxlength="80"></label>
        <label class="champ large">Adresse<input v-model="f.adresse" maxlength="300"></label>
        <label class="champ">Délai de paiement (jours)<input v-model.number="f.delai_paiement_jours" type="number" min="0" max="365"></label>
        <label class="champ large">Notes<input v-model="f.notes" maxlength="1000"></label>
        <label v-if="c.id" class="coche large"><input v-model="f.actif" type="checkbox">Client actif (décochez pour l'archiver : il reste dans l'historique et apparaît grisé dans la liste)</label>
      </div>
      <div v-if="erreur" class="alerte" role="alert">{{ erreur }}</div>
      <div class="pied-fenetre"><button v-if="c.id" type="button" class="btn danger" style="margin-right: auto" @click="supprimer">Supprimer</button><button type="button" class="btn" @click="$emit('fermer')">Annuler</button><button class="btn noir" :disabled="envoi">Enregistrer</button></div>
    </form>
  </div>
</template>
<script setup>
import { reactive, ref } from 'vue';
import { api } from '../api.js';
import { toast, confirmDialog } from '../store.js';
import Icone from './Icone.vue';
const props = defineProps({ client: Object });
const emit = defineEmits(['fermer', 'ok', 'supprime']);
const c = props.client;
const f = reactive({ nom: c.nom || '', type: c.type || 'prive', ice: c.ice || '', if_fiscal: c.if_fiscal || '', rc: c.rc || '', contact: c.contact || '', telephone: c.telephone || '',
  email: c.email || '', ville: c.ville || '', adresse: c.adresse || '', delai_paiement_jours: c.delai_paiement_jours ?? 60, notes: c.notes || '', actif: c.actif !== false });
const erreur = ref(''), envoi = ref(false);
async function enregistrer() {
  erreur.value = ''; envoi.value = true;
  try {
    if (c.id) { await api.put('/clients/' + c.id, f); emit('ok', c.id); } else { const r = await api.post('/clients', f); emit('ok', r.id); }
    toast('Client enregistré');
  } catch (e) { erreur.value = e.message; } finally { envoi.value = false; }
}
async function supprimer() {
  if (!(await confirmDialog(`Supprimer ${c.nom} ?\nS'il a déjà des données rattachées (factures, projets, paiements…), il sera seulement archivé pour garder l'historique.`, 'Supprimer'))) return;
  try {
    const r = await api.del('/clients/' + c.id);
    toast(r.archive ? 'Client archivé : des données y sont rattachées' : 'Client supprimé'); emit('supprime', r);
  } catch (e) { erreur.value = e.message; }
}
</script>
