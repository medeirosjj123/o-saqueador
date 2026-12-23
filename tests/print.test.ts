import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fillMessage, onTop, positionOf, MESSAGE } from '../public/print.js';
import { parseSerp } from '../src/search/serp.ts';
import { whatsappService, type Connector, type Events } from '../src/whatsapp/service.ts';
import { createStation } from '../src/antenna/station.ts';
import { buildApp } from '../src/routes.ts';
import { addUser, makeDeps, signIn } from './helpers.ts';

const tops = [{ host: 'lider.com.br', name: 'Líder Geradores' }, { host: '', name: 'Sem Site Ltda' }, { host: 'instagram.com', name: '' }];
const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const JPEG = 'data:image/jpeg;base64,/9j/4AAQ';

test('the position on Google is the rank of its site, and only the first five are the top', () => {
  const ranked = [{ host: 'a.com', name: 'A', rank: 1 }, { host: 'b.com', name: 'B', rank: 14 }];
  assert.equal(positionOf({ name: 'x', website: 'https://www.b.com' }, ranked), 14);
  assert.equal(positionOf({ name: 'x', website: 'https://c.com' }, ranked), null);
  assert.deepEqual([onTop({ name: 'A', website: null }, ranked), onTop({ name: 'B', website: null }, ranked)], [true, false]);
});

test('a company is at the top by its site or its name, never by a shared address', () => {
  assert.equal(onTop({ name: 'x', website: 'https://www.lider.com.br/contato' }, tops), true);
  assert.equal(onTop({ name: 'LIDER  geradores', website: null }, tops), true);
  assert.equal(onTop({ name: 'Outra', website: 'https://instagram.com/outra' }, tops), false);
  assert.equal(onTop({ name: 'Outra', website: 'https://outra.com.br' }, tops), false);
});

test('the message carries the company and the words searched', () => {
  const out = fillMessage(MESSAGE, 'Gera Mais', 'aluguel de gerador rio');
  assert.match(out, /\*aluguel de gerador rio\*.*\*Gera Mais\* não aparece no topo/s);
  assert.ok(out.split('\n\n').length >= 5);
  assert.match(out, /PARAR/);
});

test('the organic results are ranked, by their real address', () => {
  const organic = (n: number, host: string) => ({ type: 'organic', rank_group: n, domain: 'google.com', breadcrumb: `https://${host} › x`, website_name: host });
  const body = { cost: 0.004, tasks: [{ id: 't1', status_code: 20000, result: [{ items: [
    { type: 'local_pack', title: 'Líder Geradores', domain: 'www.lider.com.br' },
    organic(1, 'a.com.br'), organic(2, 'www.b.com'), organic(3, 'c.com'), organic(4, 'd.com'), organic(5, 'e.com'), organic(6, 'f.com'),
  ] }] }] };
  assert.deepEqual(parseSerp(body), { taskId: 't1', costUsd: 0.004, tops: [
    ...['a.com.br', 'b.com', 'c.com', 'd.com', 'e.com', 'f.com'].map((host, i) => ({ host, name: i === 1 ? 'www.b.com' : host, rank: i + 1 })),
  ] });
  assert.throws(() => parseSerp({ tasks: [{ status_code: 40501, status_message: 'Invalid Field' }] }), /40501/);
});

function fakeWhatsapp() {
  const sent: { jid: string; text: string; image?: string }[] = [];
  const events = new Map<string, Events>();
  const connector: Connector = {
    async open(email, on) {
      events.set(email, on);
      return { find: async (n) => `${n}@s.whatsapp.net`, send: async (jid, text, image) => void sent.push({ jid, text, ...(image ? { image } : {}) }), logout: async () => {}, end: () => {} };
    },
    paired: async () => false,
    forget: async () => {},
  };
  return { connector, sent, events };
}

async function setup(printed = 'ok', results: { host: string; name: string; rank?: number }[] = tops) {
  const asked: string[] = [];
  const deps = makeDeps({
    searchMaps: async () => ({ costUsd: 0.002, items: [
      { name: 'Líder Geradores', phone: '+5511900000001', website: 'https://lider.com.br' },
      { name: 'Gera Mais', phone: '+5511900000002' },
    ] }),
    serpPrint: async (keyword) => {
      asked.push(keyword);
      return { costUsd: 0.008, tops: results, png: printed === 'ok' ? PNG : null };
    },
  });
  const fake = fakeWhatsapp();
  const service = whatsappService({ db: deps.db, connector: fake.connector, now: deps.now, random: () => 0.5, sleep: async (ms) => void (deps.clock.time += ms) });
  await addUser(deps, 'a@x.com');
  const a = await signIn(buildApp({ ...deps, whatsapp: service }), deps, 'a@x.com');
  const search = (await a('POST', '/api/search', { segment: 'aluguel de gerador', region: 'Rio' })).data.searchId;
  const list = (await a('GET', `/api/searches/${search}`)).data.businesses;
  const id = (name: string) => list.find((b: any) => b.name === name).id as number;
  return { deps, a, fake, asked, search, id };
}

