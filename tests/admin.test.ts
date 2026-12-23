import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/routes.ts';
import { ensureAdmin } from '../src/admin.ts';
import { addUser, makeDeps, signIn } from './helpers.ts';

async function setup() {
  const deps = makeDeps();
  await ensureAdmin(deps.db, 'Chefe@x.com', deps.now());
  await addUser(deps, 'aluno@x.com');
  const app = buildApp(deps);
  return { deps, app, admin: await signIn(app, deps, 'chefe@x.com') };
}

test('bulk paste dedupes, lowercases, accepts commas, semicolons and newlines', async () => {
  const { admin, deps } = await setup();
  const res = await admin('POST', '/api/admin/users', { emails: 'A@x.com, b@x.com; a@x.com\nc@x.com\nlixo, aluno@x.com' });
  assert.deepEqual(res.data, { added: 3, existing: 1, invalid: ['lixo'] });
  assert.equal((await deps.db.all('SELECT * FROM users')).length, 5);
});

test('non-admin gets 403', async () => {
  const { app, deps } = await setup();
  const aluno = await signIn(app, deps, 'aluno@x.com');
  assert.equal((await aluno('GET', '/api/admin/summary')).status, 403);
  assert.equal((await aluno('POST', '/api/admin/users', { emails: 'z@x.com' })).status, 403);
});

test('blocked user loses existing session and gets no new code', async () => {
  const { app, deps, admin } = await setup();
  const aluno = await signIn(app, deps, 'aluno@x.com');
  await admin('PATCH', '/api/admin/users/aluno%40x.com', { blocked: true });
  assert.equal((await aluno('GET', '/api/me')).status, 401);
  deps.clock.time += 61_000;
  const before = deps.sent.length;
  await aluno('POST', '/api/login/code', { email: 'aluno@x.com' });
  assert.equal(deps.sent.length, before);
});

test('admin changes limits and sees the summary', async () => {
  const { admin } = await setup();
  await admin('PUT', '/api/admin/settings', { monthly_cap_usd: 7, default_daily_limit: 2 });
  await admin('PATCH', '/api/admin/users/aluno%40x.com', { daily_limit: 9 });
  const { data } = await admin('GET', '/api/admin/summary');
  assert.equal(data.monthlyCapUsd, 7);
  assert.equal(data.defaultDailyLimit, 2);
  assert.equal(data.spentUsd, 0);
  assert.equal(data.users.find((u: any) => u.email === 'aluno@x.com').daily_limit, 9);
});

test('the captain sees what each student searched, can filter, and students cannot', async () => {
  const { app, deps, admin } = await setup();
  await addUser(deps, 'b@x.com');
  const a = await signIn(app, deps, 'aluno@x.com');
  const b = await signIn(app, deps, 'b@x.com');
  await a('POST', '/api/search', { segment: 'Dedetização', region: 'Santana' });
  deps.clock.time += 1000;
  await b('POST', '/api/search', { segment: 'dedetização', region: 'Moema' });
  deps.clock.time += 1000;
  await b('POST', '/api/search', { segment: 'Padaria', region: 'Moema' });

  const all = (await admin('GET', '/api/admin/searches')).data;
  assert.deepEqual(all.searches.map((s: any) => [s.email, s.segment, s.region]), [
    ['b@x.com', 'Padaria', 'Moema'], ['b@x.com', 'dedetização', 'Moema'], ['aluno@x.com', 'Dedetização', 'Santana'],
  ]);
  assert.equal(typeof all.searches[0].results, 'number');
  assert.deepEqual(all.segments[0], { segment: 'dedetização', total: 2, students: 2 });

  const one = (await admin('GET', '/api/admin/searches?email=aluno%40x.com')).data;
  assert.equal(one.searches.length, 1);
  assert.deepEqual(one.segments.map((s: any) => s.total), [1]);
  assert.equal((await a('GET', '/api/admin/searches')).status, 403);
});

test('search cards carry up to four company photos, and the captain can open a search', async () => {
  const photo = (n: number) => `https://lh3.googleusercontent.com/p/${n}`;
  const deps = makeDeps({ searchMaps: async () => ({ costUsd: 0.002, items: [1, 2, 3, 4, 5, 6].map((n) => ({ name: `E${n}`, rating: 4, votes: n, website: 'https://e.com', extra: n === 2 ? {} : { photo: photo(n), category: 'Padaria' } })) }) });
  await ensureAdmin(deps.db, 'chefe@x.com', deps.now());
  await addUser(deps, 'aluno@x.com');
  const app = buildApp(deps);
  const admin = await signIn(app, deps, 'chefe@x.com');
  const aluno = await signIn(app, deps, 'aluno@x.com');
  await aluno('POST', '/api/search', { segment: 'Padaria', region: 'Lapa' });

  const [card] = (await admin('GET', '/api/admin/searches')).data.searches;
  assert.equal(card.photos.length, 4);
  assert.ok(card.photos.every((p: string) => p.startsWith('https://lh3.googleusercontent.com/')));
  const { companies } = (await admin('GET', `/api/admin/searches/${card.id}`)).data;
  assert.equal(companies.length, 6);
  assert.deepEqual(companies[0], { name: 'E1', rating: 4, votes: 1, website: 'https://e.com', photo: photo(1), category: 'Padaria' });
  assert.equal(companies[1].photo, null);
  assert.equal((await aluno('GET', `/api/admin/searches/${card.id}`)).status, 403);
});

test("the student's own list brings the photos for its cards", async () => {
  const deps = makeDeps({ searchMaps: async () => ({ costUsd: 0.002, items: [1, 2, 3, 4, 5].map((n) => ({ name: `E${n}`, extra: { photo: `https://lh3.googleusercontent.com/p/${n}` } })) }) });
  await addUser(deps, 'aluno@x.com');
  const aluno = await signIn(buildApp(deps), deps, 'aluno@x.com');
  await aluno('POST', '/api/search', { segment: 'Padaria', region: 'Lapa' });
  const [search] = (await aluno('GET', '/api/searches')).data.searches;
  assert.equal(search.photos.length, 4);
  assert.equal(search.total, 5);
});
