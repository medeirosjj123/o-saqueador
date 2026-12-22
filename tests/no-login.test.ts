import { test } from 'node:test';
import assert from 'node:assert/strict';
import { localUser } from '../src/config.ts';
import { ensureAdmin } from '../src/admin.ts';
import { buildApp } from '../src/routes.ts';
import { client, makeDeps } from './helpers.ts';

const env = { NO_LOGIN: '1', DEV: '1', PUBLIC_URL: 'http://localhost:3000', ADMIN_EMAIL: 'Chefe@x.com' };

test('skipping login needs development mode on this computer only', () => {
  assert.equal(localUser(env), 'chefe@x.com');
  assert.equal(localUser({ ...env, DEV: '' }), undefined);
  assert.equal(localUser({ ...env, NO_LOGIN: '' }), undefined);
  assert.equal(localUser({ ...env, PUBLIC_URL: 'https://saqueador.exemplo.com' }), undefined);
  assert.equal(localUser({ ...env, HOST: '0.0.0.0' }), undefined);
});

test('without login the admin is already inside, with room to test', async () => {
  const base = makeDeps();
  await ensureAdmin(base.db, 'chefe@x.com', base.now());
  const call = client(buildApp({ ...base, env: { ...base.env, localUser: 'chefe@x.com' } }));
  assert.deepEqual((await call('GET', '/api/me')).data, { email: 'chefe@x.com', isAdmin: true, whatsapp: false });
  assert.equal((await call('GET', '/api/searches')).data.limit, 100);
});

test('with the option off, a session is still required', async () => {
  const deps = makeDeps();
  await ensureAdmin(deps.db, 'chefe@x.com', deps.now());
  assert.equal((await client(buildApp(deps))('GET', '/api/me')).status, 401);
});
