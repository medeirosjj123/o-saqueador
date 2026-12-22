import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/routes.ts';
import { parsePlaces, serperSearcher, SerperError } from '../src/search/serper.ts';
import { addUser, makeDeps, signIn, type TestDeps } from './helpers.ts';

const KEY = 'a'.repeat(36) + 'f00d';
const SECRET = '1'.repeat(64);
const place = (n: number) => ({ title: `Empresa ${n}`, address: 'Rua 1', rating: 4.5, ratingCount: 3, type: 'Dedetizadora', phoneNumber: '+55 11 99999-0000', website: 'https://a.com.br', placeId: `p${n}` });
const page = (from: number, count: number) => Array.from({ length: count }, (_, i) => place(from + i));

test('a place from Serper becomes a company, once', () => {
  const [one, ...rest] = parsePlaces([{ ...place(1), thumbnailUrl: 'https://lh5.googleusercontent.com/x' }, place(1), { address: 'sem nome' }]);
  assert.equal(rest.length, 0);
  assert.deepEqual(one, { name: 'Empresa 1', address: 'Rua 1', rating: 4.5, votes: 3, phone: '+55 11 99999-0000', website: 'https://a.com.br', extra: { category: 'Dedetizadora', photo: 'https://lh5.googleusercontent.com/x' } });
});

test('a profile without an owner is marked as such', () => {
  assert.equal(parsePlaces([{ ...place(1), isUnclaimedListing: true }])[0]!.extra!.claimed, false);
  assert.equal('claimed' in parsePlaces([place(2)])[0]!.extra!, false);
});

test('asks page after page with the same map position, until one comes short', async () => {
  const asked: any[] = [];
  const pages = [page(0, 20), page(20, 20), page(40, 4)];
  const search = serperSearcher(async (_url, init: any) => {
    asked.push({ key: init.headers['x-api-key'], ...JSON.parse(init.body) });
    return Response.json({ ll: asked.length === 1 ? '@-23.5,-46.6,13z' : `@-23.${asked.length},-46.6,13z`, places: pages[asked.length - 1] });
  });
  const items = await search(KEY, 'dedetização', { lat: -23.5, lon: -46.6, label: 'x' });
  assert.equal(items.length, 44);
  assert.deepEqual(asked.map((a) => a.page), [1, 2, 3]);
  assert.ok(asked.every((a) => a.key === KEY));
  assert.deepEqual(asked.map((a) => a.ll), ['@-23.5000000,-46.6000000,13z', '@-23.5,-46.6,13z', '@-23.5,-46.6,13z'],
    'later pages keep the position the first one answered with, even if it drifts');
});

test('a refused key and a key without credits are told apart; a later page that fails keeps what came', async () => {
  const where = { lat: 0, lon: 0, label: 'x' };
  const answer = (status: number, body: object) => serperSearcher(async () => Response.json(body, { status }));
  await assert.rejects(answer(403, { message: 'Unauthorized.' })(KEY, 'x', where), (e) => e instanceof SerperError && e.reason === 'key');
  await assert.rejects(answer(400, { message: 'Not enough credits' })(KEY, 'x', where), (e) => e instanceof SerperError && e.reason === 'credits');
  let n = 0;
  const flaky = serperSearcher(async () => (n++ ? Response.json({ message: 'Scraping failed.' }, { status: 500 }) : Response.json({ places: page(0, 20) })));
  assert.equal((await flaky(KEY, 'x', where)).length, 20);
});

async function setup(searchSerper?: (key: string) => Promise<never>) {
  const used: string[] = [];
  const base = makeDeps({
    secretKey: SECRET,
    searchSerper: searchSerper ?? (async (key) => { used.push(key); return [{ name: 'Do Serper', phone: '+55 11 98888-0000' }]; }),
  });
  await base.db.run("DELETE FROM settings WHERE key = 'free_searches'");
  await addUser(base, 'a@x.com');
  const app = buildApp(base);
  const a = await signIn(app, base, 'a@x.com');
  let n = 0;
  const search = () => a('POST', '/api/search', { segment: `ramo ${++n}`, region: 'Santana' });
  return { base: base as TestDeps, app, a, search, used };
}

test('three searches on the house, then it asks for the student key', async () => {
  const { a, search, base, used } = await setup();
  for (const left of [2, 1, 0]) {
    assert.equal((await search()).status, 200);
    assert.equal((await a('GET', '/api/searches')).data.remaining, left);
  }
  base.clock.time += 3 * 24 * 3600_000;
  const refused = await search();
  assert.equal(refused.status, 402);
  assert.equal(refused.data.needsKey, true);
  assert.equal(base.calls.length, 3);
  assert.equal(used.length, 0);
});

test('with a saved key the search uses Serper and costs the house nothing', async () => {
  const { a, search, base, used } = await setup();
  for (let i = 0; i < 3; i++) await search();
  assert.equal((await a('PUT', '/api/search-key', { key: ` ${KEY} ` })).status, 200);
  for (let i = 0; i < 6; i++) assert.equal((await search()).status, 200);
  assert.deepEqual([...new Set(used)], [KEY]);
  assert.equal(base.calls.length, 3);
  assert.equal((await base.db.get<{ usd: number }>('SELECT SUM(cost_usd) AS usd FROM searches'))!.usd, 0.006);
  assert.equal((await a('GET', '/api/searches')).data.source, 'serper');
});

test('the key is stored encrypted and never sent back', async () => {
  const { a, base } = await setup();
  await a('PUT', '/api/search-key', { key: KEY });
  assert.deepEqual((await a('GET', '/api/search-key')).data, { saved: true, hint: 'f00d' });
  const row = await base.db.get<{ serper: Uint8Array }>('SELECT serper FROM api_keys');
  assert.ok(!Buffer.from(row!.serper).toString('utf8').includes(KEY.slice(0, 10)));
  await a('DELETE', '/api/search-key');
  assert.equal((await a('GET', '/api/search-key')).data.saved, false);
  assert.equal((await a('PUT', '/api/search-key', { key: 'curta' })).status, 400);
});

test('a bad key is explained and nothing is counted', async () => {
  const { a, base } = await setup(async () => { throw new SerperError('key'); });
  await base.db.run("INSERT OR REPLACE INTO settings(key, value) VALUES ('free_searches', '0')");
  await a('PUT', '/api/search-key', { key: KEY });
  const res = await a('POST', '/api/search', { segment: 'x2', region: 'Santana' });
  assert.equal(res.status, 422);
  assert.match(res.data.error, /chave/);
  assert.equal((await base.db.all('SELECT * FROM user_searches')).length, 0);
});