test('the print is taken once per search, kept cropped, and limited by month', async () => {
  const { deps, a, asked, search, id } = await setup();
  const before = (await a('GET', `/api/searches/${search}/print`)).data;
  assert.deepEqual([before.keyword, before.print, before.onTop], ['aluguel de gerador Rio', null, []]);
  const taken = (await a('POST', `/api/searches/${search}/print`, { keyword: 'gerador rio' })).data;
  assert.deepEqual([asked, taken.png, taken.onTop], [['gerador rio'], PNG, [id('Líder Geradores')]]);
  // The fake results carry no rank, as prints saved before positions existed: no position is claimed.
  assert.equal(taken.google, null);
  assert.equal((await a('PUT', `/api/searches/${search}/print`, { image: PNG })).status, 400);
  assert.equal((await a('PUT', `/api/searches/${search}/print`, { image: JPEG })).status, 200);
  const after = (await a('GET', `/api/searches/${search}/print`)).data;
  assert.deepEqual([after.keyword, after.print.image, after.print.full], ['gerador rio', JPEG, null]);
  // The tall page is kept apart, so the cut can be changed on any visit.
  await a('PUT', `/api/searches/${search}/print`, { image: JPEG, full: JPEG + 'BB' });
  await a('PUT', `/api/searches/${search}/print`, { image: JPEG });
  assert.equal((await a('GET', `/api/searches/${search}/print`)).data.print.full, JPEG + 'BB');
  await deps.db.run(`INSERT INTO serp_prints(search_id, email, month, cost_usd, keyword, tops, image, created_at)
    SELECT 0, 'a@x.com', month, 0, '', '[]', '', 0 FROM serp_prints, (SELECT 1 UNION SELECT 2 UNION SELECT 3 UNION SELECT 4 UNION SELECT 5 UNION SELECT 6),
    (SELECT 7 UNION SELECT 8 UNION SELECT 9 UNION SELECT 10 UNION SELECT 11)`);
  assert.equal((await a('POST', `/api/searches/${search}/print`, { keyword: 'x y' })).status, 429);
});

test('a print that fails still counts what was spent', async () => {
  const { deps, a, search } = await setup('fail');
  assert.equal((await a('POST', `/api/searches/${search}/print`, { keyword: 'gerador rio' })).status, 502);
  assert.equal((await deps.db.get<{ usd: number }>('SELECT SUM(cost_usd) AS usd FROM serp_prints'))!.usd, 0.008);
});

test('the queue sends the print with the message and leaves out who is already at the top', async () => {
  const { a, fake, search, id } = await setup();
  await a('POST', '/api/whatsapp/connect');
  fake.events.get('a@x.com')!.open('5511955555555');
  const ids = [id('Líder Geradores'), id('Gera Mais')];
  assert.equal((await a('POST', `/api/searches/${search}/print/queue`, { ids, message: MESSAGE })).status, 409);
  await a('POST', `/api/searches/${search}/print`, { keyword: 'gerador rio' });
  await a('PUT', `/api/searches/${search}/print`, { image: JPEG });
  const queued = (await a('POST', `/api/searches/${search}/print/queue`, { ids, message: MESSAGE })).data;
  assert.deepEqual([queued.queued, queued.atTop], [1, 1]);
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(fake.sent.length, 1);
  assert.equal(fake.sent[0]!.image, '/9j/4AAQ');
  assert.match(fake.sent[0]!.text, /gerador rio.*Gera Mais/s);
  assert.match(fake.sent[0]!.text, /\n\n/);
});

test('the antenna sends a picture only when asked to by that name', async () => {
  const sent: unknown[][] = [];
  let events: Events;
  const station = createStation({
    open: async (_email, on) => { events = on; return { find: async () => null, send: async (...args) => void sent.push(args), logout: async () => {}, end: () => {} }; },
    paired: async () => false, forget: async () => {},
  }, () => {});
  await station.handle({ cmd: 'connect', email: 'a@x.com' });
  events!.open('5511955555555');
  await station.handle({ cmd: 'sendImage', email: 'a@x.com', jid: 'j', text: 'legenda', image: 'AAAA' });
  await station.handle({ cmd: 'send', email: 'a@x.com', jid: 'j', text: 'só texto' });
  assert.deepEqual(sent, [['j', 'legenda', 'AAAA'], ['j', 'só texto']]);
});

test('the student can test the print on their own number, or send it to one company', async () => {
  const { deps, a, fake, search, id } = await setup();
  await a('POST', '/api/whatsapp/connect');
  fake.events.get('a@x.com')!.open('5511955555555');
  assert.equal((await a('POST', `/api/searches/${search}/print/test`, { message: MESSAGE })).status, 409);
  await a('POST', `/api/searches/${search}/print`, { keyword: 'gerador rio' });
  await a('PUT', `/api/searches/${search}/print`, { image: JPEG });

  assert.equal((await a('POST', `/api/searches/${search}/print/test`, { message: MESSAGE })).status, 200);
  assert.deepEqual([fake.sent[0]!.jid, fake.sent[0]!.image], ['5511955555555@s.whatsapp.net', '/9j/4AAQ']);
  assert.match(fake.sent[0]!.text, /gerador rio/);

  assert.equal((await a('POST', `/api/searches/${search}/print/now`, { businessId: id('Líder Geradores') })).status, 409);
  assert.equal((await a('POST', `/api/searches/${search}/print/now`, { businessId: id('Gera Mais') })).status, 200);
  assert.deepEqual([fake.sent[1]!.jid, fake.sent[1]!.image], ['5511900000002@s.whatsapp.net', '/9j/4AAQ']);
  assert.match(fake.sent[1]!.text, /\*Gera Mais\* não aparece/);
  assert.equal((await deps.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM contacted'))!.n, 1);
});

test('after a print, each company with a site has its position on Google', async () => {
  const { a, search, id } = await setup('ok', [{ host: 'outro.com', name: 'Outro', rank: 1 }, { host: 'lider.com.br', name: 'Líder Geradores', rank: 14 }]);
  const taken = (await a('POST', `/api/searches/${search}/print`, { keyword: 'gerador rio' })).data;
  assert.deepEqual([taken.google, taken.onTop], [{ depth: 2, ranks: { [id('Líder Geradores')]: 14 } }, []]);
});
