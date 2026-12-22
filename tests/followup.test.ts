import { test } from 'node:test';
import assert from 'node:assert/strict';
import { whatsappService, type Connector, type Events } from '../src/whatsapp/service.ts';
import { buildApp } from '../src/routes.ts';
import { addUser, makeDeps, signIn } from './helpers.ts';

const settle = () => new Promise((r) => setTimeout(r, 30));
const DAY = 24 * 3600_000;
const ME = '5511955555555';
const FLOW = { followOn: true, follow1: 'Oi de novo, {empresa}!', days1: 2, follow2: 'Último recado, {empresa}.', days2: 5, autoOn: false, autoReply: '' };

async function setup({ jid = (number: string) => `${number}@s.whatsapp.net` } = {}) {
  const phones = ['+5511900000001', '+5511900000002'];
  const base = makeDeps({ searchMaps: async () => ({ items: phones.map((phone, i) => ({ name: `Empresa ${i + 1}`, phone })), costUsd: 0.002 }) });
  const sent: { jid: string; text: string }[] = [];
  let events!: Events;
  const connector: Connector = {
    async open(_email, on) {
      events = on;
      return { find: async (n) => jid(n), send: async (to, text) => void sent.push({ jid: to, text }), logout: async () => {}, end: () => {} };
    },
    paired: async () => true,
    forget: async () => {},
  };
  const service = whatsappService({ db: base.db, connector, now: base.now, random: () => 0.5, sleep: async (ms) => void (base.clock.time += ms) });
  await addUser(base, 'a@x.com');
  const app = buildApp({ ...base, whatsapp: service });
  const a = await signIn(app, base, 'a@x.com');
  const { data } = await a('POST', '/api/search', { segment: 'xaveco', region: 'Santana' });
  const ids = (await a('GET', `/api/searches/${data.searchId}`)).data.businesses.map((b: any) => b.id);
  await a('POST', '/api/whatsapp/connect');
  events.open(ME);
  await a('PUT', '/api/templates', { whatsapp: 'Oi {empresa}!', subject: 's', body: 'b' });
  const start = async () => { await a('POST', '/api/whatsapp/send', { businessIds: ids }); await settle(); };
  const later = async (days: number) => { base.clock.time += days * DAY; await service.resume(); await settle(); };
  let n = 0;
  const reply = async (from: string, text: string, id = `m${++n}`) => { events.message({ id, jids: [from], text }); await settle(); };
  const flow = async (over = {}) => a('PUT', '/api/whatsapp/flow', { ...FLOW, ...over });
  const replies = async () => (await a('GET', '/api/whatsapp/conversations')).data.conversations
    .filter((c: any) => c.answered).map((c: any) => ({ name: c.name, number: c.number, text: c.last, optedOut: c.optedOut }));
  const texts = () => sent.map((s) => s.text);
  return { a, base, sent, texts, start, later, reply, flow, replies };
}

test('follow-up is off until the student turns it on', async () => {
  const { a, start, later, sent } = await setup();
  assert.equal((await a('GET', '/api/whatsapp/flow')).data.followOn, false);
  await start();
  await later(6);
  assert.equal(sent.length, 2);
});

test('without an answer: a second message after 2 days, a last one after 5, then nothing', async () => {
  const { flow, start, later, texts } = await setup();
  await flow();
  await start();
  await later(1);
  assert.equal(texts().length, 2);
  await later(1);
  assert.deepEqual(texts().slice(2).sort(), ['Oi de novo, Empresa 1!', 'Oi de novo, Empresa 2!']);
  await later(3);
  assert.deepEqual(texts().slice(4).sort(), ['Último recado, Empresa 1.', 'Último recado, Empresa 2.']);
  await later(10);
  assert.equal(texts().length, 6);
});

test('turning it on does not write again to people contacted before', async () => {
  const { flow, start, later, sent, base } = await setup();
  await start();
  base.clock.time += DAY;
  await flow();
  await later(3);
  assert.equal(sent.length, 2);
});

test('an answer stops the follow-up and shows up in Respostas', async () => {
  const { flow, start, later, reply, replies, texts } = await setup();
  await flow();
  await start();
  await reply('5511900000001@s.whatsapp.net', 'Quanto custa?');
  await later(2);
  assert.deepEqual(texts().slice(2), ['Oi de novo, Empresa 2!']);
  const list = await replies();
  assert.deepEqual([list.length, list[0].name, list[0].text, list[0].number], [1, 'Empresa 1', 'Quanto custa?', '5511900000001']);
});

