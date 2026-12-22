import { test } from 'node:test';
import assert from 'node:assert/strict';
import { whatsappService, type Connector, type Events } from '../src/whatsapp/service.ts';
import { buildApp } from '../src/routes.ts';
import { addUser, makeDeps, signIn } from './helpers.ts';

const settle = () => new Promise((r) => setTimeout(r, 30));
const ONE = '5511900000001';
const TWO = '5511900000002';
const jid = (n: string) => `${n}@s.whatsapp.net`;

async function setup() {
  const base = makeDeps({ searchMaps: async () => ({ items: [ONE, TWO].map((n, i) => ({ name: `Empresa ${i + 1}`, phone: `+${n}`, website: 'https://a.com.br' })), costUsd: 0.002 }) });
  const sent: { jid: string; text: string }[] = [];
  const events = new Map<string, Events>();
  const connector: Connector = {
    async open(email, on) {
      events.set(email, on);
      return { find: async (n) => jid(n), send: async (to, text) => { sent.push({ jid: to, text }); return `id${sent.length}`; }, logout: async () => {}, end: () => {} };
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
  events.get('a@x.com')!.open('5511955555555');
  await a('PUT', '/api/templates', { whatsapp: 'Oi {empresa}!', subject: 's', body: 'b' });
  await a('POST', '/api/whatsapp/send', { businessIds: ids });
  await settle();
  let n = 0;
  const message = async (from: string, text: string, fromMe = false, id = `m${++n}`) => {
    base.clock.time += 1000;
    events.get('a@x.com')!.message({ id, jids: [jid(from)], text, fromMe });
    await settle();
  };
  const list = async () => (await a('GET', '/api/whatsapp/conversations')).data;
  const thread = async (number = ONE) => (await a('GET', `/api/whatsapp/conversations/${number}`)).data;
  return { a, app, base, service, sent, events, message, list, thread };
}

test('everyone contacted is listed, whether they answered or not, answers first', async () => {
  const { message, list } = await setup();
  await message(ONE, 'Quanto custa?');
  const { conversations } = await list();
  assert.deepEqual(conversations.map((c: any) => [c.name, c.answered, c.unread, c.last, c.lastFromMe]), [
    ['Empresa 1', true, 1, 'Quanto custa?', false],
    ['Empresa 2', false, 0, 'Oi Empresa 2!', true],
  ]);
});

test('the conversation shows both sides in order, once each, and opening it marks it read', async () => {
  const { message, thread, list } = await setup();
  await message(ONE, 'Oi Empresa 1!', true, 'id1'); // the echo of what the queue sent
  await message(ONE, 'Quanto custa?');
  await message(ONE, 'Já te passo', true); // typed on the phone
  const data = await thread();
  assert.deepEqual(data.messages.map((m: any) => [m.fromMe, m.text]), [[true, 'Oi Empresa 1!'], [false, 'Quanto custa?'], [true, 'Já te passo']]);
  assert.equal(data.contact.website, 'https://a.com.br');
  assert.equal((await list()).conversations.find((c: any) => c.number === ONE).unread, 0);
});

test('personal conversations are never stored', async () => {
  const { base, message } = await setup();
  await message('5511911111111', 'oi amor');
  await message('5511911111111', 'oi', true);
  const rows = await base.db.all('SELECT * FROM wa_messages WHERE number = ?', '5511911111111');
  assert.equal(rows.length, 0);
});

test('answering from the Saqueador sends and records it', async () => {
  const { a, sent, thread } = await setup();
  assert.equal((await a('POST', `/api/whatsapp/conversations/${ONE}/send`, { text: 'Posso ligar?' })).status, 200);
  assert.deepEqual(sent.at(-1), { jid: jid(ONE), text: 'Posso ligar?' });
  assert.equal((await thread()).messages.at(-1).text, 'Posso ligar?');
  assert.equal((await a('POST', `/api/whatsapp/conversations/${ONE}/send`, { text: '  ' })).status, 400);
  assert.equal((await a('POST', '/api/whatsapp/conversations/5511911111111/send', { text: 'oi' })).status, 404);
});

test('after the student writes by hand there is no follow-up for that company', async () => {
  const { a, base, service, sent } = await setup();
  await a('PUT', '/api/whatsapp/flow', { followOn: true, follow1: 'De novo', days1: 2, follow2: 'Última', days2: 5, autoOn: false, autoReply: '' });
  // turned on after the first messages, so move them inside the window
  await base.db.run('UPDATE wa_flow SET follow_since = 0');
  await a('POST', `/api/whatsapp/conversations/${ONE}/send`, { text: 'Falei com você ontem' });
  base.clock.time += 2 * 24 * 3600_000;
  await service.resume();
  await settle();
  assert.deepEqual(sent.filter((s) => s.text === 'De novo').map((s) => s.jid), [jid(TWO)]);
});

test('labels and notes: defaults, new ones, and only your own companies', async () => {
  const { a, list, thread, app, base } = await setup();
  assert.deepEqual((await list()).labels.map((l: any) => l.name), ['Interessado', 'Negociando', 'Fechou', 'Sem interesse']);
  await a('POST', '/api/whatsapp/labels', { name: ' Ligar segunda ' });
  await a('PUT', `/api/whatsapp/conversations/${ONE}`, { labels: ['Interessado', 'Ligar segunda', 'Inventada'], note: 'dono é o João' });
  const data = await thread();
  assert.deepEqual([data.contact.labels, data.contact.note], [['Interessado', 'Ligar segunda'], 'dono é o João']);
  await a('DELETE', '/api/whatsapp/labels', { name: 'Ligar segunda' });
  assert.deepEqual((await thread()).contact.labels, ['Interessado']);

  await addUser(base, 'b@x.com');
  const b = await signIn(app, base, 'b@x.com');
  assert.equal((await b('GET', `/api/whatsapp/conversations/${ONE}`)).status, 404);
  assert.equal((await b('PUT', `/api/whatsapp/conversations/${ONE}`, { note: 'x' })).status, 404);
  assert.deepEqual((await b('GET', '/api/whatsapp/conversations')).data.conversations, []);
});

test('what was sent and received before this screen existed shows up', async () => {
  const { base, service, thread } = await setup();
  await base.db.run('DELETE FROM wa_messages');
  await base.db.run("INSERT INTO wa_replies(email, msg_id, number, business_id, name, text, at, opted_out) VALUES ('a@x.com', 'old', ?, 1, 'Empresa 1', 'resposta antiga', ?, 0)", ONE, base.now() + 5000);
  await service.recover();
  await service.recover();
  assert.deepEqual((await thread()).messages.map((m: any) => m.text), ['Oi Empresa 1!', 'resposta antiga']);
});
