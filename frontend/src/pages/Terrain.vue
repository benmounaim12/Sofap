<template>
  <div class="terrain">
    <div class="tete-terrain">
      <div class="petit" style="color: #CFC8BA">Bonjour {{ prenom }} · {{ state.me.role.libelle.toLowerCase() }}</div>
      <label class="champ" style="color: var(--or-2); letter-spacing: .14em; font-weight: 600; font-size: 11px">MON CHANTIER
        <select v-model="chantierId" class="choix-chantier"><option v-for="c in state.me.chantiers" :key="c.id" :value="c.id">{{ c.nom.toUpperCase() }}</option></select>
      </label>
      <div v-if="info" class="ligne" style="flex-wrap: wrap; gap: 8px">
        <span v-if="can('pointage', 'voir')" class="puce" :class="{ ok: info.pointe_aujourdhui != null }">{{ info.pointe_aujourdhui != null ? `Pointage fait · ${info.pointe_aujourdhui} présents` : 'Pointage du jour à faire' }}</span>
        <span v-if="info.echeances_7j" class="puce">{{ info.echeances_7j }} échéance(s) cette semaine</span>
        <span v-if="nonLus" class="puce">{{ nonLus }} nouveau(x) message(s)</span>
      </div>
    </div>
    <div v-if="!state.me.chantiers.length" class="vide">Aucun chantier ne vous est ouvert. Demandez à la direction de vous en ouvrir un.</div>
    <div v-else class="boutons">
      <RouterLink v-if="can('pointage', 'ajouter')" :to="`/chantiers/${chantierId}/pointage`" class="gros or"><Icone nom="pointage" :taille="34" /><b>Pointer l'équipe</b></RouterLink>
      <label v-if="can('travaux', 'ajouter')" class="gros noir"><Icone nom="travaux" :taille="34" /><b>{{ envoi ? `Envoi ${progression} %` : 'Photo ou vidéo des travaux' }}</b>
        <input type="file" accept="image/*,video/*" capture="environment" class="sr" :disabled="envoi" @change="envoyerTravaux"></label>
      <RouterLink v-if="can('factures', 'ajouter')" :to="`/factures/nouvelle?chantier=${chantierId}`" class="gros"><Icone nom="factures" :taille="34" /><b>Facture en photo</b></RouterLink>
      <RouterLink v-if="can('gasoil', 'ajouter')" :to="`/chantiers/${chantierId}/gasoil?nouveau=1`" class="gros"><Icone nom="gasoil" :taille="34" /><b>Bon de gasoil</b></RouterLink>
      <RouterLink v-if="can('depot', 'ajouter')" :to="`/depot?demande=${chantierId}`" class="gros large"><Icone nom="depot" :taille="26" /><b>Demander du matériel au dépôt</b></RouterLink>
      <RouterLink :to="`/chantiers/${chantierId}`" class="gros large"><Icone nom="fil" :taille="26" /><b>Ouvrir le fil du chantier</b></RouterLink>
    </div>
    <div v-if="mesEnvois.length" style="padding: 0 16px 24px; display: flex; flex-direction: column; gap: 10px">
      <div class="etiquette">Mes derniers envois</div>
      <RouterLink v-for="m in mesEnvois" :key="m.id" :to="`/chantiers/${chantierId}/${m.salon}`" class="envoi">
        <span class="vign"><img v-if="m.fichiers[0]?.type_mime.startsWith('image/')" :src="`/api/fichiers/${m.fichiers[0].id}`" alt=""><Icone v-else :nom="m.salon" /></span>
        <span style="flex: 1; min-width: 0"><span class="tronque">{{ texteEnvoi(m) }}</span><span class="petit discret">{{ m.salon_libelle }} · {{ quand(m.cree_le) }}</span></span>
      </RouterLink>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, watch, onMounted } from 'vue';
import { api } from '../api.js';
import { state, can, toast } from '../store.js';
import { quand } from '../utils.js';
import { compresser } from '../images.js';
import Icone from '../components/Icone.vue';