test('messages from anyone not contacted are not kept, and a repeat of one is ignored', async () => {
  const { start, reply, replies } = await setup();
  await start();
  await reply('5511911111111@s.whatsapp.net', 'oi amor');
  await reply('5511900000001@s.whatsapp.net', 'oi', 'same');
  await reply('5511900000001@s.whatsapp.net', 'oi', 'same');
  assert.equal((await replies()).length, 1);
});

test('the automatic answer goes out once per company', async () => {
  const { flow, start, reply, texts } = await setup();
  await flow({ autoOn: true, autoReply: 'Que bom, {empresa}! Já te chamo.' });
  await start();
  await reply('5511900000001@s.whatsapp.net', 'Olá, estamos ausentes');
  await reply('5511900000001@s.whatsapp.net', 'Olá, estamos ausentes');
  assert.deepEqual(texts().slice(2), ['Que bom, Empresa 1! Já te chamo.']);
});

test('who says no is not written to again, not even automatically', async () => {
  const { flow, start, reply, later, replies, texts } = await setup();
  await flow({ autoOn: true, autoReply: 'Que bom!' });
  await start();
  await reply('5511900000001@s.whatsapp.net', 'Não tenho interesse, obrigado');
  await reply('5511900000002@s.whatsapp.net', 'PARE');
  await later(6);
  assert.equal(texts().length, 2);
  assert.ok((await replies()).every((r: any) => r.optedOut));
});

test('the answer is recognised when WhatsApp knows the number without the ninth digit', async () => {
  const { start, reply, replies } = await setup({ jid: (n) => `${n.slice(0, 4)}${n.slice(5)}@s.whatsapp.net` });
  await start();
  await reply('551100000001@s.whatsapp.net', 'oi');
  assert.equal((await replies())[0]?.name, 'Empresa 1');
});

test('Cancelar tudo also cancels the follow-ups to come', async () => {
  const { a, flow, start, later, sent } = await setup();
  await flow();
  await start();
  await a('POST', '/api/whatsapp/stop');
  await later(6);
  assert.equal(sent.length, 2);
});

test('the flow is validated', async () => {
  const { flow } = await setup();
  for (const bad of [{ follow1: '' }, { days1: 0 }, { days2: 2 }, { days2: 15 }, { autoOn: true, autoReply: ' ' }, { follow2: 'x'.repeat(1001) }]) {
    assert.equal((await flow(bad)).status, 400, JSON.stringify(bad).slice(0, 40));
  }
});

const RULES = [
  { words: 'sim, quero, quanto', reply: 'Te explico, {empresa}.', label: 'Interessado' },
  { words: 'email', reply: 'Mando por e-mail.', label: '' },
];
const ONE = '5511900000001@s.whatsapp.net';
const contact = async (a: any) => (await a('GET', '/api/whatsapp/conversations/5511900000001')).data.contact;

test('a keyword takes its path: one answer and the label, once', async () => {
  const { a, flow, start, reply, texts } = await setup();
  assert.equal((await flow({ autoOn: true, rules: RULES })).status, 200);
  await start();
  await reply(ONE, 'Olá, no momento estamos ausentes');
  assert.equal(texts().length, 2);
  await reply(ONE, 'QUANTO custa?');
  await reply(ONE, 'e por email?');
  assert.deepEqual(texts().slice(2), ['Te explico, Empresa 1.']);
  assert.deepEqual((await contact(a)).labels, ['Interessado']);
});

test('words match whole, without accents', async () => {
  const { flow, start, reply, texts } = await setup();
  await flow({ autoOn: true, rules: [{ words: 'preço', reply: 'R$ 100', label: '' }, { words: 'sim', reply: 'Ótimo', label: '' }] });
  await start();
  await reply(ONE, 'simplesmente precoce');
  assert.equal(texts().length, 2);
  await reply(ONE, 'qual o PRECO?');
  assert.deepEqual(texts().slice(2), ['R$ 100']);
});

test('saying no sends nothing and labels Sem interesse', async () => {
  const { a, flow, start, reply, texts } = await setup();
  await flow({ autoOn: true, rules: RULES });
  await start();
  await reply(ONE, 'não quero, obrigado');
  await reply(ONE, 'sim');
  assert.equal(texts().length, 2);
  assert.deepEqual((await contact(a)).labels, ['Sem interesse']);
});

test('once the student writes, the script is silent', async () => {
  const { a, flow, start, reply, texts } = await setup();
  await flow({ autoOn: true, rules: RULES });
  await start();
  await a('POST', '/api/whatsapp/conversations/5511900000001/send', { text: 'Oi, sou o João' });
  await reply(ONE, 'sim');
  assert.equal(texts().length, 3);
});

test('with the script off the keywords answer nothing', async () => {
  const { flow, start, reply, texts } = await setup();
  await flow({ autoOn: false, rules: RULES });
  await start();
  await reply(ONE, 'sim');
  assert.equal(texts().length, 2);
});

