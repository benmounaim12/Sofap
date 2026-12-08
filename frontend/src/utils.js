export const dhs = (n, dec = 0) => (n == null ? '—' : Number(n).toLocaleString('fr-FR', { minimumFractionDigits: dec, maximumFractionDigits: dec }) + ' Dhs');
export const nombre = (n, dec = 2) => (n == null ? '' : Number(n).toLocaleString('fr-FR', { minimumFractionDigits: dec, maximumFractionDigits: dec }));
export const millions = (n) => (n == null ? '—' : n >= 1e6 ? (n / 1e6).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' M Dhs' : dhs(n));
export const jj = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
export const aujourdhui = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);

export function quand(d) {
  const t = new Date(d), now = new Date();
  const h = t.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  const j = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((j(now) - j(t)) / 86400000);
  if (diff === 0) return h;
  if (diff === 1) return 'Hier ' + h;
  if (diff < 7) return t.toLocaleDateString('fr-FR', { weekday: 'long' }) + ' ' + h;
  return t.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }) + ' ' + h;
}
export function depuis(d) {
  const m = Math.round((Date.now() - new Date(d)) / 60000);
  if (m < 1) return 'à l\'instant';
  if (m < 60) return `il y a ${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `il y a ${h} h`;
  return `il y a ${Math.round(h / 24)} j`;
}
export const taille = (o) => (o < 1024 * 1024 ? Math.max(1, Math.round(o / 1024)) + ' Ko' : (o / 1024 / 1024).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' Mo');
export const dateLongue = (d = new Date()) => d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
export const STATUTS = { en_preparation: 'En préparation', en_cours: 'En cours', suspendu: 'Suspendu', termine: 'Terminé' };
export const REGLES = { journee: 'À la journée', heure: 'À l\'heure', tache: 'À la tâche' };
export const PAIES = { semaine: 'Chaque semaine', quinzaine: 'À la quinzaine', mois: 'Au mois' };
