import { test } from 'node:test';
import assert from 'node:assert/strict';
import { whatsappService, type Connector, type Events } from '../src/whatsapp/service.ts';
import { authStore } from '../src/whatsapp/auth-store.ts';
import { buildApp } from '../src/routes.ts';
import { addUser, makeDeps, signIn } from './helpers.ts';

const settle = () => new Promise((r) => setTimeout(r, 30));

function fakeWhatsapp() {
  const sent: { from: string; jid: string; text: string }[] = [];
  const events = new Map<string, Events>();
  const forgotten: string[] = [];
  const missing = new Set<string>();
  const connector: Connector = {
    async open(email, on) {
      events.set(email, on);
      return {
        find: async (number) => (missing.has(number) ? null : `${number}@s.whatsapp.net`),
        send: async (jid, text) => void sent.push({ from: email, jid, text }),
        logout: async () => {},
        end: () => {},
      };
    },
    paired: async () => false,
    forget: async (email) => void forgotten.push(email),
  };
  return { connector, sent, events, forgotten, missing };
}

async function setup(phones: (string | null)[] = ['+5511900000001', '+5511900000002', '+5511900000003']) {
  const items = phones.map((phone, i) => ({ name: `Empresa ${i + 1}`, phone: phone ?? undefined }));
  const base = makeDeps({ searchMaps: async () => ({ items, costUsd: 0.002 }) });
  const fake = fakeWhatsapp();
  const sleeps: number[] = [];
  let release = () => {};
  const gate = { held: false, night: false };
  const service = whatsappService({
    db: base.db, connector: fake.connector, now: base.now, random: () => 0.5,
    sleep: async (ms) => {
      sleeps.push(ms);
      // A 60 s sleep is the loop waiting for tomorrow or for the morning.
      if (gate.held || (gate.night && ms === 60_000)) await new Promise<void>((r) => { release = r; });
      base.clock.time += ms;
    },
  });
  await addUser(base, 'a@x.com');
  const app = buildApp({ ...base, whatsapp: service });
  const a = await signIn(app, base, 'a@x.com');
  const { data } = await a('POST', '/api/search', { segment: 'xaveco', region: 'Santana' });
  const list = (await a('GET', `/api/searches/${data.searchId}`)).data;
  const ids: number[] = list.businesses.map((b: any) => b.id);
  const connect = async () => {
    await a('POST', '/api/whatsapp/connect');
    fake.events.get('a@x.com')!.open('5511955555555');
  };
  const queue = async () => (await a('GET', '/api/whatsapp')).data.queue.map((q: any) => q.status);
  return { base, fake, service, app, a, ids, sleeps, gate, release: () => release(), connect, queue };
}

test('shows the QR code, then the connected number', async () => {
  const { a, fake } = await setup();
  assert.equal((await a('POST', '/api/whatsapp/connect')).status, 200);
  fake.events.get('a@x.com')!.qr('codigo-do-qr');
  await settle();
  const waiting = (await a('GET', '/api/whatsapp')).data;
  assert.equal(waiting.state, 'qr');
  assert.match(waiting.qr, /^data:image\/png;base64,/);
  fake.events.get('a@x.com')!.open('5511955555555');
  const open = (await a('GET', '/api/whatsapp')).data;
  assert.deepEqual([open.state, open.number, open.qr], ['connected', '5511955555555', null]);
});

test('sends one at a time with a random gap, filling the name, and marks as called', async () => {
  const { a, ids, fake, sleeps, connect, queue } = await setup();
  await a('PUT', '/api/templates', { whatsapp: 'Oi {empresa}!', subject: 's', body: 'b' });
  await connect();
  const res = await a('POST', '/api/whatsapp/send', { businessIds: ids });
  assert.equal(res.data.queued, 3);
  await settle();
  assert.deepEqual(fake.sent.map((s) => s.text), ['Oi Empresa 1!', 'Oi Empresa 2!', 'Oi Empresa 3!']);
  assert.deepEqual(sleeps, [660_000, 660_000]);
  assert.deepEqual(await queue(), ['sent', 'sent', 'sent']);
  const rows = (await a('GET', '/api/searches/1')).data.businesses;
  assert.ok(rows.every((b: any) => b.contacted));
});

test('never writes twice to the same number', async () => {
  const { a, ids, fake, connect } = await setup(['+5511900000001', '+5511900000001']);
  await connect();
  assert.deepEqual((await a('POST', '/api/whatsapp/send', { businessIds: ids })).data, { queued: 1, repeated: 1, over: 0 });
  await settle();
  assert.deepEqual((await a('POST', '/api/whatsapp/send', { businessIds: ids })).data, { queued: 0, repeated: 2, over: 0 });
  assert.equal(fake.sent.length, 1);
});

