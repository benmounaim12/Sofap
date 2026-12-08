import { reactive } from 'vue';

export const state = reactive({
  ready: false,
  me: null,            // { user, role, perms, tousChantiers, salons, chantiers, societe }
  dialog: null,        // { message, label, info, resolve }
  toast: '',
  sessionMsg: '',
  version: 0,
});

export const can = (module, action) => !!(state.me && state.me.perms[module] && state.me.perms[module].includes(action));
export const canAny = (pairs) => pairs.some(([m, a]) => can(m, a));
export const refresh = () => { state.version++; };

export function confirmDialog(message, label = 'Confirmer') {
  return new Promise((resolve) => { state.dialog = { message, label, info: false, resolve }; });
}
export function notify(message) {
  return new Promise((resolve) => { state.dialog = { message, label: 'OK', info: true, resolve }; });
}
let t;
export function toast(msg) { state.toast = msg; clearTimeout(t); t = setTimeout(() => { state.toast = ''; }, 3200); }
export function promptDialog(message, label = 'Valider', placeholder = '', valeur = '') {
  return new Promise((resolve) => { state.dialog = { message, label, info: false, saisie: valeur, placeholder, resolve }; });
}
