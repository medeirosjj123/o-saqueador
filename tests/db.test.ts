import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openSqlite } from '../src/db-sqlite.ts';
import { serveStatic } from '../src/static.ts';
import { createApp } from '../src/app.ts';
import { makeDeps } from './helpers.ts';

test('batch is atomic', async () => {
  const db = openSqlite(':memory:');
  await assert.rejects(db.batch([
    ['INSERT INTO settings(key, value) VALUES (?, ?)', ['a', '1']],
    ['INSERT INTO nope VALUES (1)', []],
  ]));
  assert.equal(await db.get('SELECT * FROM settings WHERE key = ?', 'a'), undefined);
});

test('unknown route returns 404', async () => {
  const res = await createApp(makeDeps())(new Request('http://localhost:3000/api/nope'));
  assert.equal(res.status, 404);
});

test('static files do not escape public/', async () => {
  for (const path of ['/..%2F.gitignore', '/../package.json', '/%2e%2e/package.json', '/..%5c.gitignore', '/%00']) {
    assert.equal((await serveStatic(new URL('../public/', import.meta.url), path)).status, 404, path);
  }
});
