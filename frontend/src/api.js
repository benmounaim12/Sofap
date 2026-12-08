import { state } from './store.js';

function erreur(res, data, url) {
  if (res.status === 401 && !url.startsWith('/auth/login')) { if (state.me) state.sessionMsg = 'Votre session a expiré. Reconnectez-vous pour continuer.'; state.me = null; }
  const err = new Error((data && data.error) || 'Une erreur est survenue.');
  err.status = res.status;
  return err;
}

async function call(method, url, body) {
  let res;
  try {
    res = await fetch('/api' + url, {
      method, credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch { throw new Error('Connexion au serveur impossible. Vérifiez la connexion internet.'); }
  let data = null;
  try { data = await res.json(); } catch { /* corps vide */ }
  if (!res.ok) throw erreur(res, data, url);
  return data;
}

// Envoi de fichiers avec suivi de progression (vidéos de chantier)
function envoyer(url, formData, onProgress) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', '/api' + url);
    x.setRequestHeader('X-Requested-With', 'fetch');
    x.withCredentials = true;
    if (onProgress) x.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100)); };
    x.onload = () => {
      let data = null; try { data = JSON.parse(x.responseText); } catch { /* */ }
      if (x.status >= 200 && x.status < 300) resolve(data);
      else reject(erreur({ status: x.status }, data, url));
    };
    x.onerror = () => reject(new Error('Envoi interrompu. Vérifiez la connexion internet et réessayez.'));
    x.send(formData);
  });
}

export const api = {
  get: (u) => call('GET', u),
  post: (u, b) => call('POST', u, b ?? {}),
  put: (u, b) => call('PUT', u, b ?? {}),
  del: (u) => call('DELETE', u),
  envoyer,
};

export const qs = (o) => {
  const p = Object.entries(o).filter(([, v]) => v !== '' && v != null && v !== false);
  return p.length ? '?' + p.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&') : '';
};
