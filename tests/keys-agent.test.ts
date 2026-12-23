import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/routes.ts';
import { ensureAdmin } from '../src/admin.ts';
import { liveKeys } from '../src/keys-store.ts';
import { proposalWriter } from '../src/agent.ts';
import { addUser, makeDeps, signIn } from './helpers.ts';

const SECRET = 'a'.repeat(64);

async function setup(over: Parameters<typeof makeDeps>[0] = {}) {
  const inputs: any[] = [];
  const deps = makeDeps({
    secretKey: SECRET,
    readSite: async () => ({ url: 'https://a.com.br', html: '<title>Empresa A</title><h1>Bem-vindo</h1><p>Fazemos dedetização na zona norte.</p><script>segredo()</script>' }),
    writeProposal: async (input) => { inputs.push(input); return { weakness: 'título genérico', message: `Oi ${input.name}, vi o seu site.` }; },
    ...over,
  });
  await ensureAdmin(deps.db, 'chefe@x.com', deps.now());
  await addUser(deps, 'aluno@x.com');
  const app = buildApp(deps);
  return { deps, app, inputs, admin: await signIn(app, deps, 'chefe@x.com'), aluno: await signIn(app, deps, 'aluno@x.com') };
}

test('keys saved in the panel are encrypted, never sent back, and win over the installation', async () => {
  const { deps, admin, aluno } = await setup();
  const base = { GOOGLE_API_KEY: 'da-instalacao', PSI_API_KEY: 'psi-instalacao' };
  const live = liveKeys(deps.db, SECRET, base);
  assert.equal((await aluno('GET', '/api/admin/keys')).status, 403);
  assert.equal((await aluno('PUT', '/api/admin/keys', { name: 'GOOGLE_API_KEY', value: 'x' })).status, 403);
  assert.equal((await admin('PUT', '/api/admin/keys', { name: 'KEY_SECRET', value: 'x' })).status, 400);
  assert.equal((await admin('PUT', '/api/admin/keys', { name: 'GOOGLE_API_KEY', value: '  do-painel-9876  ' })).status, 200);

  await live.refresh();
  assert.equal(live.vars.GOOGLE_API_KEY, 'do-painel-9876');
  assert.equal(live.vars.PSI_API_KEY, 'psi-instalacao');
  const list = (await admin('GET', '/api/admin/keys')).data.keys;
  assert.deepEqual(list.find((k: any) => k.name === 'GOOGLE_API_KEY'), { name: 'GOOGLE_API_KEY', saved: true, hint: '9876' });
  assert.ok(!JSON.stringify(list).includes('do-painel'));
  const stored = await deps.db.get<{ value: Uint8Array }>("SELECT value FROM app_keys WHERE name = 'GOOGLE_API_KEY'");
  assert.ok(!Buffer.from(stored!.value).toString('utf8').includes('do-painel'));

  await admin('PUT', '/api/admin/keys', { name: 'GOOGLE_API_KEY', value: '' });
  await live.refresh();
  assert.equal(live.vars.GOOGLE_API_KEY, 'da-instalacao');
});

async function withCompany() {
  const s = await setup();
  const search = await s.aluno('POST', '/api/search', { segment: 'Dedetização', region: 'Santana' });
  const id = (await s.aluno('GET', `/api/searches/${search.data.searchId}`)).data.businesses[0].id as number;
  return { ...s, id };
}

test('a proposal needs to know what the student sells, then uses only what was verified', async () => {
  const { aluno, inputs, id } = await withCompany();
  assert.equal((await aluno('POST', `/api/businesses/${id}/proposal`)).status, 400);
  await aluno('PUT', '/api/offer', { service: 'sites', difference: 'Faço sites para dedetizadoras' });
  assert.equal((await aluno('GET', '/api/offer')).data.offer.difference, 'Faço sites para dedetizadoras');

  const res = await aluno('POST', `/api/businesses/${id}/proposal`);
  assert.equal(res.status, 200);
  assert.equal(res.data.weakness, 'título genérico');
  assert.equal(res.data.left, 99);
  assert.match(res.data.message, /^Oi Empresa A, vi o seu site\.\n\nSe não quiser receber mensagens, responda PARAR\.$/);
  assert.equal(inputs[0].offer, 'Serviço: Vender sites\nDiferencial: Faço sites para dedetizadoras');
  // A problem of the Google profile is not for someone who sells sites.
  assert.ok(!inputs[0].problems.includes('poucas avaliações'));
  assert.equal(inputs[0].site.title, 'Empresa A');
  assert.match(inputs[0].site.text, /dedetização na zona norte/);
  assert.ok(!inputs[0].site.text.includes('segredo'));
});

test('proposals stop at the monthly limit, a failed one is not counted, and only own companies', async () => {
  let broken = true;
  const s = await setup({ writeProposal: async () => { if (broken) throw new Error('fora do ar'); return { weakness: 'x', message: 'Oi' }; } });
  const { aluno, admin, deps, app } = s;
  const search = await aluno('POST', '/api/search', { segment: 'Dedetização', region: 'Santana' });
  const id = (await aluno('GET', `/api/searches/${search.data.searchId}`)).data.businesses[0].id;
  await aluno('PUT', '/api/offer', { service: 'sites', difference: 'Sites' });
  await admin('PUT', '/api/admin/settings', { monthly_proposals: 1 });
  assert.equal((await aluno('POST', `/api/businesses/${id}/proposal`)).status, 502);
  broken = false;
  assert.equal((await aluno('POST', `/api/businesses/${id}/proposal`)).status, 200);
  assert.equal((await aluno('POST', `/api/businesses/${id}/proposal`)).status, 429);

  await addUser(deps, 'b@x.com');
  deps.clock.time += 61_000;
  const b = await signIn(app, deps, 'b@x.com');
  await b('PUT', '/api/offer', { service: 'sites', difference: 'Sites' });
  assert.equal((await b('POST', `/api/businesses/${id}/proposal`)).status, 404);
});