test('paths are validated', async () => {
  const { flow } = await setup();
  for (const rules of [[{ words: '', reply: 'a', label: '' }], [{ words: 'sim', reply: '', label: '' }], Array(7).fill(RULES[0])]) {
    assert.equal((await flow({ autoOn: true, rules })).status, 400, JSON.stringify(rules).slice(0, 40));
  }
});

type N = { id: string; text?: string; label?: string; answers?: { words: string; next: string }[]; other?: string; silent?: { days: number; next: string } | null };
const node = ({ id, text = '', label = '', answers = [], other = '', silent = null }: N) => ({ id, x: 0, y: 0, text, label, answers, other, silent });
// start -> (sim) ask -> (sim) close; a silent "ask" gets one nudge.
const BOARD = { nodes: [
  node({ id: 'start', answers: [{ words: 'sim', next: 'ask' }] }),
  node({ id: 'ask', text: 'Posso ligar, {empresa}?', label: 'Interessado', answers: [{ words: 'sim, pode', next: 'close' }, { words: 'depois', next: 'ask' }], silent: { days: 1, next: 'nudge' } }),
  node({ id: 'close', text: 'Fechado!', label: 'Negociando', other: 'ask' }),
  node({ id: 'nudge', text: 'Ainda posso ligar?' }),
] };
const board = (flow: (over: object) => Promise<any>, over = {}) => flow({ autoOn: true, followOn: true, board: BOARD, ...over });

test('the conversation walks the blocks, one answer at a time', async () => {
  const { a, flow, start, reply, texts } = await setup();
  assert.equal((await board(flow)).status, 200);
  await start();
  await reply(ONE, 'sim');
  await reply(ONE, 'pode');
  assert.deepEqual(texts().slice(2), ['Posso ligar, Empresa 1?', 'Fechado!']);
  assert.deepEqual((await contact(a)).labels.sort(), ['Interessado', 'Negociando']);
});

test('a block is never sent twice to the same company', async () => {
  const { flow, start, reply, texts } = await setup();
  await board(flow);
  await start();
  await reply(ONE, 'sim');
  await reply(ONE, 'depois');
  await reply(ONE, 'pode');
  await reply(ONE, 'qualquer coisa');
  assert.deepEqual(texts().slice(2), ['Posso ligar, Empresa 1?', 'Fechado!']);
});

test('silence after an answer follows that block', async () => {
  const { flow, start, reply, later, texts } = await setup();
  await board(flow);
  await start();
  await reply(ONE, 'sim');
  await later(2);
  assert.deepEqual(texts().slice(3), ['Ainda posso ligar?']);
  await later(5);
  assert.equal(texts().length, 4);
});

test('a broken board is refused', async () => {
  const { flow } = await setup();
  const [root, ask] = BOARD.nodes;
  const bad = [
    [], [ask], [root, ask, ask], [{ ...root, answers: [{ words: 'sim', next: 'nada' }] }],
    [root, { ...ask, text: '', label: '', answers: [], silent: null }], [{ ...root, silent: { days: 30, next: '' } }],
    [root, { ...ask, answers: [], silent: null, other: 'start' }],
  ];
  for (const nodes of bad) assert.equal((await board(flow, { board: { nodes } })).status, 400, JSON.stringify(nodes).slice(0, 80));
});

test('the simulator walks the same blocks and sends nothing', async () => {
  const { a, base, sent } = await setup();
  const tryIt = async (text: string, at = 'start', seen = ['start']) => (await a('POST', '/api/whatsapp/flow/try', { autoOn: true, followOn: false, board: BOARD, text, at, seen })).data;
  assert.deepEqual(await tryIt('sim'), { kind: 'move', reply: 'Posso ligar, Dedetizadora Exemplo?', label: 'Interessado', at: 'ask', seen: ['start', 'ask'] });
  assert.deepEqual(await tryIt('bom dia'), { kind: 'silent', reply: '', label: '', at: 'start', seen: ['start'] });
  assert.equal((await tryIt('não quero')).kind, 'no');
  assert.equal(sent.length, 0);
  assert.equal((await base.db.all('SELECT * FROM wa_flow')).length, 0);
});

test('a script saved in the old format opens as blocks', async () => {
  const { a, flow } = await setup();
  await flow({ autoOn: true, rules: RULES });
  const { board } = (await a('GET', '/api/whatsapp/flow')).data;
  assert.equal(board.nodes[0].id, 'start');
  assert.deepEqual(board.nodes[0].answers.map((x: any) => x.words), ['sim, quero, quanto', 'email']);
  assert.equal(board.nodes[0].silent.days, 2);
});
