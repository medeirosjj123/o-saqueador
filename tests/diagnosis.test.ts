import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diagnose, siteSignals } from '../src/diagnosis.ts';
import { onPage, seoAnalyzer } from '../src/seo.ts';
import { parseMaps } from '../src/search/dataforseo.ts';
import { buildApp } from '../src/routes.ts';
import { addUser, makeDeps, signIn } from './helpers.ts';

const page = (body: string, head = '') => `<html><head><title>x</title>${head}</head><body>${body}${'<p>conteúdo da empresa</p>'.repeat(30)}</body></html>`;

test('keeps what Google already told us', () => {
  const { items } = parseMaps({ cost: 0.002, tasks: [{ status_code: 20000, result: [{ items: [{
    type: 'maps_search', title: 'A', place_id: '1', category: 'Dedetizadora', main_image: 'https://lh3.googleusercontent.com/x',
    is_claimed: false, total_photos: 2, work_hours: null, rating: { value: 3.8, votes_count: 4 },
  }] }] }] });
  assert.deepEqual(items[0]!.extra, { category: 'Dedetizadora', photo: 'https://lh3.googleusercontent.com/x', claimed: false, photos: 2, hours: false });
});

test('reads what the site has and lacks', () => {
  const bare = siteSignals(page('oi'), 'http://a.com.br/');
  assert.deepEqual(bare, { mobile: false, https: false, pixel: false, analytics: false, whatsapp: false });
  const full = siteSignals(page('<a href="https://wa.me/5511999999999">zap</a>',
    '<meta name="viewport" content="width=device-width"><script src="https://connect.facebook.net/en_US/fbevents.js"></script><script src="https://www.googletagmanager.com/gtag/js?id=G-1"></script>'), 'https://a.com.br/');
  assert.deepEqual(full, { mobile: true, https: true, pixel: true, analytics: true, whatsapp: true });
});

test('with Tag Manager we cannot say the Pixel is missing', () => {
  const signals = siteSignals(page('', '<script src="https://www.googletagmanager.com/gtm.js?id=GTM-ABC"></script>'), 'https://a.com.br/');
  assert.deepEqual([signals!.pixel, signals!.analytics], [null, null]);
});

test('an empty shell says nothing about the site', () => {
  assert.equal(siteSignals('<html></html>', 'https://a.com.br/'), null);
});

test('names the problems, says how hot the company is and writes the opening', () => {
  const hot = diagnose({ website: null, rating: 3.8, votes: 4, extra: { claimed: false, photos: 2, hours: false }, signals: null });
  assert.deepEqual(hot.problems, ['sem site', 'perfil do Google sem dono', 'poucas avaliações', 'nota baixa', 'poucas fotos', 'sem horário no Google']);
  assert.equal(hot.heat, 'quente');
  assert.equal(hot.pitch, 'vi que vocês ainda não têm um site');
  const fine = diagnose({ website: 'https://a.com.br', rating: 4.9, votes: 200, extra: { claimed: true, photos: 30, hours: true }, signals: null });
  assert.deepEqual([fine.problems, fine.heat, fine.pitch], [[], null, 'vi uma oportunidade para trazer mais clientes para vocês']);
});

test('a search saved before these fields existed invents nothing', () => {
  const old = diagnose({ website: 'https://a.com.br', rating: null, votes: null, extra: null, signals: null });
  assert.deepEqual(old.problems, ['poucas avaliações']);
});

test('reads title, description and headings', () => {
  const report = onPage('<title> Dedetização &amp; Cia </title><meta content="Fazemos tudo" name="description"><h1><span>Pragas</span> nunca mais</h1><h2>Baratas</h2><h2>Ratos</h2><script>"<h1>não</h1>"</script>');
  assert.deepEqual(report, { title: 'Dedetização & Cia', description: 'Fazemos tudo', h1: ['Pragas nunca mais'], h2: ['Baratas', 'Ratos'] });
});

test('the analysis survives PageSpeed being down', async () => {
  const analyze = seoAnalyzer({ PSI_API_KEY: 'k' }, {
    readPage: async (url) => ({ url, html: '<title>T</title>' }),
    fetch: async () => new Response('{}', { status: 500 }),
  });
  const report = await analyze('https://a.com.br');
  assert.deepEqual([report.page?.title, report.speed], ['T', null]);
});

test('PageSpeed scores come as 0 to 100', async () => {
  let asked = '';
  const analyze = seoAnalyzer({ PSI_API_KEY: 'k' }, {
    readPage: async () => { throw new Error('down'); },
    fetch: async (url) => {
      asked = String(url);
      return Response.json({ lighthouseResult: { categories: { performance: { score: 0.42 }, seo: { score: 0.8 } }, audits: { 'largest-contentful-paint': { displayValue: '6,1 s' } } } });
    },
  });
  const report = await analyze('https://a.com.br');
  assert.deepEqual(report, { page: null, speed: { performance: 42, seo: 80, loading: '6,1 s' } });
  assert.match(asked, /strategy=mobile/);
});

async function setup() {
  let analyses = 0;
  const base = makeDeps({
    searchMaps: async () => ({ costUsd: 0.002, items: [
      { name: 'Sem Site', phone: '+5511900000001', rating: 3, votes: 2, extra: { claimed: false } },
      { name: 'Com Site', phone: '+5511900000002', website: 'https://a.com.br', rating: 5, votes: 90 },
    ] }),
    enrich: async () => ({ status: 'ok', signals: { mobile: false, https: true, pixel: false, analytics: null, whatsapp: true } }),
    seo: async () => { analyses++; return { page: { title: 'T', description: '', h1: [], h2: [] }, speed: { performance: 42, seo: 80, loading: '6 s' } }; },
  });
  await addUser(base, 'a@x.com');
  const app = buildApp(base);
  const a = await signIn(app, base, 'a@x.com');
  const { data } = await a('POST', '/api/search', { segment: 'xaveco', region: 'Santana' });
  const list = async () => (await a('GET', `/api/searches/${data.searchId}`)).data.businesses;
  return { a, app, base, list, analyses: () => analyses };
}

test('the list comes with the diagnosis, and the site visit adds to it', async () => {
  const { a, list } = await setup();
  const [bare, site] = await list();
  assert.ok(bare.problems.includes('sem site'));
  assert.equal(bare.heat, 'quente');
  assert.deepEqual(site.problems, []);
  const visited = (await a('POST', `/api/businesses/${site.id}/enrich`)).data;
  assert.deepEqual(visited.problems, ['ruim no celular', 'sem Pixel do Meta']);
  assert.equal(visited.pitch, 'vi que o site de vocês não se ajusta bem ao celular');
});

test('SEO runs once per company and only for your own search', async () => {
  const { a, app, base, list, analyses } = await setup();
  const [bare, site] = await list();
  const first = await a('POST', `/api/businesses/${site.id}/seo`);
  assert.equal(first.data.speed.performance, 42);
  await a('POST', `/api/businesses/${site.id}/seo`);
  assert.equal(analyses(), 1);
  assert.equal((await a('POST', `/api/businesses/${bare.id}/seo`)).status, 400);
  await addUser(base, 'b@x.com');
  const b = await signIn(app, base, 'b@x.com');
  assert.equal((await b('POST', `/api/businesses/${site.id}/seo`)).status, 404);
});
