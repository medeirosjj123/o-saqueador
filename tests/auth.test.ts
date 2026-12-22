import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/routes.ts';
import { addUser, client, makeDeps, signIn } from './helpers.ts';

async function setup() {
  const deps = makeDeps();
  await addUser(deps, 'aluno@x.com');
  return { deps, app: buildApp(deps), };
}

test('login with the right code creates a session', async () => {
  const { deps, app } = await setup();
  const call = await signIn(app, deps, ' Aluno@X.com ');
  const me = await call('GET', '/api/me');
  assert.equal(me.data.email, 'aluno@x.com');
  assert.equal(me.data.isAdmin, false);
});

test('unknown email gets the same response and no email', async () => {
  const { deps, app } = await setup();
  const known = await client(app)('POST', '/api/login/code', { email: 'aluno@x.com' });
  const unknown = await client(app)('POST', '/api/login/code', { email: 'quem@x.com' });
  assert.deepEqual([unknown.status, unknown.data], [known.status, known.data]);
  assert.deepEqual(deps.sent.map((s) => s.to), ['aluno@x.com']);
  const again = await client(app)('POST', '/api/login/code', { email: 'quem@x.com' });
  assert.equal(again.status, 429);
});

test('code expires after 10 minutes', async () => {
  const { deps, app } = await setup();
  const call = client(app);
  await call('POST', '/api/login/code', { email: 'aluno@x.com' });
  deps.clock.time += 10 * 60_000 + 1;
  assert.equal((await call('POST', '/api/login/verify', { email: 'aluno@x.com', code: deps.sent[0]!.code })).status, 401);
});

test('sixth attempt fails even with right code', async () => {
  const { deps, app } = await setup();
  const call = client(app);
  await call('POST', '/api/login/code', { email: 'aluno@x.com' });
  const { code } = deps.sent[0]!;
  const wrong = code === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i++) await call('POST', '/api/login/verify', { email: 'aluno@x.com', code: wrong });
  assert.equal((await call('POST', '/api/login/verify', { email: 'aluno@x.com', code })).status, 401);
});

test('second send within a minute is refused, sixth within an hour too', async () => {
  const { deps, app } = await setup();
  const send = () => client(app)('POST', '/api/login/code', { email: 'aluno@x.com' });
  assert.equal((await send()).status, 200);
  assert.equal((await send()).status, 429);
  for (let i = 0; i < 4; i++) { deps.clock.time += 61_000; assert.equal((await send()).status, 200); }
  deps.clock.time += 61_000;
  assert.equal((await send()).status, 429);
});

test('a write from another origin is refused', async () => {
  const { app } = await setup();
  const res = await client(app)('POST', '/api/login/code', { email: 'aluno@x.com' }, { origin: 'https://mau.com' });
  assert.equal(res.status, 403);
});

test('logout ends the session', async () => {
  const { deps, app } = await setup();
  const call = await signIn(app, deps, 'aluno@x.com');
  await call('POST', '/api/logout');
  assert.equal((await call('GET', '/api/me')).status, 401);
});
