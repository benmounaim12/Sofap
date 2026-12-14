<template>
  <div class="page">
    <div class="titre-page">
      <div><h1>Utilisateurs, rôles et accès</h1><div class="discret petit" style="margin-top: 4px">Chacun ne voit que les chantiers qui lui sont ouverts, et dans chaque chantier, que les salons de son rôle.</div></div>
      <button v-if="can('utilisateurs', 'ajouter')" class="btn noir" @click="ouvrirUtilisateur()"><Icone nom="plus" />Ajouter un utilisateur</button>
    </div>
    <div v-if="erreur" class="alerte">{{ erreur }}</div>

    <div class="defile" style="margin-bottom: 26px">
      <table class="tableau" style="min-width: 820px">
        <thead><tr><th>Utilisateur</th><th>Rôle et équipe</th><th>Chantiers ouverts</th><th class="d">Dernière connexion</th><th></th></tr></thead>
        <tbody>
          <tr v-for="u in utilisateurs" :key="u.id" :style="{ opacity: u.actif ? 1 : 0.55 }">
            <td><div class="ligne"><span class="avatar p">{{ u.initiales }}</span><span><b>{{ u.nom }}</b><br><span class="discret petit">{{ u.email }}</span></span></div></td>
            <td><span class="pastille" :class="u.tous_chantiers ? 'noire' : 'or'" style="font-weight: 600">{{ u.role_libelle }}</span><span v-if="!u.actif" class="pastille rouge" style="margin-left: 6px">Désactivé</span>
              <div v-if="u.equipe_id && !u.equipe_interne" class="petit" style="margin-top: 6px"><span class="pastille-equipe"><span class="point-equipe" :style="{ background: u.equipe_couleur }"></span>{{ u.equipe_nom }}</span></div></td>
            <td>
              <span v-if="u.tous_chantiers" class="discret">Tous les chantiers</span>
              <div v-else class="ligne" style="flex-wrap: wrap; gap: 6px">
                <button v-for="ch in chantiersOptions" :key="ch.id" type="button" class="pastille" :disabled="!can('utilisateurs', 'modifier') || !u.actif"
                  :style="ouvert(u, ch.id) ? 'border: 1px solid var(--or-2); font-weight: 600; background: var(--carte); cursor: pointer' : 'border: 1px dashed var(--trait-fort); color: var(--texte-2); background: transparent; cursor: pointer'"
                  :aria-pressed="ouvert(u, ch.id)" :title="ouvert(u, ch.id) ? 'Fermer ce chantier' : 'Ouvrir ce chantier'" @click="basculerChantier(u, ch.id)">
                  {{ ouvert(u, ch.id) ? '✓ ' : '+ ' }}{{ ch.nom }}</button>
                <span v-if="!chantiersOptions.length" class="discret">Aucun chantier</span>
              </div>
            </td>
            <td class="d discret">{{ u.derniere_connexion ? depuis(u.derniere_connexion) : 'jamais' }}</td>
            <td class="d"><button v-if="can('utilisateurs', 'modifier')" class="btn petit" @click="ouvrirUtilisateur(u)">Modifier</button></td>
          </tr>
        </tbody>
      </table>
    </div>

    <div v-if="roles" style="display: flex; flex-wrap: wrap; gap: 18px; align-items: flex-start">
      <section aria-label="Rôles" style="flex: 1 1 260px; max-width: 300px; display: flex; flex-direction: column; gap: 8px">
        <div class="etiquette">Rôles</div>
        <button v-for="r in roles.roles" :key="r.id" type="button" class="bascule" :class="{ actif: r.id === roleId }" style="height: 52px; border-radius: 14px; justify-content: space-between" @click="choisirRole(r)">
          <span>{{ r.libelle }}</span><span class="petit" style="opacity: .75">{{ r.nb_utilisateurs }} pers.</span></button>
        <button v-if="can('roles', 'ajouter')" type="button" class="btn" style="height: 52px; border-radius: 14px; border-style: dashed; border-color: var(--or-2); color: var(--or-encre)" @click="nouveauRole">+ Créer un rôle</button>
        <div class="discret petit" style="line-height: 1.5">Exemples : contrôleur, magasinier du dépôt, comptable. Chaque rôle reçoit ses droits ici.</div>
      </section>

      <section v-if="role" class="carte" aria-label="Droits du rôle" style="flex: 999 1 640px; min-width: 0; display: flex; flex-direction: column; gap: 14px">
        <div class="ligne" style="flex-wrap: wrap">
          <label class="champ" style="flex: 1 1 240px">Nom du rôle<input v-model="role.libelle" :disabled="!modifiable && !role.verrouille" maxlength="80"></label>
          <label class="champ" style="flex: 2 1 300px">Description<input v-model="role.description" :disabled="!modifiable && !role.verrouille" maxlength="300"></label>
        </div>
        <div v-if="role.verrouille" class="info">Le rôle Directeur garde toujours tous les droits, sur tous les chantiers.</div>
        <div v-else-if="role.id === state.me.role.id" class="info">C'est votre propre rôle : un autre responsable doit le modifier.</div>
        <div style="overflow-x: auto">
          <table class="tableau" style="min-width: 600px">
            <thead><tr><th>Salons d'un chantier</th><th v-for="a in actionsSalon" :key="a" class="c">{{ roles.actionLibelles[a] }}</th></tr></thead>
            <tbody>
              <tr v-for="m in roles.salons" :key="m">
                <td><div class="ligne"><Icone :nom="m" :taille="18" /><b>{{ roles.moduleLibelles[m] }}</b></div></td>
                <td v-for="a in actionsSalon" :key="a" class="c"><input type="checkbox" style="width: 20px; height: 20px; accent-color: var(--encre)" :aria-label="`${roles.moduleLibelles[m]} : ${roles.actionLibelles[a]}`"
                  :checked.prop="aDroit(m, a)" :disabled="!modifiable" @change="basculer(m, a, $event.target.checked)"></td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="etiquette" style="margin-top: 6px">Administration</div>
        <div class="grille g2" style="gap: 10px 24px">
          <div v-for="m in modulesAdmin" :key="m">
            <div style="font-weight: 600; margin-bottom: 4px">{{ roles.moduleLibelles[m] }}</div>
            <div class="ligne" style="flex-wrap: wrap; gap: 4px 14px">
              <label v-for="a in roles.catalogue[m]" :key="a" class="coche" style="min-height: 32px; font-size: 13px">
                <input type="checkbox" :checked.prop="aDroit(m, a)" :disabled="!modifiable" @change="basculer(m, a, $event.target.checked)">{{ m === 'chantiers' && a === 'tous' ? 'Voir tous les chantiers' : roles.actionLibelles[a] }}</label>
            </div>
          </div>
        </div>
        <div v-if="erreurRole" class="alerte">{{ erreurRole }}</div>
        <div class="pied-fenetre">
          <button v-if="role.id && !role.predefini && can('roles', 'supprimer')" class="btn danger" style="margin-right: auto" @click="supprimerRole">Supprimer le rôle</button>
          <button v-if="(role.id ? can('roles', 'modifier') : can('roles', 'ajouter'))" class="btn noir" :disabled="envoiRole" @click="enregistrerRole">Enregistrer le rôle</button>
        </div>
      </section>
    </div>

    <div v-if="fiche" class="voile" @click.self="fiche = null">
      <form class="fenetre" role="dialog" aria-modal="true" @submit.prevent="enregistrerUtilisateur">
        <div class="entre"><h2>{{ fiche.id ? 'Modifier l\'utilisateur' : 'Nouvel utilisateur' }}</h2><button type="button" class="btn rond" aria-label="Fermer" @click="fiche = null"><Icone nom="fermer" /></button></div>
        <div class="formulaire">
          <label class="champ large">Nom complet<input v-model="fiche.nom" required maxlength="120"></label>
          <label class="champ">Email (identifiant)<input v-model="fiche.email" type="email" required></label>
          <label class="champ">Téléphone<input v-model="fiche.telephone" type="tel"></label>
          <label class="champ">Rôle<select v-model="fiche.role_id" required><option v-for="r in roles?.roles || []" :key="r.id" :value="r.id">{{ r.libelle }}</option></select></label>
          <label v-if="equipes.length" class="champ">Équipe<select v-model="fiche.equipe_id"><option value="">Personnel SOFAP</option>
            <option v-for="e in equipes.filter((x) => !x.interne)" :key="e.id" :value="e.id">{{ e.nom }} (prestataire)</option></select></label>
          <div v-if="fiche.equipe_id" class="large info">Ce compte ne verra que son équipe sur les chantiers ouverts : son salon, ses tâches, ses ouvriers et son gasoil. Rôle conseillé : Chef d'équipe.</div>
          <label class="champ">{{ fiche.id ? 'Nouveau mot de passe (facultatif)' : 'Mot de passe provisoire' }}<input v-model="fiche.mot_de_passe" type="text" :required="!fiche.id" minlength="8" autocomplete="new-password"></label>
          <div v-if="!roleTous(fiche.role_id) || fiche.equipe_id" class="large">
            <div class="champ" style="margin-bottom: 6px">Chantiers ouverts</div>
            <label v-for="ch in chantiersOptions" :key="ch.id" class="coche"><input v-model="fiche.chantiers" type="checkbox" :value="ch.id">{{ ch.nom }}</label>
          </div>
          <div v-else class="large info">Ce rôle voit tous les chantiers.</div>
          <label v-if="fiche.id && fiche.id !== state.me.user.id" class="coche large"><input v-model="fiche.actif" type="checkbox">Compte actif</label>
        </div>
        <div v-if="erreurFiche" class="alerte">{{ erreurFiche }}</div>
        <div class="pied-fenetre"><button type="button" class="btn" @click="fiche = null">Annuler</button><button class="btn noir" :disabled="envoi">Enregistrer</button></div>
      </form>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue';
