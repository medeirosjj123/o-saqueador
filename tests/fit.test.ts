import { test } from 'node:test';
import assert from 'node:assert/strict';
import { solves } from '../public/fit.js';
import { buildApp } from '../src/routes.ts';
import { addUser, makeDeps, signIn } from './helpers.ts';

const maps = ['poucas avaliações', 'perfil do Google sem dono', 'nota baixa', 'poucas fotos', 'sem horário no Google',
  'Aparece em 8º de 88 no Google Maps nesta busca', 'Tem 75 avaliações; os 3 primeiros têm em média 486', 'Ainda não tem avaliações; o primeiro tem 30', 'Nota 4,1, contra 4,8 dos 3 primeiros'];
const site = ['sem site', 'ruim no celular', 'site abre sem HTTPS', 'sem Pixel do Meta', 'sem Google Analytics', 'site sem botão de WhatsApp',
  'site lento no celular: nota 55 de 100 no teste do Google', 'Não tem site; 2 dos 3 primeiros têm'];

test('each service only takes the problems it solves', () => {
  assert.deepEqual(maps.filter((p) => solves('sites', p)), []);
  assert.deepEqual(site.filter((p) => !solves('sites', p)), ['sem Pixel do Meta', 'sem Google Analytics']);
  assert.deepEqual(maps.filter((p) => solves('gmn', p)), maps);
  assert.deepEqual(site.filter((p) => solves('gmn', p)), []);
  assert.deepEqual([...maps, ...site].filter((p) => solves('chatbot', p)), ['site sem botão de WhatsApp']);
  assert.deepEqual([...maps, ...site].filter((p) => solves('crm', p)), []);
  assert.equal([...maps, ...site].filter((p) => solves('outro', p)).length, maps.length + site.length);
});

test('the agent never receives a Maps problem from someone who sells sites', async () => {
  const inputs: any[] = [];
  const deps = makeDeps({ writeProposal: async (input) => { inputs.push(input); return { weakness: 'w', message: 'Oi' }; } });
  await addUser(deps, 'a@x.com');
  const a = await signIn(buildApp(deps), deps, 'a@x.com');
  const search = await a('POST', '/api/search', { segment: 'Dedetização', region: 'Santana' });
  const id = (await a('GET', `/api/searches/${search.data.searchId}`)).data.businesses[0].id;
  await a('PUT', '/api/offer', { service: 'sites', difference: '7 dias' });
  await a('POST', `/api/businesses/${id}/proposal`);
  await a('PUT', '/api/offer', { service: 'gmn', difference: '7 dias' });
  await a('POST', `/api/businesses/${id}/proposal`);
  assert.ok(!inputs[0].problems.includes('poucas avaliações'));
  assert.ok(inputs[1].problems.includes('poucas avaliações'));
});

test('tracking tags only count for someone who says they install them', () => {
  for (const tag of ['sem Pixel do Meta', 'sem Google Analytics']) {
    assert.equal(solves('sites', tag, []), false);
    assert.equal(solves('sites', tag, ['Instalo o Pixel do Meta e o Google Analytics']), true);
  }
});
