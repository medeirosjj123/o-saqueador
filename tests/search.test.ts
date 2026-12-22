import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildApp } from '../src/routes.ts';
import { parseMaps } from '../src/search/dataforseo.ts';
import { addUser, makeDeps, signIn } from './helpers.ts';
import type { Deps } from '../src/app.ts';

async function setup(over: Partial<Deps> = {}) {
  const deps = makeDeps(over);
  await addUser(deps, 'a@x.com');
  await addUser(deps, 'b@x.com');
  const app = buildApp(deps);
  return { deps, app, a: await signIn(app, deps, 'a@x.com'), b: await signIn(app, deps, 'b@x.com') };
}
const body = (segment: string, region = 'Santana, São Paulo') => ({ segment, region });

test('search returns the companies with derived WhatsApp', async () => {
  const { a } = await setup();
  const res = await a('POST', '/api/search', body('dedetização'));
  assert.equal(res.status, 200);
  assert.equal(res.data.cached, false);
  const list = await a('GET', `/api/searches/${res.data.searchId}`);
  assert.equal(list.data.businesses[0].whatsapp, '5511999990000');
  assert.equal(list.data.businesses[0].enrich_status, 'pending');
  assert.equal((await a('GET', '/api/searches')).data.remaining, 4);
});

test('same query within 30 days is free, ignoring case, accents and spaces', async () => {
  const { a, b, deps } = await setup();
  await a('POST', '/api/search', body('Dedetização'));
  const res = await b('POST', '/api/search', body('  dedetizacao ', 'santana,  sao paulo'));
  assert.equal(res.data.cached, true);
  assert.equal(deps.calls.length, 1);
  assert.equal((await b('GET', '/api/searches')).data.remaining, 5);
  deps.clock.time += 30 * 24 * 3600_000 + 1;
  await a('POST', '/api/login/code', { email: 'a@x.com' });
  await a('POST', '/api/login/verify', { email: 'a@x.com', code: deps.sent.at(-1)!.code });
  assert.equal((await a('POST', '/api/search', body('dedetização'))).data.cached, false);
});

test('sixth search of the day is refused and the day turns at midnight in Sao Paulo', async () => {
  const { a, deps } = await setup();
  for (let i = 0; i < 5; i++) assert.equal((await a('POST', '/api/search', body('s' + i))).status, 200);
  assert.equal((await a('POST', '/api/search', body('s5'))).status, 429);
  deps.clock.time = Date.parse('2026-12-23T02:59:00Z');
  assert.equal((await a('POST', '/api/search', body('s5'))).status, 429);
  deps.clock.time = Date.parse('2026-12-23T03:00:00Z');
  assert.equal((await a('POST', '/api/search', body('s5'))).status, 200);
});

test('provider error does not count and can be retried', async () => {
  let broken = true;
  const { a } = await setup({ searchMaps: async () => { if (broken) throw new Error('no balance'); return { items: [{ name: 'A' }], costUsd: 0.002 }; } });
  assert.equal((await a('POST', '/api/search', body('xaveco'))).status, 502);
  assert.equal((await a('GET', '/api/searches')).data.remaining, 5);
  broken = false;
  assert.equal((await a('POST', '/api/search', body('xaveco'))).status, 200);
});

test('empty result returns an empty list without using the limit', async () => {
  const { a } = await setup({ searchMaps: async () => ({ items: [], costUsd: 0.002 }) });
  const res = await a('POST', '/api/search', body('xaveco'));
  assert.deepEqual((await a('GET', `/api/searches/${res.data.searchId}`)).data.businesses, []);
  assert.equal((await a('GET', '/api/searches')).data.remaining, 5);
});

test('unknown region asks to rewrite and does not count', async () => {
  const { a, deps } = await setup({ geocode: async () => null });
  assert.equal((await a('POST', '/api/search', body('xaveco', 'zzz'))).status, 422);
  assert.equal(deps.calls.length, 0);
  assert.equal((await a('GET', '/api/searches')).data.remaining, 5);
});

test('monthly cap blocks new paid searches but not cached ones', async () => {
  const { a, b, deps } = await setup();
  await deps.db.run("INSERT INTO settings(key, value) VALUES ('monthly_cap_usd', '0.003')");
  assert.equal((await a('POST', '/api/search', body('xaveco'))).status, 200);
  assert.equal((await a('POST', '/api/search', body('yoga'))).status, 429);
  assert.equal((await b('POST', '/api/search', body('xaveco'))).data.cached, true);
  assert.equal(deps.calls.length, 1);
});

test('two concurrent identical searches call the provider once', async () => {
  let calls = 0;
  const { a, b } = await setup({ searchMaps: async () => { calls++; await new Promise((r) => setTimeout(r, 20)); return { items: [{ name: 'A' }], costUsd: 0.002 }; } });
  const [one, two] = await Promise.all([a('POST', '/api/search', body('xaveco')), b('POST', '/api/search', body('xaveco'))]);
  assert.deepEqual([one.status, two.status, calls], [200, 200, 1]);
  assert.equal(one.data.searchId, two.data.searchId);
});

test('concurrent different searches cannot pass the daily limit', async () => {
  const { a, deps } = await setup();
  const results = await Promise.all(Array.from({ length: 8 }, (_, i) => a('POST', '/api/search', body('s' + i))));
  assert.equal(results.filter((r) => r.status === 200).length, 5);
  assert.equal(deps.calls.length, 5);
});

test("user cannot read another user's search", async () => {
  const { a, b } = await setup();
  const { data } = await a('POST', '/api/search', body('xaveco'));
  assert.equal((await b('GET', `/api/searches/${data.searchId}`)).status, 404);
});

test('instagram or wa.me in the website field becomes a direct contact', async () => {
  const { a } = await setup({ searchMaps: async () => ({ costUsd: 0.002, items: [
    { name: 'I', website: 'https://www.instagram.com/loja.x/' },
    { name: 'W', website: 'https://wa.me/5511988887777', phone: '+551133334444' },
  ] }) });
  const { data } = await a('POST', '/api/search', body('xaveco'));
  const [i, w] = (await a('GET', `/api/searches/${data.searchId}`)).data.businesses;
  assert.deepEqual([i.instagram, i.website, i.enrich_status], ['loja.x', null, 'none']);
  assert.deepEqual([w.whatsapp, w.website, w.enrich_status], ['5511988887777', null, 'none']);
});

test('parses a DataForSEO response', () => {
  const raw = JSON.parse(readFileSync(new URL('./fixtures/dataforseo-maps.json', import.meta.url), 'utf8'));
  const { items, costUsd } = parseMaps(raw);
  assert.equal(items.length, 8);
  assert.ok(items.every((i) => i.name));
  assert.ok(items.some((i) => i.phone) && items.some((i) => i.website));
  assert.equal(costUsd, 0.002);
});

test('no results is an empty list; other provider failures throw', () => {
  const reply = (status_code: number, status_message: string) => ({ cost: 0.002, tasks: [{ status_code, status_message, result: null }] });
  assert.deepEqual(parseMaps(reply(40102, 'No Search Results.')).items, []);
  assert.throws(() => parseMaps(reply(40200, 'Payment Required.')), /40200/);
  assert.throws(() => parseMaps({ status_code: 40100, status_message: 'auth' }));
});
