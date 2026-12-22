import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHub } from '../src/antenna/hub.ts';
import { createStation } from '../src/antenna/station.ts';
import { buildApp } from '../src/routes.ts';
import { cloudWhatsapp } from '../src/whatsapp/cloud.ts';
import type { Connector, Events } from '../src/whatsapp/service.ts';
import { addUser, makeDeps, signIn } from './helpers.ts';

const settle = () => new Promise((r) => setTimeout(r, 40));

/** Cloud and antenna joined by two in-memory wires, with a fake WhatsApp behind the antenna. */
async function setup() {
  const sent: { from: string; jid: string; text: string }[] = [];
  const events = new Map<string, Events>();
  const paired = new Set<string>();
  const connector: Connector = {
    async open(email, on) {
      events.set(email, on);
      return { find: async (n) => `${n}@s.whatsapp.net`, send: async (jid, text) => { sent.push({ from: email, jid, text }); return `id${sent.length}`; }, logout: async () => {}, end: () => {} };
    },
    paired: async (email) => paired.has(email),
    forget: async (email) => void paired.delete(email),
  };
  const deps = makeDeps({ searchMaps: async () => ({ costUsd: 0.002, items: [{ name: 'Empresa 1', phone: '+5511900000001' }, { name: 'Empresa 2', phone: '+5511900000002' }] }) });
  const hub = createHub();
  const work: Promise<unknown>[] = [];
  const service = cloudWhatsapp({ db: deps.db, now: deps.now, call: hub.call, background: (w) => void work.push(w), sleep: async () => {} });
  const station = createStation(connector, (event) => {
    const arrived = hub.receive(JSON.stringify(event));
    if (arrived) work.push(service.event(arrived));
  }, async () => {});
  const wire = () => hub.attach(async (raw) => {
    const { id, ...command } = JSON.parse(raw);
    const result = await station.handle(command).then((r) => ({ ok: true, result: r }), (e) => ({ ok: false, error: e.message }));
    hub.receive(JSON.stringify({ id, ...result }));
  });
  wire();
  await addUser(deps, 'a@x.com');
  await addUser(deps, 'b@x.com');
  const app = buildApp({ ...deps, whatsapp: service });
  const login = async (email: string) => {
    const call = await signIn(app, deps, email);
    const { data } = await call('POST', '/api/search', { segment: 'xaveco', region: 'Santana' });
    const ids: number[] = (await call('GET', `/api/searches/${data.searchId}`)).data.businesses.map((b: any) => b.id);
    return { call, ids };
  };
  const connect = async (email: string, call: any, number: string) => {
    await call('POST', '/api/whatsapp/connect');
    paired.add(email);
    events.get(email)!.open(number);
    await settle();
  };
  const done = async () => { await settle(); await Promise.all(work.splice(0)); await settle(); };
  return { deps, hub, wire, service, station, events, sent, login, connect, done };
}

test('the QR code, the connection and the queue go through the antenna', async () => {
  const { login, events, sent, done, service, deps } = await setup();
  const { call, ids } = await login('a@x.com');
  assert.equal((await call('GET', '/api/whatsapp/state')).data.state, 'none');
  await call('POST', '/api/whatsapp/connect');
  events.get('a@x.com')!.qr('codigo');
  // Drawing the first QR code takes a moment.
  await new Promise((r) => setTimeout(r, 400));
  const waiting = (await call('GET', '/api/whatsapp')).data;
  assert.equal(waiting.state, 'qr');
  assert.match(waiting.qr, /^data:image\/png/);
  events.get('a@x.com')!.open('5511955555555');
  await done();
  assert.equal((await call('POST', '/api/whatsapp/send', { businessIds: ids })).data.queued, 2);
  await done();
  assert.equal(sent.length, 1, 'one at once');
  await service.tick();
  assert.equal(sent.length, 1, 'the next waits its ten minutes');
  deps.clock.time += 13 * 60_000;
  await service.tick();
  assert.equal(sent.length, 2);
});

test('an answer is kept and replied to, and PARAR stops every student', async () => {
  const { login, connect, events, sent, done } = await setup();
  const a = await login('a@x.com');
  const b = await login('b@x.com');
  await connect('a@x.com', a.call, '5511955555555');
  await connect('b@x.com', b.call, '5511944444444');
  await a.call('POST', '/api/whatsapp/now', { businessId: a.ids[0] });
  events.get('a@x.com')!.message({ id: 'r1', jids: ['5511900000001@s.whatsapp.net'], text: 'PARAR' });
  await done();
  assert.equal((await a.call('GET', '/api/whatsapp/conversations')).data.conversations[0].optedOut, true);
  const refused = await b.call('POST', '/api/whatsapp/now', { businessId: b.ids[0] });
  assert.equal(refused.status, 409);
  assert.equal(sent.length, 1);
});

test('with the antenna away the queue waits and the light says it fell', async () => {
  const { login, connect, hub, wire, sent, done, service } = await setup();
  const { call, ids } = await login('a@x.com');
  await connect('a@x.com', call, '5511955555555');
  hub.detach();
  assert.equal((await call('GET', '/api/whatsapp/state')).data.state, 'off');
  assert.equal((await call('POST', '/api/whatsapp/send', { businessIds: ids })).status, 409);
  await service.tick();
  assert.equal(sent.length, 0);
  wire();
  await done();
  assert.equal((await call('GET', '/api/whatsapp/state')).data.state, 'connected');
});

test('the antenna keeps trying a paired account that fell, and forgets one that left on the phone', async () => {
  const { login, connect, events, done, station } = await setup();
  const { call } = await login('a@x.com');
  await connect('a@x.com', call, '5511955555555');
  const first = events.get('a@x.com')!;
  first.close('other');
  await done();
  assert.notEqual(events.get('a@x.com'), first, 'opened again');
  events.get('a@x.com')!.close('loggedOut');
  await done();
  assert.equal(await station.handle({ cmd: 'state', email: 'a@x.com' }), null);
});

test('a send cut off in the middle is closed as failed, never repeated', async () => {
  const { login, connect, sent, service, deps } = await setup();
  const { call } = await login('a@x.com');
  await connect('a@x.com', call, '5511955555555');
  await deps.db.run("INSERT INTO wa_queue(email, business_id, name, number, text, status, sender, day, sent_at) VALUES ('a@x.com', 1, 'X', '5511900000009', 'oi', 'sending', '', '2000-01-01', ?)", deps.now());
  deps.clock.time += 6 * 60_000;
  await service.tick();
  assert.equal((await deps.db.get<{ status: string }>("SELECT status FROM wa_queue WHERE number = '5511900000009'"))!.status, 'failed');
  assert.equal(sent.length, 0);
});