import { api } from '../api.js';
import { state, can, confirmDialog, toast } from '../store.js';
import { depuis } from '../utils.js';
import Icone from '../components/Icone.vue';

const utilisateurs = ref([]), roles = ref(null), erreur = ref(''), roleId = ref(null), role = ref(null), erreurRole = ref(''), envoiRole = ref(false);
const fiche = ref(null), erreurFiche = ref(''), envoi = ref(false), equipes = ref([]);
const chantiersOptions = computed(() => state.me.chantiers);
const actionsSalon = ['voir', 'ajouter', 'valider', 'montants', 'supprimer'];
const modulesAdmin = computed(() => (roles.value ? roles.value.modules.filter((m) => !roles.value.salons.includes(m)) : []));
const modifiable = computed(() => role.value && !role.value.verrouille && role.value.id !== state.me.role.id && (role.value.id ? can('roles', 'modifier') : can('roles', 'ajouter')));
const ouvert = (u, id) => u.chantiers.some((c) => c.id === id);
const roleTous = (id) => !!roles.value?.roles.find((r) => r.id === id)?.perms.chantiers?.includes('tous');
const aDroit = (m, a) => !!role.value?.perms[m]?.includes(a);

async function charger() {
  try {
    [utilisateurs.value, roles.value, equipes.value] = await Promise.all([api.get('/utilisateurs'), api.get('/roles'), can('equipes', 'voir') ? api.get('/equipes') : []]);
    const r = roles.value.roles.find((x) => x.id === roleId.value) || roles.value.roles.find((x) => x.code === 'chef_chantier') || roles.value.roles[0];
    if (r && (!role.value || role.value.id)) choisirRole(r);
  } catch (e) { erreur.value = e.message; }
}
function choisirRole(r) { roleId.value = r.id; role.value = JSON.parse(JSON.stringify(r)); erreurRole.value = ''; }
function nouveauRole() { roleId.value = null; role.value = { id: null, libelle: '', description: '', perms: {}, predefini: false, verrouille: false }; }
function basculer(m, a, on) {
  const p = new Set(role.value.perms[m] || []);
  if (on) { p.add(a); if (roles.value.catalogue[m].includes('voir')) p.add('voir'); }
  else { p.delete(a); if (a === 'voir') p.clear(); }
  role.value.perms = { ...role.value.perms, [m]: [...p] };
}
async function enregistrerRole() {
  erreurRole.value = ''; envoiRole.value = true;
  try {
    const corps = { libelle: role.value.libelle, description: role.value.description, perms: role.value.perms };
    if (role.value.id) await api.put(`/roles/${role.value.id}`, corps);
    else { const r = await api.post('/roles', corps); roleId.value = r.id; role.value.id = r.id; }
    toast('Rôle enregistré'); await charger();
  } catch (e) { erreurRole.value = e.message; } finally { envoiRole.value = false; }
}
async function supprimerRole() {
  if (!(await confirmDialog(`Supprimer le rôle « ${role.value.libelle} » ?`, 'Supprimer'))) return;
  try { await api.del(`/roles/${role.value.id}`); roleId.value = null; role.value = null; await charger(); } catch (e) { erreurRole.value = e.message; }
}
async function basculerChantier(u, id) {
  const ids = ouvert(u, id) ? u.chantiers.filter((c) => c.id !== id).map((c) => c.id) : [...u.chantiers.map((c) => c.id), id];
  try { await api.put(`/utilisateurs/${u.id}`, { chantiers: ids }); await charger(); toast(`Accès de ${u.nom} mis à jour`); } catch (e) { toast(e.message); }
}
function ouvrirUtilisateur(u) {
  erreurFiche.value = '';
  const chef = roles.value?.roles.find((r) => r.code === 'chef_chantier');
  fiche.value = u ? { id: u.id, nom: u.nom, email: u.email, telephone: u.telephone || '', role_id: u.role_id, mot_de_passe: '', chantiers: u.chantiers.map((c) => c.id), actif: u.actif,
    equipe_id: u.equipe_interne ? '' : (u.equipe_id || '') }
    : { nom: '', email: '', telephone: '', role_id: chef?.id || '', mot_de_passe: '', chantiers: [], actif: true, equipe_id: '' };
}
async function enregistrerUtilisateur() {
  erreurFiche.value = ''; envoi.value = true;
  const f = { ...fiche.value };
  if (!f.mot_de_passe) delete f.mot_de_passe;
  if (roleTous(f.role_id) && !f.equipe_id) f.chantiers = [];
  if (!equipes.value.length) delete f.equipe_id;
  try {
    if (f.id) await api.put(`/utilisateurs/${f.id}`, f); else await api.post('/utilisateurs', f);
    fiche.value = null; toast('Utilisateur enregistré'); await charger();
  } catch (e) { erreurFiche.value = e.message; } finally { envoi.value = false; }
}
onMounted(charger);
</script>
