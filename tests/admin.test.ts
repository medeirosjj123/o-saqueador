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