test('sends 20 a day and carries the rest over by itself', async () => {
  const { a, ids, fake, gate, release, connect, queue, base } = await setup(Array.from({ length: 25 }, (_, i) => `+55119000000${10 + i}`));
  await connect();
  gate.night = true;
  assert.deepEqual((await a('POST', '/api/whatsapp/send', { businessIds: ids })).data, { queued: 25, repeated: 0, over: 0 });
  await settle();
  await settle();
  assert.equal(fake.sent.length, 20);
  assert.equal((await a('GET', '/api/whatsapp')).data.waiting, 5);
  base.clock.time += 24 * 3600_000;
  release();
  await settle();
  assert.equal(fake.sent.length, 25);
  assert.deepEqual((await queue()).filter((s: string) => s === 'pending'), []);
});

test('nothing goes out at night; it waits for 8 in the morning', async () => {
  const { a, ids, fake, gate, release, connect, base } = await setup();
  await connect();
  base.clock.time = Date.parse('2026-12-23T01:00:00Z'); // 22h in Brasília
  gate.night = true;
  await a('POST', '/api/whatsapp/send', { businessIds: ids });
  await settle();
  assert.equal(fake.sent.length, 0);
  base.clock.time = Date.parse('2026-12-23T11:00:00Z'); // 8h
  release();
  await settle();
  assert.equal(fake.sent.length, 3);
});

test('a number without WhatsApp is skipped', async () => {
  const { a, ids, fake, connect, queue } = await setup();
  fake.missing.add('5511900000002');
  await connect();
  await a('POST', '/api/whatsapp/send', { businessIds: ids });
  await settle();
  assert.equal(fake.sent.length, 2);
  assert.deepEqual(await queue(), ['sent', 'no_whatsapp', 'sent']);
  assert.equal((await a('GET', '/api/whatsapp')).data.done, 3);
});

test('Stop cancels what has not gone out', async () => {
  const { a, ids, fake, gate, release, connect, queue } = await setup();
  await connect();
  gate.held = true;
  await a('POST', '/api/whatsapp/send', { businessIds: ids });
  await settle();
  await a('POST', '/api/whatsapp/stop');
  release();
  await settle();
  assert.equal(fake.sent.length, 1);
  assert.deepEqual(await queue(), ['sent', 'cancelled', 'cancelled']);
});

test('a dropped connection keeps the queue and resumes; logging out cancels it', async () => {
  const { a, ids, fake, gate, release, connect, queue } = await setup();
  await connect();
  gate.held = true;
  await a('POST', '/api/whatsapp/send', { businessIds: ids });
  await settle();
  fake.events.get('a@x.com')!.close('other');
  gate.held = false;
  release();
  await settle();
  assert.equal(fake.sent.length, 1);
  assert.deepEqual(await queue(), ['sent', 'pending', 'pending']);
  await a('POST', '/api/whatsapp/connect');
  gate.held = true;
  fake.events.get('a@x.com')!.open('5511955555555');
  await settle();
  fake.events.get('a@x.com')!.close('loggedOut');
  release();
  await settle();
  // The pause had already passed while it was away, so the second went out on reconnecting.
  assert.deepEqual(await queue(), ['sent', 'sent', 'cancelled']);
  assert.deepEqual(fake.forgotten, ['a@x.com']);
  assert.equal((await a('POST', '/api/whatsapp/send', { businessIds: ids })).status, 409);
});

test('after a server restart the programmed queue goes on by itself', async () => {
  const { base, a, ids, gate, connect, fake } = await setup();
  await connect();
  gate.held = true;
  await a('POST', '/api/whatsapp/send', { businessIds: ids });
  await settle();
  // A new process: same database, the account is already paired.
  const after = fakeWhatsapp();
  after.connector.paired = async () => true;
  const restarted = whatsappService({ db: base.db, connector: after.connector, now: base.now, random: () => 0.5, sleep: async (ms) => void (base.clock.time += ms) });
  await restarted.recover();
  after.events.get('a@x.com')!.open('5511955555555');
  await settle();
  assert.equal(fake.sent.length, 1);
  assert.deepEqual(after.sent.map((s) => s.jid), ['5511900000002@s.whatsapp.net', '5511900000003@s.whatsapp.net']);
});

test("cannot queue another student's companies", async () => {
  const { app, base, ids, fake } = await setup();
  await addUser(base, 'b@x.com');
  const b = await signIn(app, base, 'b@x.com');
  await b('POST', '/api/whatsapp/connect');
  fake.events.get('b@x.com')!.open('5511944444444');
  assert.equal((await b('POST', '/api/whatsapp/send', { businessIds: ids })).data.queued, 0);
});

