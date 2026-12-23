import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createCloudApp } from '../src/cloud.ts';
import { d1Db, type D1 } from '../src/db-d1.ts';
import { readWebPage } from '../src/enrich/fetch-web.ts';

const schema = readFileSync(new URL('../src/schema.sql', import.meta.url), 'utf8');

/** D1 as the app sees it, over SQLite: batch is one transaction. */
function fakeD1(): D1 {
  const db = new DatabaseSync(':memory:');
  db.exec(schema);
  const statement = (sql: string, params: unknown[] = []): any => ({
    bind: (...next: unknown[]) => statement(sql, next),
    all: async () => ({ results: db.prepare(sql).all(...(params as never[])) }),
    first: async () => db.prepare(sql).get(...(params as never[])) ?? null,
    run: async () => {
      const r = db.prepare(sql).run(...(params as never[]));
      return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
    },
  });
  return {
    prepare: (sql) => statement(sql),
    async batch(list: any[]) {
      db.exec('BEGIN');
      try { for (const s of list) await s.run(); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
      return [];
    },
  };
}

test('the D1 adapter answers like the SQLite one, and a batch is all or nothing', async () => {
  const db = d1Db(fakeD1());
  const first = await db.run("INSERT INTO settings(key, value) VALUES ('a', '1')");
  assert.equal(first.changes, 1);
  assert.equal(await db.get('SELECT * FROM settings WHERE key = ?', 'zzz'), undefined);
  assert.equal((await db.all('SELECT * FROM settings')).length, 1);
  await assert.rejects(db.batch([["INSERT INTO settings(key, value) VALUES ('b', '2')", []], ["INSERT INTO settings(key, value) VALUES ('a', '3')", []]]));
  assert.equal((await db.all('SELECT * FROM settings')).length, 1);
});

test('the D1 migration is the schema', () => {
  const folder = new URL('../migrations/', import.meta.url);
  assert.equal(readdirSync(folder).sort().map((name) => readFileSync(new URL(name, folder), 'utf8')).join(''), schema);
});

test('the captain signs in by e-mail code, searches, and there is no WhatsApp connection here', async () => {
  const mails: { to: string; code: string }[] = [];
  const app = createCloudApp(
    { DB: fakeD1(), PUBLIC_URL: 'https://s.exemplo.com', ADMIN_EMAIL: 'Chefe@x.com', KEY_SECRET: '1'.repeat(64) },
    {
      sendEmail: async (to, code) => void mails.push({ to, code }),
      geocode: async () => ({ lat: 1, lon: 1, label: 'x' }),
      searchMaps: async () => ({ costUsd: 0.002, items: [{ name: 'Empresa A', phone: '+5511999990000' }] }),
    });
  let cookie = '';
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await app(new Request('https://s.exemplo.com' + path, { method, headers: { 'content-type': 'application/json', cookie, 'cf-connecting-ip': '1.2.3.4' }, body: body ? JSON.stringify(body) : undefined }));
    cookie = res.headers.get('set-cookie')?.split(';')[0] ?? cookie;
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    return { status: res.status, data: (await res.json()) as any };
  };
  // Signing in with no login must never work online.
  assert.equal((await call('GET', '/api/me')).status, 401);
  await call('POST', '/api/login/code', { email: 'chefe@x.com' });
  await call('POST', '/api/login/verify', { email: 'chefe@x.com', code: mails[0]!.code });
  assert.deepEqual((await call('GET', '/api/me')).data, { email: 'chefe@x.com', isAdmin: true, whatsapp: false });
  const search = await call('POST', '/api/search', { segment: 'xaveco', region: 'Santana' });
  assert.equal(search.status, 200);
  assert.equal((await call('GET', `/api/searches/${search.data.searchId}`)).data.businesses[0].name, 'Empresa A');
});

test('the web reader refuses what is not a web page on the usual ports, and cuts giant pages', async () => {
  for (const url of ['file:///etc/passwd', 'ftp://a.com', 'http://a.com:22/']) await assert.rejects(readWebPage(url), /blocked/, url);
  const huge = async () => new Response('x'.repeat(2_000_000), { headers: { 'content-type': 'text/html' } });
  assert.equal((await readWebPage('https://a.com/', huge as typeof fetch)).html.length, 1_500_000);
  await assert.rejects(readWebPage('https://a.com/', (async () => new Response('', { status: 403 })) as typeof fetch), /status 403/);
});
