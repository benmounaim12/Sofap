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