test('without an AI key the agent says so', async () => {
  const s = await setup({ writeProposal: undefined });
  const search = await s.aluno('POST', '/api/search', { segment: 'x1', region: 'Santana' });
  const id = (await s.aluno('GET', `/api/searches/${search.data.searchId}`)).data.businesses[0].id;
  await s.aluno('PUT', '/api/offer', { service: 'sites', difference: 'Sites' });
  assert.equal((await s.aluno('POST', `/api/businesses/${id}/proposal`)).status, 503);
});

test('the writer asks Claude Haiku for JSON and refuses a cut-off or declined answer', async () => {
  const requests: any[] = [];
  let reply: any = { stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '', signature: 's' }, { type: 'text', text: '{"weakness":"sem título","message":"Oi!"}' }] };
  const request = (async (url: any, init: any) => {
    requests.push({ url: String(url), body: JSON.parse(init.body), headers: Object.fromEntries(new Headers(init.headers)) });
    return new Response(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', model: 'claude-haiku-5-5', usage: { input_tokens: 1, output_tokens: 1 }, ...reply }), { headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  const vars: Record<string, string | undefined> = {};
  const write = proposalWriter(vars, request);
  const input = { name: 'A', category: undefined, offer: 'Sites', problems: [], site: null };
  await assert.rejects(write(input), { status: 503 });
  vars.ANTHROPIC_API_KEY = 'sk-test';
  assert.deepEqual(await write(input), { weakness: 'sem título', message: 'Oi!' });
  assert.equal(requests[0].headers.authorization, 'Bearer sk-test');
  assert.equal(requests[0].body.model, 'claude-haiku-5-5');
  assert.equal(requests[0].body.output_config.format.type, 'json_schema');
  reply = { stop_reason: 'refusal', content: [] };
  await assert.rejects(write(input));
  reply = { stop_reason: 'max_tokens', content: [{ type: 'text', text: '{"weakness":"a' }] };
  await assert.rejects(write(input));
});

test('OpenAI writes when it is the only key or the chosen one, and a bad answer is refused', async () => {
  const requests: any[] = [];
  let reply: any = { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: '{"weakness":"w","message":"Da OpenAI"}', annotations: [] }] }] };
  const request = (async (url: any, init: any) => {
    const openai = String(url).includes('openai.com');
    requests.push({ url: String(url), body: JSON.parse(init.body), auth: new Headers(init.headers).get('authorization') });
    const body = openai ? { id: 'r', object: 'response', ...reply }
      : { id: 'm', type: 'message', role: 'assistant', model: 'm', stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: 'text', text: '{"weakness":"w","message":"Da Anthropic"}' }] };
    return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  const vars: Record<string, string | undefined> = { OPENAI_API_KEY: 'sk-oai' };
  const write = proposalWriter(vars, request);
  const input = { name: 'A', category: undefined, offer: 'Sites', problems: [], site: null };

  assert.equal((await write(input)).message, 'Da OpenAI');
  assert.equal(requests[0].auth, 'Bearer sk-oai');
  assert.equal(requests[0].body.model, 'gpt-6-luna');
  assert.equal(requests[0].body.text.format.type, 'json_schema');
  assert.equal(requests[0].body.store, false);

  vars.ANTHROPIC_API_KEY = 'sk-ant';
  assert.equal((await write(input)).message, 'Da Anthropic');
  assert.equal((await write(input, 'openai')).message, 'Da OpenAI');
  delete vars.OPENAI_API_KEY;
  assert.equal((await write(input, 'openai')).message, 'Da Anthropic');

  vars.OPENAI_API_KEY = 'sk-oai';
  reply = { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, output: [] };
  await assert.rejects(write(input, 'openai'));
  reply = { status: 'completed', output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'não' }] }] };
  await assert.rejects(write(input, 'openai'));
});

test('the captain chooses which AI writes', async () => {
  const chosen: any[] = [];
  const s = await setup({ writeProposal: async (_input, prefer) => { chosen.push(prefer); return { weakness: 'w', message: 'Oi' }; } });
  const search = await s.aluno('POST', '/api/search', { segment: 'x2', region: 'Santana' });
  const id = (await s.aluno('GET', `/api/searches/${search.data.searchId}`)).data.businesses[0].id;
  await s.aluno('PUT', '/api/offer', { service: 'sites', difference: 'Sites' });
  await s.aluno('POST', `/api/businesses/${id}/proposal`);
  await s.admin('PUT', '/api/admin/settings', { ai_openai: 1 });
  assert.equal((await s.admin('GET', '/api/admin/summary')).data.aiOpenai, 1);
  await s.aluno('POST', `/api/businesses/${id}/proposal`);
  assert.deepEqual(chosen, ['anthropic', 'openai']);
});
