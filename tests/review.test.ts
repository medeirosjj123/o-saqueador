import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { createServer as httpServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import { extractContacts, visibleText } from '../src/enrich/extract.ts';
import { fetchPage } from '../src/enrich/fetch-site.ts';
import { geocoder } from '../src/search/geocode.ts';
import { missingSettings } from '../src/config.ts';
import { buildApp } from '../src/routes.ts';
import { addUser, client, makeDeps, signIn } from './helpers.ts';

const root = new URL('../', import.meta.url);
const read = (name: string) => readFileSync(new URL(name, root), 'utf8');
const local = (port: number) => ({ allow: (ip: string) => ip === '127.0.0.1', ports: [port] });
const listen = (server: any) => new Promise<number>((r) => server.listen(0, '127.0.0.1', () => r(server.address().port)));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('the service keeps the database in its own folder, whatever the env file says, and is locked down', () => {
  const unit = read('deploy/saqueador.service');
  for (const line of ['User=saqueador', 'StateDirectory=saqueador', 'EnvironmentFile=/etc/saqueador.env', 'MemoryMax=', 'TasksMax=', 'ProtectSystem=strict',
    'NoNewPrivileges=yes', 'CapabilityBoundingSet=\n']) assert.ok(unit.includes(line), line);
  // Set on the command line so it wins over the env file.
  assert.match(unit, /ExecStart=\/usr\/bin\/env DB_PATH=\/var\/lib\/saqueador\/saqueador\.db HOST=127\.0\.0\.1 /);
});

test('the installer is valid shell and never copies local secrets', () => {
  execFileSync('sh', ['-n', new URL('scripts/install.sh', root).pathname]);
  const script = read('scripts/install.sh');
  assert.ok(script.includes('cp -R src public package.json pnpm-lock.yaml'));
  assert.ok(!script.includes('.dev.vars .') && !/cp -R \. /.test(script));
});

test('hostile HTML does not freeze the server', () => {
  for (const piece of ['<a ', '<script', '<style', '<a href=', 'a@a.', '<']) {
    const page = piece.repeat(Math.ceil(1_500_000 / piece.length)).slice(0, 1_500_000);
    const start = performance.now();
    extractContacts(page, 'https://a.com/');
    visibleText(page);
    assert.ok(performance.now() - start < 2000, `${JSON.stringify(piece)} took ${Math.round(performance.now() - start)} ms`);
  }
});

test('visible text ignores scripts, styles and tags', () => {
  assert.equal(visibleText('<style>a{}</style><p>Oi <b>mundo</b></p><script>x()</script>').replace(/\s+/g, ' ').trim(), 'Oi mundo');
});

test('e-mails glued to escapes are cleaned', () => {
  assert.equal(extractContacts('{"t":"\\u003evendas@loja.com.br\\u003c"}', 'https://a.com/').email, 'vendas@loja.com.br');
  assert.equal(extractContacts('<a href="mailto:%20vendas@loja.com.br">x</a>', 'https://a.com/').email, 'vendas@loja.com.br');
});

test('a decompression bomb stops at the page limit', async () => {
  const bodies: Record<string, Buffer> = { gzip: gzipSync(Buffer.alloc(300_000_000, 'x')), br: brotliCompressSync(Buffer.alloc(300_000_000, 'x'), { params: { 1: 1 } }) };
  const server = httpServer((req, res) => { const kind = req.url!.slice(1); res.writeHead(200, { 'content-type': 'text/html', 'content-encoding': kind }); res.end(bodies[kind]); });
  const port = await listen(server);
  for (const kind of ['gzip', 'br']) {
    assert.equal((await fetchPage(`http://127.0.0.1:${port}/${kind}`, local(port))).html.length, 1_500_000);
    const before = process.cpuUsage();
    await sleep(600);
    const spent = process.cpuUsage(before);
    assert.ok((spent.user + spent.system) / 1000 < 150, `${kind} kept decompressing: ${(spent.user + spent.system) / 1000} ms of CPU`);
  }
  server.closeAllConnections(); server.close();
});

test('empty and unknown searches have their own daily ceiling', async () => {
  let geocoded = 0;
  const deps = makeDeps({ geocode: async () => { geocoded++; return { lat: 1, lon: 1, label: 'x' }; }, searchMaps: async () => ({ items: [], costUsd: 0.002 }) });
  await addUser(deps, 'a@x.com');
  const a = await signIn(buildApp(deps), deps, 'a@x.com');
  const statuses: number[] = [];
  for (let i = 0; i < 25; i++) statuses.push((await a('POST', '/api/search', { segment: 'nada' + i, region: 'lugar' + i })).status);
  assert.equal(statuses.filter((s) => s === 200).length, 20);
  assert.equal(statuses.at(-1), 429);
  assert.equal(geocoded, 20);
});

test('a provider timeout still counts toward the monthly money', async () => {
  const deps = makeDeps({ searchMaps: async () => { throw new DOMException('slow', 'TimeoutError'); } });
  await addUser(deps, 'a@x.com');
  const a = await signIn(buildApp(deps), deps, 'a@x.com');
  assert.equal((await a('POST', '/api/search', { segment: 'xaveco', region: 'Santana' })).status, 502);
  assert.equal((await deps.db.get<any>('SELECT SUM(cost_usd) AS usd FROM searches'))!.usd, 0.002);
  assert.equal((await a('GET', '/api/searches')).data.remaining, 5);
});

test('Google answering with the whole country or a state is an unknown place', async () => {
  for (const type of ['country', 'administrative_area_level_1']) {
    const body = { status: 'OK', results: [{ types: [type, 'political'], formatted_address: 'Brasil', geometry: { location: { lat: -14, lng: -51 } } }] };
    assert.equal(await geocoder({ GOOGLE_API_KEY: 'k' }, async () => new Response(JSON.stringify(body)))('asdfgh'), null, type);
  }
});

test('login codes are limited per address of origin and overall', async () => {
  const deps = makeDeps();
  const app = buildApp(deps);
  const ask = (email: string, ip: string) => client(app)('POST', '/api/login/code', { email }, { 'x-client-ip': ip });
  for (let i = 0; i < 30; i++) assert.equal((await ask(`n${i}@x.com`, '1.1.1.1')).status, 200);
  assert.equal((await ask('n30@x.com', '1.1.1.1')).status, 429);
  assert.equal((await ask('n31@x.com', '2.2.2.2')).status, 200);
  for (let i = 0; i < 1000; i++) await deps.db.run("INSERT INTO login_codes(email, code_hash, ip, sent_at, expires_at) VALUES (?, 'h', 'z', ?, 0)", `s${i}@x.com`, deps.now());
  assert.equal((await ask('outro@x.com', '3.3.3.3')).status, 429);
});

test('the app refuses to start when nobody could log in', () => {
  const full = { DATAFORSEO_LOGIN: 'a', DATAFORSEO_PASSWORD: 'b', PUBLIC_URL: 'c', ADMIN_EMAIL: 'd', SMTP_HOST: 'h', SMTP_USER: 'u', SMTP_PASSWORD: 'e', SMTP_FROM: 'f' };
  assert.deepEqual(missingSettings(full), []);
  assert.deepEqual(missingSettings({ ...full, SMTP_PASSWORD: '', ADMIN_EMAIL: '' }), ['ADMIN_EMAIL', 'SMTP_PASSWORD']);
  assert.deepEqual(missingSettings({ ...full, SMTP_HOST: '', SMTP_FROM: '', DEV: '1' }), []);
  assert.deepEqual(missingSettings({ ...full, SMTP_HOST: '', SMTP_USER: '', SMTP_PASSWORD: '', SMTP_FROM: '', BREVO_API_KEY: 'x', MAIL_FROM: 'a@b.com' }), []);
});

test('backup copies the live database, keeps it private and survives a leftover', () => {
  const dir = mkdtempSync(join(tmpdir(), 'saqueador-'));
  const dbPath = join(dir, 'saqueador.db');
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode = WAL; CREATE TABLE t(v); INSERT INTO t VALUES ('oi')");
  mkdirSync(join(dir, 'backups'));
  writeFileSync(join(dir, 'backups/.partial.db'), 'leftover from a killed run');
  const run = () => execFileSync('sh', [new URL('scripts/backup.sh', root).pathname], { env: { PATH: process.env.PATH, DB_PATH: dbPath, BACKUP_DIR: join(dir, 'backups'), NODE: process.execPath }, stdio: 'pipe' });
  run();
  run();
  const file = join(dir, 'backups', `saqueador-${execFileSync('date', ['+%F']).toString().trim()}.db`);
  assert.equal(new DatabaseSync(file).prepare('SELECT v FROM t').get()!.v, 'oi');
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(existsSync(join(dir, 'backups/.partial.db')), false);
});
