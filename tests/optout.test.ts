import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/routes.ts';
import { saysNo } from '../src/whatsapp/flow.ts';
import { MODELS } from '../public/models.js';
import { addUser, makeDeps, signIn } from './helpers.ts';

test('every ready first message tells the company how to stop', async () => {
  const base = makeDeps();
  await addUser(base, 'a@x.com');
  const a = await signIn(buildApp(base), base, 'a@x.com');
  const firsts = [(await a('GET', '/api/templates')).data.whatsapp, ...Object.values(MODELS).map((m: any) => m.first)];
  for (const text of firsts) assert.match(text, /\n\nSe não quiser receber mensagens, responda PARAR\.$/);
  assert.equal(saysNo('PARAR'), true);
});
