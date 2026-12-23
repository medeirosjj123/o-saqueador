import type { Db } from '../db.ts';
import { dayInBrazil, isSendingHour } from '../time.ts';
import { arrive, decide, readFlow, saysNo, scriptOf } from './flow.ts';
import { addContactLabel, contacted, saveMessage, writtenByHand } from './inbox.ts';

export const DAILY_LIMIT = 20;
// Ten minutes at least between two messages, so the number does not look like a robot.
export const MIN_GAP = 10 * 60_000;
export const EXTRA_GAP = 2 * 60_000;
const MAX_WAITING = 500;

export interface Incoming { id: string; jids: string[]; text: string; fromMe?: boolean }
/** With an image (base64 JPEG), the text goes as its caption. */
export interface Sender { find(number: string): Promise<string | null>; send(jid: string, text: string, image?: string): Promise<string | void> }
/** An account's connection, wherever it is held. */
export interface Link { state: 'connecting' | 'qr' | 'connected'; qr: string | null; number: string; socket?: Sender }

interface Item { id: number; business_id: number; name: string; number: string; text: string; node: string | null }
interface Prefs { paused: number; start_hour: number; end_hour: number; daily_limit: number }
interface Row { id: number; name: string; number: string; status: string; sentAt: number | null; kind: number }

export class WhatsappError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface CoreOptions {
  db: Db;
  now: () => number;
  link: (email: string) => Promise<Link | undefined>;
  /** Something new is waiting in the queue. */
  kick: (email: string) => void;
  sleep: (ms: number) => Promise<void>;
  random: () => number;
  /** How long after the message sent at `last` the next one may leave. */
  gap?: (last: number) => number;
  /** Keeps work that goes on after the answer alive. */
  background?: (work: Promise<unknown>) => void;
}

/**
 * Everything the queue, the answers and the conversations do, without holding a connection: the server
 * keeps the sockets in memory, the Cloudflare version reaches them through the antenna.
 */
