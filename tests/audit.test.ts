import { test } from 'node:test';
import assert from 'node:assert/strict';
import { grade, plan, planText, readPlan, tally } from '../public/grade.js';
import { buildApp } from '../src/routes.ts';
import { addUser, makeDeps, signIn } from './helpers.ts';

const page = { https: true, viewport: true, title: 'T', description: 'd', h1: 1, noindex: false, canonical: true, schema: true, images: 4, noAlt: 0, og: { title: 'x', description: 'y', image: true } };
const speed = { performance: 95, seo: 100, lcp: 2000, cls: 0.05, bytes: 1_000_000, heavy: [], film: [] };
const links = (internal: number, external: number) => ({ checked: 20, internal: Array(internal).fill({ url: 'a', why: '404' }), external: Array(external).fill({ url: 'b', why: '404' }) });
const audit = { page, robots: true, blocked: false, sitemap: true, links: links(0, 0) };
const level = (items: any[], id: string) => items.find((i) => i.id === id)?.level;

test('speed, weight and links follow the agreed limits', () => {
  const at = (s: object, l = links(0, 0)) => grade({ ...audit, links: l }, { ...speed, ...s });
  for (const [field, good, warn, bad, id] of [['lcp', 2500, 4000, 4001, 'lcp'], ['bytes', 2 * 1024 ** 2, 4 * 1024 ** 2, 8 * 1024 ** 2, 'weight'], ['cls', 0.1, 0.25, 0.26, 'cls'], ['performance', 90, 50, 49, 'speed']] as const) {
    assert.deepEqual([good, warn, bad].map((value) => level(at({ [field]: value }), id)), ['good', 'warn', 'bad'], id);
  }
  assert.deepEqual([0, 1, 5, 6].map((n) => level(at({}, links(n, 0)), 'links-in')), ['good', 'warn', 'warn', 'bad']);
  assert.deepEqual([0, 1, 5, 6].map((n) => level(at({}, links(0, n)), 'links-out')), ['good', 'warn', 'warn', 'bad']);
});

test('what was not measured is left out, and the worst comes first', () => {
  const items = grade({ ...audit, page: { ...page, https: false, description: '' }, robots: null, sitemap: false }, null);
  assert.equal(level(items, 'lcp'), undefined);
  assert.equal(level(items, 'robots'), undefined);
  assert.equal(items[0]!.id, 'https');
  assert.deepEqual([level(items, 'https'), level(items, 'sitemap'), level(items, 'description')], ['bad', 'warn', 'warn']);
  assert.deepEqual(tally(items), { bad: 1, warn: 2, good: items.length - 3 });
  assert.deepEqual(plan(items).map((step) => step.when), ['Semana 1', 'Semanas 2 e 3', 'Semana 4']);
});

test('the audit reads robots and sitemap and finds the links that no longer exist', async () => {
  const gone = (status: number) => Object.assign(new Error(`status ${status}`), { status });
  const asked: string[] = [];
  const deps = makeDeps({
    readSite: async (url) => {
      asked.push(url);
      if (url.endsWith('/robots.txt')) return { url, html: 'User-agent: *\nDisallow: /\n' };
      if (url.endsWith('/sitemap.xml') || url.includes('velho') || url.includes('cdn-cgi')) throw gone(404);
      if (url.includes('bloqueia')) throw gone(403);
      if (url.includes('sumiu.example')) throw Object.assign(new Error('getaddrinfo'), { code: 'ENOTFOUND' });
      return {
        url,
        html: '<meta name="viewport"><title>Empresa</title><h1>a</h1><img src="a.jpg"><img src="b.jpg" alt="b">'
          + '<a href="/velho">v</a><a href="/ok">o</a><a href="https://sumiu.example/x">s</a><a href="https://bloqueia.com">b</a><a href="mailto:a@b.com">m</a><a href="#topo">t</a><a href="/cdn-cgi/l/email-protection">e</a>',
      };
    },
  });
  await addUser(deps, 'a@x.com');
  const a = await signIn(buildApp(deps), deps, 'a@x.com');
  const search = await a('POST', '/api/search', { segment: 'Dedetização', region: 'Santana' });
  const id = (await a('GET', `/api/searches/${search.data.searchId}`)).data.businesses[0].id;
  const found = (await a('POST', `/api/businesses/${id}/audit`)).data;
  assert.deepEqual([found.blocked, found.robots, found.sitemap], [true, true, false]);
  assert.deepEqual(found.links.internal.map((l: any) => [new URL(l.url).pathname, l.why]), [['/velho', '404']]);
  assert.deepEqual(found.links.external.map((l: any) => l.why), ['o endereço não existe']);
  assert.deepEqual([found.page.images, found.page.noAlt, found.page.canonical, found.page.og.image], [2, 1, false, false]);
  const before = asked.length;
  await a('POST', `/api/businesses/${id}/audit`);
  assert.equal(asked.length, before);
});

test('the plan can be rewritten as text, one step per line', () => {
  const steps = plan(grade(audit, speed));
  assert.deepEqual(readPlan(planText(steps)), steps);
  assert.deepEqual(readPlan('Dia 1: trocar as fotos: todas\n\nsem prazo'), [{ when: 'Dia 1', what: 'trocar as fotos: todas' }, { when: '', what: 'sem prazo' }]);
});
