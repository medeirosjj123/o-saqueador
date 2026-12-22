import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { gzipSync } from 'node:zlib';
import { extractContacts } from '../src/enrich/extract.ts';
import { fetchPage } from '../src/enrich/fetch-site.ts';
import { siteEnricher } from '../src/enrich/enrich.ts';
import { buildApp } from '../src/routes.ts';
import { addUser, makeDeps, signIn } from './helpers.ts';

const hits: string[] = [];
const server = createServer((req, res) => {
  hits.push(req.url!);
  const html = (body: string, headers = {}) => { res.writeHead(200, { 'content-type': 'text/html', ...headers }); res.end(body); };
  if (req.url === '/') return html('<a href="/contato">Contato</a><a href="/fale-conosco">Fale</a><a href="/contact">C</a><a href="/contato-2">D</a><a href="https://instagram.com/loja">ig</a>');
  if (req.url === '/many') return html('<a href="/contato-1">a</a><a href="/contato-2">b</a><a href="/contato-3">c</a><a href="/contato-4">d</a>');
  if (req.url === '/contato') return html('<a href="mailto:contato@loja.com.br">email</a> <a href="https://wa.me/5511988887777">zap</a>');
  if (req.url === '/gzip') return html(gzipSync('comprimido ok') as any, { 'content-encoding': 'gzip' });
  if (req.url === '/big') return html('x'.repeat(3_000_000));
  if (req.url === '/inside') { res.writeHead(302, { location: 'http://10.0.0.1/' }); return res.end(); }
  if (req.url === '/slow') return;
  if (req.url === '/bin') { res.writeHead(200, { 'content-type': 'application/pdf' }); return res.end('%PDF'); }
  res.writeHead(404); res.end();
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
const port = (server.address() as any).port;
const base = `http://127.0.0.1:${port}`;
const local = { allow: (ip: string) => ip === '127.0.0.1', ports: [port] };
after(() => { server.closeAllConnections(); server.close(); });

test('finds mailto, text e-mails, WhatsApp links and Instagram', () => {
  const found = extractContacts(`
    <img src="logo@2x.png"> exemplo@exemplo.com.br a1b2@sentry.io seu@email.com
    <p>Escreva: Vendas@Loja.com.br.</p><a href="https://api.whatsapp.com/send?phone=5511977776666&amp;text=oi">w</a>
    <a href="https://www.instagram.com/p/abc/">post</a><a href="https://instagram.com/reel/x">r</a><a href="https://www.instagram.com/share">s</a>
    <a href="https://www.instagram.com/Loja.Oficial/?hl=pt">ig</a><a href="/contato">Contato</a><a href="https://outro.com/contato">x</a>
  `, 'https://loja.com.br/');
  assert.equal(found.email, 'vendas@loja.com.br');
  assert.equal(found.whatsapp, '5511977776666');
  assert.equal(found.instagram, 'loja.oficial');
  assert.deepEqual(found.contactLinks, ['https://loja.com.br/contato']);
});

test('ignores placeholders and image names, and prefers the site domain', () => {
  assert.equal(extractContacts('foto@2x.webp exemplo@gmail.com', 'https://a.com/').email, undefined);
  assert.equal(extractContacts('agencia@criador.com oi@loja.com.br', 'https://www.loja.com.br/').email, 'oi@loja.com.br');
});

test('pages over 1.5 MB are cut, gzip is read, non-HTML is empty', async () => {
  assert.equal((await fetchPage(base + '/big', local)).html.length, 1_500_000);
  assert.equal((await fetchPage(base + '/gzip', local)).html, 'comprimido ok');
  assert.equal((await fetchPage(base + '/bin', local)).html, '');
});

test('redirect to an internal address fails', async () => {
  await assert.rejects(fetchPage(base + '/inside', local), /blocked/);
});

test('gives up after the time limit', async () => {
  await assert.rejects(fetchPage(base + '/slow', { ...local, timeoutMs: 200 }), /time/);
});

test('merges the contact page and stops once everything is found', async () => {
  hits.length = 0;
  const result = await siteEnricher({ fetchOptions: local })(base + '/');
  assert.deepEqual(result, { status: 'ok', email: 'contato@loja.com.br', whatsapp: '5511988887777', instagram: 'loja' });
  assert.equal(hits.length, 2);
});

test('reads at most 3 pages', async () => {
  hits.length = 0;
  await siteEnricher({ fetchOptions: local })(base + '/many');
  assert.equal(hits.length, 3);
});

test('a site that fails, or points inside the network, is marked failed', async () => {
  for (const url of [base + '/nada', 'http://10.0.0.1/']) assert.deepEqual(await siteEnricher({ fetchOptions: local })(url), { status: 'failed' }, url);
});

test('enrich route stores contacts, runs once and keeps the Maps data on failure', async () => {
  let calls = 0;
  const deps = makeDeps({ enrich: async () => { calls++; return { status: 'ok', email: 'oi@a.com.br', whatsapp: '5511911112222' }; } });
  await addUser(deps, 'a@x.com');
  await addUser(deps, 'b@x.com');
  const app = buildApp(deps);
  const a = await signIn(app, deps, 'a@x.com');
  const { data } = await a('POST', '/api/search', { segment: 'xaveco', region: 'Santana' });
  const id = (await a('GET', `/api/searches/${data.searchId}`)).data.businesses[0].id;
  const [one, two] = await Promise.all([a('POST', `/api/businesses/${id}/enrich`), a('POST', `/api/businesses/${id}/enrich`)]);
  await a('POST', `/api/businesses/${id}/enrich`);
  assert.equal(calls, 1);
  assert.deepEqual([one.data.email, two.data.enrich_status], ['oi@a.com.br', 'ok']);
  assert.equal(one.data.whatsapp, '5511999990000', 'the Maps mobile stays');
  const b = await signIn(app, deps, 'b@x.com');
  assert.equal((await b('POST', `/api/businesses/${id}/enrich`)).status, 404);
});