test('the test message goes only to the connected number', async () => {
  const { a, fake, connect } = await setup();
  await connect();
  assert.equal((await a('POST', '/api/whatsapp/test')).status, 200);
  assert.deepEqual(fake.sent.map((s) => s.jid), ['5511955555555@s.whatsapp.net']);
  assert.equal((await a('POST', '/api/whatsapp/test')).status, 429);
});

test('without the feature configured the routes do not exist', async () => {
  const deps = makeDeps();
  await addUser(deps, 'a@x.com');
  const a = await signIn(buildApp(deps), deps, 'a@x.com');
  assert.equal((await a('GET', '/api/whatsapp')).status, 404);
  assert.equal((await a('GET', '/api/me')).data.whatsapp, false);
});

test('the session is encrypted at rest and survives a reload', async () => {
  const { db } = makeDeps();
  const secret = 'ab'.repeat(32);
  const first = await authStore(db, secret, 'a@x.com');
  first.state.creds.me = { id: '5511955555555:1@s.whatsapp.net' };
  await first.saveCreds();
  await first.state.keys.set({ session: { peer: new Uint8Array([1, 2, 3]) } });
  const rows = await db.all<{ value: Uint8Array }>('SELECT value FROM wa_auth');
  assert.ok(rows.every((row) => !Buffer.from(row.value).includes('5511955555555')));
  const again = await authStore(db, secret, 'a@x.com');
  assert.equal(again.state.creds.me?.id, '5511955555555:1@s.whatsapp.net');
  assert.deepEqual([...(await again.state.keys.get('session', ['peer'])).peer!], [1, 2, 3]);
  await assert.rejects(authStore(db, 'cd'.repeat(32), 'a@x.com'));
});

const panel = async (a: any) => (await a('GET', '/api/whatsapp')).data;

/** Connected, three companies queued, the first one already gone and the loop held in the pause. */
async function running() {
  const s = await setup();
  await s.connect();
  s.gate.held = true;
  await s.a('POST', '/api/whatsapp/send', { businessIds: s.ids });
  await settle();
  const go = async () => { s.gate.held = false; s.release(); await settle(); };
  return { ...s, go };
}

test('says what it is doing and when the next message leaves', async () => {
  const { a, base } = await running();
  const data = await panel(a);
  assert.equal(data.mode, 'sending');
  assert.equal(data.nextAt, base.clock.time + 660_000);
  assert.equal(data.serverNow, base.clock.time);
  assert.deepEqual([data.done, data.waiting, data.days], [1, 2, 1]);
});

test('pause holds the queue and continue carries on', async () => {
  const { a, fake, go } = await running();
  await a('POST', '/api/whatsapp/pause');
  await go();
  assert.equal(fake.sent.length, 1);
  assert.equal((await panel(a)).mode, 'paused');
  await a('POST', '/api/whatsapp/continue');
  await settle();
  assert.equal(fake.sent.length, 3);
  assert.equal((await panel(a)).mode, 'empty');
});

test('one company can be taken out or moved to the front', async () => {
  const { a, fake, go } = await running();
  const [second, third] = (await panel(a)).queue.filter((q: any) => q.status === 'pending');
  await a('POST', '/api/whatsapp/first', { id: third.id });
  assert.deepEqual((await panel(a)).queue.filter((q: any) => q.status === 'pending').map((q: any) => q.name), ['Empresa 3', 'Empresa 2']);
  await a('POST', '/api/whatsapp/remove', { id: second.id });
  await go();
  assert.deepEqual(fake.sent.map((s) => s.jid.slice(0, 13)), ['5511900000001', '5511900000003']);
});

test("another student's queue cannot be touched", async () => {
  const { a, app, base } = await running();
  await addUser(base, 'b@x.com');
  const b = await signIn(app, base, 'b@x.com');
  const id = (await panel(a)).queue.find((q: any) => q.status === 'pending').id;
  await b('POST', '/api/whatsapp/remove', { id });
  await b('POST', '/api/whatsapp/first', { id });
  assert.equal((await panel(a)).waiting, 2);
});

test('the student chooses the hours and how many a day', async () => {
  const { a, ids, fake, base, connect, gate } = await setup();
  await connect();
  base.clock.time = Date.parse('2026-12-23T01:00:00Z'); // 22h in Brasília
  gate.night = true;
  await a('POST', '/api/whatsapp/send', { businessIds: ids });
  await settle();
  assert.equal((await panel(a)).mode, 'night');
  await a('PUT', '/api/whatsapp/settings', { startHour: 8, endHour: 24, dailyLimit: 2 });
  gate.night = false;
  const restarted = await a('POST', '/api/whatsapp/continue');
  assert.equal(restarted.status, 200);
  const data = await panel(a);
  assert.deepEqual([data.startHour, data.endHour, data.limit], [8, 24, 2]);
});

