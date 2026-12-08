import assert from 'node:assert/strict';
process.env.LOGIN_RATE_LIMIT = '1000';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://gestion:gestion@localhost:5432/sofap_test';
if (!/test/.test(process.env.DATABASE_URL)) throw new Error('Les tests réinitialisent la base : utilisez une base dont le nom contient « test ».');
process.env.UPLOAD_DIR = process.env.UPLOAD_DIR || '/tmp/sofap-test-uploads';
const { createApp } = await import('../src/server.js');
const { pool } = await import('../src/db.js');
const { migrate } = await import('../scripts/migrate.js');
const { seedDemo, MOT_DE_PASSE_DEMO } = await import('../scripts/seed-demo.js');

export let base; let server;
export async function demarrer() {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(() => {});
  const ids = await seedDemo();
  server = createApp().listen(0); base = `http://127.0.0.1:${server.address().port}`;
  return ids;
}
export async function arreter() { server.close(); await pool.end(); }
export { pool };

export class Client {
  constructor() { this.cookie = ''; }
  async req(method, url, body, form) {
    const headers = { 'X-Requested-With': 'fetch', cookie: this.cookie };
    if (!form) headers['Content-Type'] = 'application/json';
    const r = await fetch(base + url, { method, headers, body: form || (body === undefined ? undefined : JSON.stringify(body)) });
    const sc = r.headers.get('set-cookie'); if (sc) this.cookie = sc.split(';')[0];
    const ct = r.headers.get('content-type') || '';
    if (!ct.includes('json')) return { status: r.status, body: Buffer.from(await r.arrayBuffer()), headers: r.headers };
    return { status: r.status, body: await r.json(), headers: r.headers };
  }
  get(u) { return this.req('GET', u); } post(u, b) { return this.req('POST', u, b ?? {}); } put(u, b) { return this.req('PUT', u, b); } del(u) { return this.req('DELETE', u); }
  form(u, fd) { return this.req('POST', u, undefined, fd); }
}
export async function login(prenom, pw = MOT_DE_PASSE_DEMO) {
  const c = new Client(); const r = await c.post('/api/auth/login', { email: `${prenom}@demo.sofap.ma`, mot_de_passe: pw });
  assert.equal(r.status, 200, 'login ' + prenom + ' ' + JSON.stringify(r.body)); c.me = r.body; return c;
}
