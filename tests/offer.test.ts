import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanOffer, describeOffer, readOffer, SERVICES } from '../public/offer.js';
import { buildApp } from '../src/routes.ts';
import { addUser, makeDeps, signIn } from './helpers.ts';

test('the five services, each with its own suggestions', () => {
  assert.deepEqual(SERVICES.map((s) => s.name), ['Vender sites', 'Google Meu Negócio', 'Automação de chatbot', 'CRM', 'Outro']);
  assert.ok(SERVICES.slice(0, 4).every((s) => s.points.length >= 4));
});

test('an answer needs a service and something about it', () => {
  assert.equal(cleanOffer({ service: 'foguete', difference: 'x' }), null);
  assert.equal(cleanOffer({ service: 'sites' }), null);
  assert.equal(cleanOffer({ service: 'outro', difference: 'faço de tudo' }), null);
  const clean = cleanOffer({ service: 'sites', points: [SERVICES[0].points[0], 'inventado', 7], difference: '  Entrego em 7 dias  ', proof: 'x'.repeat(900), other: 'ignorado' })!;
  assert.deepEqual([clean.points, clean.difference, clean.proof.length, clean.other], [[SERVICES[0].points[0]], 'Entrego em 7 dias', 300, '']);
});

test('what the agent reads says the service and only what was filled', () => {
  const text = describeOffer(cleanOffer({ service: 'sites', points: SERVICES[0].points.slice(0, 2), difference: 'Entrego em 7 dias', next: 'um diagnóstico grátis' })!);
  assert.match(text, /^Serviço: Vender sites\nO que faz: .+; .+\nDiferencial: Entrego em 7 dias\nOferta para começar: um diagnóstico grátis$/);
  assert.equal(describeOffer(cleanOffer({ service: 'outro', other: 'Fotografia', difference: 'Fotos no local' })!), 'Serviço: Fotografia\nDiferencial: Fotos no local');
});

test('what was written before the questions existed is kept', () => {
  assert.deepEqual(readOffer('Faço sites'), { service: 'outro', other: 'Meu serviço', points: [], difference: 'Faço sites', proof: '', next: '' });
  assert.equal(readOffer(''), null);
});

test('the answers are saved, returned and handed to the agent', async () => {
  const inputs: any[] = [];
  const deps = makeDeps({ writeProposal: async (input) => { inputs.push(input); return { weakness: 'w', message: 'Oi' }; } });
  await addUser(deps, 'a@x.com');
  const a = await signIn(buildApp(deps), deps, 'a@x.com');
  assert.equal((await a('GET', '/api/offer')).data.offer, null);
  assert.equal((await a('PUT', '/api/offer', { service: 'crm' })).status, 400);
  assert.equal((await a('PUT', '/api/offer', { service: 'crm', difference: 'Simples de usar' })).status, 200);
  assert.equal((await a('GET', '/api/offer')).data.offer.service, 'crm');
  const search = await a('POST', '/api/search', { segment: 'Padaria', region: 'Lapa' });
  const id = (await a('GET', `/api/searches/${search.data.searchId}`)).data.businesses[0].id;
  await a('POST', `/api/businesses/${id}/proposal`);
  assert.equal(inputs[0].offer, 'Serviço: CRM\nDiferencial: Simples de usar');
});