const lire = () => { try { return localStorage.getItem('sofap_chantier'); } catch { return null; } };
const chantierId = ref(state.me.chantiers.find((c) => c.id === lire())?.id || state.me.chantiers.find((c) => c.statut === 'en_cours')?.id || state.me.chantiers[0]?.id);
const info = ref(null), fil = ref([]), envoi = ref(false), progression = ref(0);
const prenom = computed(() => state.me.user.nom.split(' ')[0]);
const nonLus = computed(() => Object.values(info.value?.non_lus || {}).reduce((a, b) => a + b, 0));
const mesEnvois = computed(() => fil.value.filter((m) => m.auteur.id === state.me.user.id).slice(0, 5));
const texteEnvoi = (m) => {
  if (m.objet_type === 'pointage') return `Pointage : ${m.resume.presents} présents`;
  if (m.objet_type === 'gasoil') return `Gasoil : ${m.resume.engin}, ${m.resume.litres} L`;
  if (m.objet_type === 'facture') return `Facture ${m.resume.fournisseur || ''}`;
  return m.texte || `${m.fichiers.length} fichier(s)`;
};
async function charger() {
  if (!chantierId.value) return;
  try { localStorage.setItem('sofap_chantier', chantierId.value); } catch { /* navigation privée */ }
  const [liste, f] = await Promise.all([api.get('/chantiers').catch(() => []), api.get(`/chantiers/${chantierId.value}/fil?limite=40`).catch(() => [])]);
  info.value = liste.find((c) => c.id === chantierId.value) || null; fil.value = f;
}
async function envoyerTravaux(e) {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  envoi.value = true; progression.value = 0;
  try {
    const p = await compresser(f);
    const fd = new FormData(); fd.append('salon', 'travaux'); fd.append('fichiers', p, p.name);
    await api.envoyer(`/chantiers/${chantierId.value}/messages`, fd, (x) => { progression.value = x; });
    toast('Envoyé dans Travaux'); await charger();
  } catch (x) { toast(x.message); } finally { envoi.value = false; }
}
onMounted(charger); watch(chantierId, charger);
</script>

<style scoped>
.terrain { max-width: 640px; width: 100%; margin: 0 auto; padding-bottom: 90px; }
.tete-terrain { background: var(--encre); color: #fff; padding: 20px 18px; display: flex; flex-direction: column; gap: 14px; }
.choix-chantier { height: 52px !important; border-radius: 12px !important; border: 1px solid rgba(201,170,89,.5) !important; background: #1C1A16 !important; color: #fff !important; font-family: var(--titre) !important; font-size: 20px !important; letter-spacing: .04em; margin-top: 6px; }
.puce { padding: 6px 10px; border-radius: 8px; background: rgba(255,255,255,.1); font-size: 12px; }
.puce.ok { background: rgba(201,170,89,.2); color: #E9D9A8; }
.boutons { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; padding: 18px 16px; }
.gros { min-height: 128px; border-radius: 18px; background: var(--carte); border: 1px solid var(--trait); color: var(--encre); text-decoration: none; padding: 16px; display: flex; flex-direction: column; justify-content: space-between; cursor: pointer; font-size: 16px; }
.gros svg { color: var(--or-texte); }
.gros.or { background: var(--or-degrade); border: 0; }
.gros.or svg { color: var(--encre); }
.gros.noir { background: var(--encre); color: #fff; border: 0; }
.gros.noir svg { color: var(--or-2); }
.gros.large { grid-column: span 2; min-height: 64px; flex-direction: row; align-items: center; justify-content: flex-start; gap: 12px; font-size: 15px; }
.envoi { background: var(--carte); border-radius: 14px; padding: 10px 12px; display: flex; gap: 12px; align-items: center; text-decoration: none; color: var(--encre); font-size: 13px; }
.vign { width: 44px; height: 44px; border-radius: 10px; background: var(--or-fond); flex: none; overflow: hidden; display: flex; align-items: center; justify-content: center; color: var(--or-texte); }
.vign img { width: 100%; height: 100%; object-fit: cover; }
.tronque { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
