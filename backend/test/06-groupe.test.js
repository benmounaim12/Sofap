import test from 'node:test';
import assert from 'node:assert/strict';
import { demarrer, arreter, base } from './helpers.js';

test.before(async () => { await demarrer(); });
test.after(arreter);

test("portail groupe : synthèse en lecture seule protégée par jeton", async () => {
  const url = base + "/api/groupe/synthese";
  delete process.env.GROUPE_TOKEN;
  assert.equal((await fetch(url)).status, 404);
  process.env.GROUPE_TOKEN = "jeton_de_test_0123456789abcdef0123456789";
  assert.equal((await fetch(url, { headers: { Authorization: "Bearer mauvais" } })).status, 401);
  const r = await fetch(url, { headers: { Authorization: "Bearer " + process.env.GROUPE_TOKEN } });
  assert.equal(r.status, 200);
  const d = await r.json();
  assert.equal(typeof d.tresorerie.total, "number");
  assert.equal(d.mensuel.length, 12);
  assert.ok(Array.isArray(d.alertes) && Array.isArray(d.indicateurs));
  assert.equal(typeof d.encours_clients.total, "number");
  delete process.env.GROUPE_TOKEN;
});

test("connexion directe depuis JIM Cockpit : laissez-passer signé, lié au domaine, à usage unique", async () => {
  const { createHmac, randomBytes } = await import("node:crypto");
  const SECRET = "jeton_de_test_0123456789abcdef0123456789";
  process.env.GROUPE_TOKEN = SECRET;
  const host = new URL(base).host;
  const jeton = (email, h = host, exp = Date.now() + 60000) => {
    const charge = Buffer.from(JSON.stringify({ email, exp, n: randomBytes(8).toString("hex") })).toString("base64url");
    const cle = createHmac("sha256", SECRET).update("sso|" + h).digest();
    return charge + "." + createHmac("sha256", cle).update(charge).digest("base64url");
  };
  const url = (j, suite = "/banque") => base + "/api/auth/sso?jeton=" + j + "&suite=" + encodeURIComponent(suite);
  const j = jeton("ibrahim@demo.sofap.ma");
  const r = await fetch(url(j), { redirect: "manual" });
  assert.equal(r.status, 302);
  assert.equal(r.headers.get("location"), "/banque");
  const cookie = r.headers.get("set-cookie").split(";")[0];
  assert.equal((await fetch(base + "/api/auth/me", { headers: { cookie } })).status, 200);
  assert.equal((await fetch(url(j), { redirect: "manual" })).status, 400, "usage unique");
  assert.equal((await fetch(url(jeton("ibrahim@demo.sofap.ma", "autre.domaine.ma")), { redirect: "manual" })).status, 400, "lié au domaine");
  assert.equal((await fetch(url(jeton("ibrahim@demo.sofap.ma", host, Date.now() - 1000)), { redirect: "manual" })).status, 400, "expiré");
  assert.equal((await fetch(url(jeton("inconnu@exemple.ma")), { redirect: "manual" })).status, 400);
  const ext = await fetch(url(jeton("ibrahim@demo.sofap.ma"), "//evil.com"), { redirect: "manual" });
  assert.equal(ext.headers.get("location"), "/");
  delete process.env.GROUPE_TOKEN;
  assert.equal((await fetch(url(jeton("ibrahim@demo.sofap.ma")), { redirect: "manual" })).status, 400, "désactivé sans GROUPE_TOKEN");
});