test('hours and daily amount are validated; 20 a day is the ceiling', async () => {
  const { a } = await setup();
  for (const bad of [{ startHour: 9, endHour: 9, dailyLimit: 5 }, { startHour: -1, endHour: 20, dailyLimit: 5 }, { startHour: 8, endHour: 25, dailyLimit: 5 }, { startHour: 8, endHour: 20, dailyLimit: 21 }, { startHour: 8, endHour: 20, dailyLimit: 0 }]) {
    assert.equal((await a('PUT', '/api/whatsapp/settings', bad)).status, 400, JSON.stringify(bad));
  }
});

test('{problema} is written for each company', async () => {
  const { a, ids, fake, connect } = await setup();
  await a('PUT', '/api/templates', { whatsapp: '{empresa}: {problema}.', subject: 's', body: 'b' });
  await connect();
  await a('POST', '/api/whatsapp/send', { businessIds: ids.slice(0, 1) });
  await settle();
  assert.deepEqual(fake.sent.map((s) => s.text), ['Empresa 1: vi que vocês ainda não têm um site.']);
});

test('the button on a company sends right away, records it and never repeats', async () => {
  const { a, ids, fake, connect, queue } = await setup();
  await a('PUT', '/api/templates', { whatsapp: 'Oi {empresa}!', subject: 's', body: 'b' });
  assert.equal((await a('POST', '/api/whatsapp/now', { businessId: ids[0] })).status, 409);
  await connect();
  const res = await a('POST', '/api/whatsapp/now', { businessId: ids[0] });
  assert.deepEqual([res.status, res.data.number], [200, '5511900000001']);
  assert.deepEqual(fake.sent.map((s) => s.text), ['Oi Empresa 1!']);
  assert.deepEqual(await queue(), ['sent']);
  assert.ok((await a('GET', '/api/searches/1')).data.businesses[0].contacted);
  assert.equal((await a('POST', '/api/whatsapp/now', { businessId: ids[0] })).status, 409);
  assert.equal(fake.sent.length, 1);
});

test('two clicks at once send one message', async () => {
  const { a, ids, fake, connect } = await setup();
  await connect();
  const both = await Promise.all([a('POST', '/api/whatsapp/now', { businessId: ids[0] }), a('POST', '/api/whatsapp/now', { businessId: ids[0] })]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  assert.equal(fake.sent.length, 1);
});

test('sending by the button takes the company out of the queue and counts in the day', async () => {
  const { a, ids, fake, gate, release, connect, queue } = await setup();
  await connect();
  await a('PUT', '/api/whatsapp/settings', { startHour: 0, endHour: 24, dailyLimit: 2 });
  gate.held = true;
  await a('POST', '/api/whatsapp/send', { businessIds: ids });
  await settle();
  assert.equal((await a('POST', '/api/whatsapp/now', { businessId: ids[1] })).status, 200);
  assert.equal((await a('POST', '/api/whatsapp/now', { businessId: ids[2] })).status, 429);
  // The queue must now wait for tomorrow; keep the fake clock on today.
  gate.night = true;
  gate.held = false;
  release();
  await settle();
  assert.equal(fake.sent.length, 2);
  assert.deepEqual((await queue()).filter((s: string) => s === 'sent'), ['sent', 'sent']);
});

test('a number without WhatsApp is said so', async () => {
  const { a, ids, fake, connect } = await setup();
  await connect();
  fake.missing.add('5511900000001');
  assert.equal((await a('POST', '/api/whatsapp/now', { businessId: ids[0] })).status, 422);
  assert.equal(fake.sent.length, 0);
});

test('the menu light tells never paired, connected and fallen apart', async () => {
  const { a, fake, connect } = await setup();
  const state = async () => (await a('GET', '/api/whatsapp/state')).data.state;
  assert.equal(await state(), 'none');
  await connect();
  assert.equal(await state(), 'connected');
  // Paired, and the socket opens again but has not answered yet.
  fake.connector.paired = async () => true;
  fake.connector.open = async () => { throw new Error('sem rede'); };
  fake.events.get('a@x.com')!.close('other');
  await settle();
  await settle();
  assert.equal(await state(), 'off');
});

test('the text the student approved is what goes out, by the queue or by the button', async () => {
  const { a, ids, fake, connect } = await setup();
  await a('PUT', '/api/templates', { whatsapp: 'Oi {empresa}!', subject: 's', body: 'b' });
  await connect();
  await a('POST', '/api/whatsapp/now', { businessId: ids[0], message: 'Proposta um' });
  await a('POST', '/api/whatsapp/send', { businessIds: ids.slice(1), messages: { [ids[1]!]: 'Proposta dois' } });
  await settle();
  assert.deepEqual(fake.sent.map((s) => s.text), ['Proposta um', 'Proposta dois', 'Oi Empresa 3!']);
});
