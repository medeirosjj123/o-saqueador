import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findCnpj, findSince, pickPages } from '../src/xray.ts';
import { buildApp } from '../src/routes.ts';
import { addUser, makeDeps, signIn } from './helpers.ts';

test('internal pages about the company are picked, never other sites', () => {
  const html = '<a href="/blog">Blog</a><a href="/quem-somos">Quem somos</a><a href="https://outro.com/sobre">Sobre</a><a href="servicos.html">Nossos Serviços</a><a href="/contato">Contato</a><a href="/sobre#x">Sobre</a>';
  assert.deepEqual(pickPages(html, 'https://a.com.br/'), ['https://a.com.br/quem-somos', 'https://a.com.br/servicos.html']);
});

test('how long the company says it exists', () => {
  assert.equal(findCnpj('CNPJ: 12.345.678/0001-90 - todos os direitos'), '12345678000190');
  assert.equal(findCnpj('pedido 12345678000190'), null);
  assert.equal(findSince('Cuidando da sua casa desde 2008.', 2026), 2008);
  assert.equal(findSince('Empresa fundada em 1995', 2026), 1995);
  assert.equal(findSince('desde 2090', 2026), null);
});

async function setup() {
  const inputs: any[] = [];
  const asked: string[] = [];
  const deps = makeDeps({
    readSite: async (url) => ({
      url,
      html: url.endsWith('/sobre') ? '<p>Desde 2008 no mercado. CNPJ 12.345.678/0001-90</p>'
        : '<title>Empresa A</title><h1>Dedetização</h1><a href="/sobre">Sobre nós</a><a href="https://instagram.com/empresa.a">ig</a>',
    }),
    lookup: (async (url: any) => {
      asked.push(String(url));
      if (String(url).includes('brasilapi')) return Response.json({ data_inicio_atividade: '2009-03-10' });
      if (String(url).includes('rdap')) return Response.json({ events: [{ eventAction: 'registration', eventDate: '2010-01-05T00:00:00Z' }] });
      return new Response('<meta property="og:description" content="1.200 Followers, 10 Following, 80 Posts - Empresa A">');
    }) as typeof fetch,
    writeProposal: async (input) => { inputs.push(input); return { summary: 'Faz dedetização.', weakness: 'w', message: 'Oi' }; },
  });
  await addUser(deps, 'a@x.com');
  await addUser(deps, 'b@x.com');
  const a = await signIn(buildApp(deps), deps, 'a@x.com');
  const search = await a('POST', '/api/search', { segment: 'Dedetização', region: 'Santana' });
  const id = (await a('GET', `/api/searches/${search.data.searchId}`)).data.businesses[0].id;
  await a('PUT', '/api/offer', { service: 'sites', difference: '7 dias' });
  return { deps, a, id, inputs, asked };
}

test('each step brings what it found, once, and the proposal is written with it', async () => {
  const { a, id, inputs, asked } = await setup();
  assert.equal((await a('GET', `/api/businesses/${id}/proposal`)).data.answer, null);
  const site = (await a('POST', `/api/businesses/${id}/xray/site`)).data;
  assert.equal(site.pages, 2);
  const age = (await a('POST', `/api/businesses/${id}/xray/age`)).data;
  assert.deepEqual(age.facts, ['O site diz que atua desde 2008', 'CNPJ aberto em 2009', 'Endereço do site registrado em 2010']);
  const insta = (await a('POST', `/api/businesses/${id}/xray/instagram`)).data;
  assert.deepEqual([insta.handle, insta.description], ['empresa.a', '1.200 Followers, 10 Following, 80 Posts - Empresa A']);
  const calls = asked.length;
  await a('POST', `/api/businesses/${id}/xray/age`);
  assert.equal(asked.length, calls);

  const answer = (await a('POST', `/api/businesses/${id}/proposal`)).data;
  assert.equal(answer.summary, 'Faz dedetização.');
  assert.match(inputs[0].site.text, /Desde 2008 no mercado/);
  assert.deepEqual(inputs[0].facts, age.facts);
  assert.match(inputs[0].instagram, /@empresa\.a: 1\.200 Followers/);
  assert.equal((await a('GET', `/api/businesses/${id}/proposal`)).data.answer.message, answer.message);
});

test('another student cannot look into a company that is not theirs', async () => {
  const { deps, id } = await setup();
  const b = await signIn(buildApp(deps), deps, 'b@x.com');
  assert.equal((await b('POST', `/api/businesses/${id}/xray/site`)).status, 404);
  assert.equal((await b('GET', `/api/businesses/${id}/proposal`)).status, 404);
});

test("a slow site, as measured by Google, is one of the facts the agent gets", async () => {
  const { deps, a, id, inputs } = await setup();
  await deps.db.run('UPDATE businesses SET seo = ? WHERE id = ?', JSON.stringify({ page: null, speed: { performance: 55, seo: 100, loading: '' } }), id);
  await a('POST', `/api/businesses/${id}/proposal`);
  assert.ok(inputs[0].problems.includes('site lento no celular: nota 55 de 100 no teste do Google'));
});

test('a long page keeps its end, where the address and the company data usually are', async () => {
  const inputs: any[] = [];
  const long = makeDeps({ readSite: async (url) => ({ url, html: `<p>Começo ${'x '.repeat(5000)}Rodapé: atendemos Santana</p>` }), writeProposal: async (input) => { inputs.push(input); return { weakness: 'w', message: 'Oi' }; } });
  await addUser(long, 'c@x.com');
  const c = await signIn(buildApp(long), long, 'c@x.com');
  const search = await c('POST', '/api/search', { segment: 'Dedetização', region: 'Santana' });
  const other = (await c('GET', `/api/searches/${search.data.searchId}`)).data.businesses[0].id;
  await c('PUT', '/api/offer', { service: 'sites', difference: '7 dias' });
  await c('POST', `/api/businesses/${other}/xray/site`);
  await c('POST', `/api/businesses/${other}/proposal`);
  assert.match(inputs.at(-1).site.text, /Começo/);
  assert.match(inputs.at(-1).site.text, /atendemos Santana/);
});