export function whatsappCore({ db, now, link, kick, sleep, random, gap, background = (work) => void work }: CoreOptions) {
  const lastTest = new Map<string, number>();

  /** When the next message may leave, fixed once per message so the countdown does not jump. */
  const gaps = new Map<string, { after: number; at: number }>();

  const localId = () => `local-${now()}-${Math.random().toString(36).slice(2)}`;

  async function connected(email: string) {
    const current = await link(email);
    if (current?.state !== 'connected' || !current.socket) throw new WhatsappError(409, 'Conecte o seu WhatsApp primeiro.');
    return current as Link & { socket: Sender };
  }

  /** Whoever asked any student to stop is not written to again by anyone. */
  const optedOut = async (number: string) => !!(await db.get('SELECT 1 FROM wa_replies WHERE number = ? AND opted_out = 1 LIMIT 1', number));

  /** Only conversations with companies this account wrote to are kept. */
  async function receive(email: string, message: Incoming) {
    const marks = message.jids.map(() => '?').join(',');
    const numbers = message.jids.filter((j) => j.endsWith('@s.whatsapp.net')).map((j) => j.split(/[:@]/)[0]!);
    const sent = await db.get<{ business_id: number; name: string; number: string; sender: string }>(
      `SELECT business_id, name, number, sender FROM wa_queue WHERE email = ? AND status IN ('sending', 'sent')
       AND (jid IN (${marks}) OR number IN (${numbers.map(() => '?').join(',') || 'NULL'})) LIMIT 1`, email, ...message.jids, ...numbers);
    if (!sent) return;
    // Typed on the phone (or the echo of what we sent, which is already recorded).
    if (message.fromMe) return void (await saveMessage(db, email, sent.number, message.id, 'manual', message.text, now()));
    await saveMessage(db, email, sent.number, message.id, 'them', message.text, now());
    const no = saysNo(message.text);
    const saved = await db.run('INSERT OR IGNORE INTO wa_replies(email, msg_id, number, business_id, name, text, at, opted_out) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      email, message.id, sent.number, sent.business_id, sent.name, message.text.slice(0, 2000), now(), no ? 1 : 0);
    if (!saved.changes) return;
    await db.run("UPDATE wa_queue SET status = 'cancelled' WHERE email = ? AND number = ? AND status = 'pending'", email, sent.number);
    // They answered: nothing is waiting on their silence any more.
    await db.run('UPDATE wa_script SET waiting = 0 WHERE email = ? AND number = ?', email, sent.number);
    const script = (await scriptOf(db, email, sent.number)) ?? { at: 'start', seen: ['start'], closed: 0 };
    if (script.closed) return;
    const { kind, node, at, seen } = decide(await readFlow(db, email), message.text, script);
    const company = { email, number: sent.number, business_id: sent.business_id, name: sent.name, sender: sent.sender };
    const keep = (closed: number) => db.run(
      'INSERT OR REPLACE INTO wa_script(email, number, business_id, name, sender, at, seen, closed, waiting, since) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)',
      email, company.number, company.business_id, company.name, company.sender, at, JSON.stringify(seen), closed, now());
    if (kind === 'no') {
      // Closes the script for this company, whatever comes next.
      await keep(1);
      await addContactLabel(db, email, sent.number, 'Sem interesse');
      return;
    }
    if (!node || (await writtenByHand(db, email, sent.number))) return;
    await keep(0);
    if (node.label) await addContactLabel(db, email, sent.number, node.label);
    if (!node.text) return;
    background((async () => {
      await sleep(8000 + Math.floor(random() * 12_000));
      // The student may have answered in the meantime.
      const current = await link(email);
      if (current?.state !== 'connected' || !current.socket || (await writtenByHand(db, email, sent.number))) return;
      const answer = node.text.replaceAll('{empresa}', () => sent.name);
      const id = (await current.socket.send(message.jids[0]!, answer)) || localId();
      await saveMessage(db, email, sent.number, id, 'auto', answer, now());
      await arrive(db, company, node.id, now());
    })().catch((e) => console.error('whatsapp auto reply:', e.message)));
  }

  const cancel = async (email: string) => {
    // Also the follow-ups that would still be created for what was already sent.
    await db.run('UPDATE wa_flow SET follow_since = ? WHERE email = ?', now() + 1, email);
    await db.run("UPDATE wa_queue SET status = 'cancelled' WHERE email = ? AND status = 'pending'", email);
    await db.run('UPDATE wa_prefs SET paused = 0 WHERE email = ?', email);
  };

  const prefs = async (email: string): Promise<Prefs> => (await db.get<Prefs>('SELECT paused, start_hour, end_hour, daily_limit FROM wa_prefs WHERE email = ?', email))
    ?? { paused: 0, start_hour: 8, end_hour: 21, daily_limit: DAILY_LIMIT };
  const savePrefs = (email: string, p: Prefs) => db.run('INSERT OR REPLACE INTO wa_prefs(email, paused, start_hour, end_hour, daily_limit) VALUES (?, ?, ?, ?, ?)',
    email, p.paused, p.start_hour, p.end_hour, p.daily_limit);

  async function nextAt(email: string, sender: string) {
    const last = (await db.get<{ at: number | null }>('SELECT MAX(sent_at) AS at FROM wa_queue WHERE email = ? OR sender = ?', email, sender))?.at;
    if (!last) return 0;
    if (gap) return last + gap(last);
    let fixed = gaps.get(email);
    if (fixed?.after !== last) gaps.set(email, (fixed = { after: last, at: last + MIN_GAP + Math.floor(random() * EXTRA_GAP) }));
    return fixed.at;
  }

  /** How many messages left this account or this number today. */
  const sentToday = async (email: string, sender: string) => (await db.get<{ n: number }>(
    "SELECT COUNT(*) AS n FROM wa_queue WHERE (email = ? OR sender = ?) AND day = ? AND status IN ('sending', 'sent', 'failed')",
    email, sender, dayInBrazil(now())))!.n;

  /** Sends the next queued message if its time has come. Returns how long to wait before looking again, or null to stop. */
  async function step(email: string): Promise<number | null> {
    const item = await db.get<Item>("SELECT * FROM wa_queue WHERE email = ? AND status = 'pending' ORDER BY id LIMIT 1", email);
    if (!item) return null;
    const current = await link(email);
    if (current?.state !== 'connected' || !current.socket) return null;
    const choice = await prefs(email);
    if (choice.paused) return null;
    // Waits for tomorrow or the morning, looking again every minute in case something changed.
    if (!isSendingHour(now(), choice.start_hour, choice.end_hour) || (await sentToday(email, current.number)) >= choice.daily_limit) return 60_000;
    // Measured from the last message in the database, so stopping and starting again cannot skip the pause.
    const wait = (await nextAt(email, current.number)) - now();
    if (wait > 0) return wait;
    if (await optedOut(item.number)) {
      await db.run("UPDATE wa_queue SET status = 'cancelled' WHERE id = ? AND status = 'pending'", item.id);
      return 0;
    }
    let jid: string | null;
    try {
      jid = await current.socket.find(item.number);
    } catch (error) {
      console.error('whatsapp check:', (error as Error).message);
      // Probably the connection: the queue stays and is tried again.
      return 60_000;
    }
    if (!jid) {
      await db.run("UPDATE wa_queue SET status = 'no_whatsapp', day = ? WHERE id = ? AND status = 'pending'", dayInBrazil(now()), item.id);
      return 5000;
    }
    // Claimed before sending: if the server dies here it is never sent a second time.
    const claim = await db.run("UPDATE wa_queue SET status = 'sending', sent_at = ?, day = ?, sender = ?, jid = ? WHERE id = ? AND status = 'pending'",
      now(), dayInBrazil(now()), current.number, jid, item.id);
    if (!claim.changes) return 0;
    try {
      const media = await db.get<{ image: string | null }>(
        `SELECT (SELECT p.image FROM serp_prints p WHERE p.search_id = m.search_id AND p.email = ? AND p.image != '' ORDER BY p.id DESC LIMIT 1) AS image
         FROM wa_media m WHERE m.queue_id = ? AND m.number = ?`, email, item.id, item.number);
      // A message that speaks of a print never goes without it.
      if (media && !media.image) throw new Error('print gone');
      const id = (await (media ? current.socket.send(jid, item.text, media.image!.split(',')[1]) : current.socket.send(jid, item.text))) || localId();
      await saveMessage(db, email, item.number, id, 'queue', item.text, now());
      await db.batch([
        ["UPDATE wa_queue SET status = 'sent' WHERE id = ?", [item.id]],
        ['INSERT OR IGNORE INTO contacted(email, business_id) VALUES (?, ?)', [email, item.business_id]],
      ]);
      await arrive(db, { email, number: item.number, business_id: item.business_id, name: item.name, sender: current.number }, item.node ?? 'start', now());
    } catch (error) {
      console.error('whatsapp send:', (error as Error).message);
      await db.run("UPDATE wa_queue SET status = 'failed' WHERE id = ?", item.id);
    }
    return 0;
  }

  return {
    receive,
    step,
    cancel,

    async status(email: string) {
      const current = await link(email);
      const choice = await prefs(email);
      const columns = 'id, name, number, status, sent_at AS sentAt, kind';
      const past = await db.all<Row>(
        `SELECT ${columns} FROM wa_queue WHERE email = ? AND status NOT IN ('pending', 'sending') ORDER BY COALESCE(day, '') DESC, COALESCE(sent_at, 0) DESC, id DESC LIMIT 60`, email);
      const next = await db.all<Row>(`SELECT ${columns} FROM wa_queue WHERE email = ? AND status IN ('pending', 'sending') ORDER BY id LIMIT 100`, email);
      const count = async (where: string, ...args: (string | number)[]) =>
        (await db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM wa_queue WHERE email = ? AND ${where}`, email, ...args))!.n;
      const waiting = await count("status IN ('pending', 'sending')");
      const today = await sentToday(email, current?.number ?? '');
      const awake = isSendingHour(now(), choice.start_hour, choice.end_hour);
      const left = Math.max(0, choice.daily_limit - today);
      const mode = !waiting ? 'empty' : choice.paused ? 'paused' : current?.state !== 'connected' ? 'offline' : !awake ? 'night' : !left ? 'limit' : 'sending';
      return {
        state: current?.state ?? 'disconnected', qr: current?.qr ?? null, number: current?.number || null,
        queue: [...past.sort((x, y) => x.id - y.id), ...next], waiting, mode,
        done: await count("status IN ('sent', 'failed', 'no_whatsapp') AND day = ?", dayInBrazil(now())),
        days: waiting <= left ? 1 : 1 + Math.ceil((waiting - left) / choice.daily_limit),
        nextAt: mode === 'sending' ? Math.max(now(), await nextAt(email, current!.number)) : null, serverNow: now(),
        sentToday: today, limit: choice.daily_limit, startHour: choice.start_hour, endHour: choice.end_hour,
      };
    },

    async pause(email: string) {
      await savePrefs(email, { ...(await prefs(email)), paused: 1 });
    },

    async remove(email: string, id: number) {
      await db.run("UPDATE wa_queue SET status = 'cancelled' WHERE id = ? AND email = ? AND status = 'pending'", id, email);
    },

    /** The queue goes in id order, so the chosen one gets an id below all others. */
    async first(email: string, id: number) {
      await db.run("UPDATE wa_queue SET id = (SELECT MIN(id) - 1 FROM wa_queue) WHERE id = ? AND email = ? AND status = 'pending'", id, email);
    },

    async settings(email: string, startHour: unknown, endHour: unknown, dailyLimit: unknown) {
      const whole = (v: unknown, min: number, max: number) => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
      if (!whole(startHour, 0, 23) || !whole(endHour, 1, 24) || (startHour as number) >= (endHour as number)) throw new WhatsappError(400, 'O horário de começar precisa ser antes do de parar.');
      if (!whole(dailyLimit, 1, DAILY_LIMIT)) throw new WhatsappError(400, `Escolha de 1 a ${DAILY_LIMIT} mensagens por dia.`);
      await savePrefs(email, { ...(await prefs(email)), start_hour: startHour as number, end_hour: endHour as number, daily_limit: dailyLimit as number });
    },

    async enqueue<B extends { id: number; name: string; whatsapp: string }>(email: string, businesses: B[], write: (business: B) => string, printSearch?: number) {
      const session = await connected(email);
      const pending = (await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM wa_queue WHERE email = ? AND status = 'pending'", email))!.n;
      let room = MAX_WAITING - pending;
      const result = { queued: 0, repeated: 0, over: 0 };
      for (const business of businesses) {
        const repeated = await db.get(
          "SELECT 1 FROM wa_queue WHERE number = ? AND (email = ? OR sender = ?) AND status IN ('pending', 'sending', 'sent', 'failed')",
          business.whatsapp, email, session.number);
        if (repeated || (await optedOut(business.whatsapp))) result.repeated++;
        else if (room <= 0) result.over++;
        else {
          const added = await db.run("INSERT INTO wa_queue(email, business_id, name, number, text, status, sender) VALUES (?, ?, ?, ?, ?, 'pending', ?)",
            email, business.id, business.name, business.whatsapp, write(business), session.number);
          if (printSearch) await db.run('INSERT OR REPLACE INTO wa_media(queue_id, number, search_id) VALUES (?, ?, ?)', added.lastId!, business.whatsapp, printSearch);
          room--;
          result.queued++;
        }
      }
      if (result.queued) kick(email);
      return result;
    },

    async sendTest(email: string, text: string, image?: string) {
      const session = await connected(email);
      if (now() - (lastTest.get(email) ?? 0) < 60_000) throw new WhatsappError(429, 'Espere um minuto para outro teste.');
      lastTest.set(email, now());
      const jid = await session.socket.find(session.number);
      if (!jid) throw new WhatsappError(502, 'Não achei o seu próprio número no WhatsApp.');
      await (image ? session.socket.send(jid, text, image) : session.socket.send(jid, text));
    },

    /** One company, sent the moment the student confirms. Same record and daily limit as the queue. */
    async sendNow(email: string, business: { id: number; name: string; whatsapp: string }, body: string, image?: string) {
      const session = await connected(email);
      if ((await sentToday(email, session.number)) >= (await prefs(email)).daily_limit) {
        throw new WhatsappError(429, 'Você chegou no limite de mensagens de hoje.');
      }
      if (await optedOut(business.whatsapp)) throw new WhatsappError(409, 'Essa empresa pediu para não receber mensagens.');
      // Claimed in one statement, so two clicks cannot both send.
      const claim = await db.run(
        `INSERT INTO wa_queue(email, business_id, name, number, text, status, sender, day, sent_at)
         SELECT ?, ?, ?, ?, ?, 'sending', ?, ?, ? WHERE NOT EXISTS
           (SELECT 1 FROM wa_queue WHERE number = ? AND (email = ? OR sender = ?) AND status IN ('sending', 'sent', 'failed'))`,
        email, business.id, business.name, business.whatsapp, body, session.number, dayInBrazil(now()), now(), business.whatsapp, email, session.number);
      if (!claim.changes) throw new WhatsappError(409, 'Você já chamou essa empresa. A conversa está em Conversas.');
      const drop = () => db.run('DELETE FROM wa_queue WHERE id = ?', claim.lastId);
      const jid = await session.socket.find(business.whatsapp).catch(async (error) => { await drop(); throw error; });
      if (!jid) {
        await drop();
        throw new WhatsappError(422, 'Esse número não tem WhatsApp.');
      }
      // It was waiting in the queue: it goes now instead.
      await db.run("UPDATE wa_queue SET status = 'cancelled' WHERE email = ? AND number = ? AND status = 'pending'", email, business.whatsapp);
      await db.run('UPDATE wa_queue SET jid = ? WHERE id = ?', jid, claim.lastId);
      try {
        const id = (await (image ? session.socket.send(jid, body, image) : session.socket.send(jid, body))) || localId();
        await saveMessage(db, email, business.whatsapp, id, 'queue', body, now());
        await db.batch([
          ["UPDATE wa_queue SET status = 'sent' WHERE id = ?", [claim.lastId]],
          ['INSERT OR IGNORE INTO contacted(email, business_id) VALUES (?, ?)', [email, business.id]],
        ]);
        await arrive(db, { email, number: business.whatsapp, business_id: business.id, name: business.name, sender: session.number }, 'start', now());
      } catch (error) {
        // It may have gone out, so it is kept as failed and never retried by itself.
        await db.run("UPDATE wa_queue SET status = 'failed' WHERE id = ?", claim.lastId);
        throw error;
      }
    },

    /** The student answering from the Saqueador. */
    async reply(email: string, number: string, body: string) {
      const company = await contacted(db, email, number);
      if (!company) throw new WhatsappError(404, 'Você ainda não chamou essa empresa.');
      const session = await connected(email);
      const jid = company.jid ?? (await session.socket.find(number));
      if (!jid) throw new WhatsappError(502, 'Não achei esse número no WhatsApp.');
      const id = (await session.socket.send(jid, body)) || localId();
      // Replaces the echo, if it arrived first, so it counts as written by hand either way.
      await db.run("DELETE FROM wa_messages WHERE email = ? AND msg_id = ?", email, id);
      await saveMessage(db, email, number, id, 'manual', body, now());
      await db.run("UPDATE wa_queue SET status = 'cancelled' WHERE email = ? AND number = ? AND status = 'pending' AND kind > 0", email, number);
    },

    stop: async (email: string) => void (await cancel(email)),

    async unpause(email: string) {
      await savePrefs(email, { ...(await prefs(email)), paused: 0 });
    },
  };
}
