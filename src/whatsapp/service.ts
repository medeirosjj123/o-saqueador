import QRCode from 'qrcode';
import type { Db } from '../db.ts';
import { whatsappCore, WhatsappError, type Incoming, type Link, type Sender } from './core.ts';
import { queueFollowUps } from './flow.ts';
import { backfill } from './inbox.ts';

export { DAILY_LIMIT, WhatsappError, type Incoming } from './core.ts';

const IDLE_MS = 30 * 60_000;
const MAX_CONNECTIONS = 30;
/** How long after writing to someone the connection stays open to hear the answer. */
const LISTEN_MS = 14 * 24 * 3600_000;

export interface Events { qr(code: string): void; open(number: string): void; close(reason: 'restart' | 'loggedOut' | 'other'): void; message(message: Incoming): void }
export interface Socket extends Sender { logout(): Promise<void>; end(): void }
export interface Connector {
  open(email: string, on: Events): Promise<Socket>;
  paired(email: string): Promise<boolean>;
  forget(email: string): Promise<void>;
}

interface Session extends Link { socket?: Socket; usedAt: number; retries: number }

export interface ServiceOptions { db: Db; connector: Connector; now: () => number; sleep?: (ms: number) => Promise<void>; random?: () => number }

export function whatsappService({ db, connector, now, random = Math.random, sleep = (ms) => new Promise<void>((r) => setTimeout(r, ms).unref()) }: ServiceOptions) {
  const sessions = new Map<string, Session>();
  const working = new Set<string>();

  /** Incoming messages are handled one at a time per account. */
  const inbox = new Map<string, Promise<unknown>>();

  const run = (email: string) => void work(email).catch((e) => console.error('whatsapp queue:', e.message));

  const core = whatsappCore({
    db, now, random, sleep, kick: run,
    link: async (email) => {
      const session = sessions.get(email);
      if (session) session.usedAt = now();
      return session;
    },
  });

  const listening = async (email: string) => !!(await db.get(
    "SELECT 1 FROM wa_queue WHERE email = ? AND status = 'sent' AND sent_at > ? LIMIT 1", email, now() - LISTEN_MS));

  async function open(email: string, retries = 0) {
    const session: Session = { state: 'connecting', qr: null, number: '', usedAt: now(), retries };
    sessions.set(email, session);
    // Events from a socket that was replaced or closed are ignored.
    const current = () => sessions.get(email) === session;
    try {
      session.socket = await connector.open(email, {
        qr: (code) => {
          if (!current()) return;
          QRCode.toDataURL(code, { margin: 1, width: 320 }).then((url) => {
            if (current() && session.state !== 'connected') Object.assign(session, { state: 'qr', qr: url });
          }, (e) => console.error('qr:', e.message));
        },
        open: (number) => {
          if (!current()) return;
          Object.assign(session, { state: 'connected', qr: null, number, retries: 0 });
          run(email);
        },
        message: (message) => {
          if (!current()) return;
          const next = (inbox.get(email) ?? Promise.resolve()).then(() => core.receive(email, message));
          inbox.set(email, next.catch((e) => console.error('whatsapp incoming:', e.message)));
        },
        close: (reason) => {
          if (!current()) return;
          sessions.delete(email);
          void (async () => {
            // Pairing ends with a required restart; that one is not a lost connection.
            if (reason === 'restart') return open(email, session.retries + 1);
            // A dropped connection keeps the queue; only leaving the account cancels it.
            if (reason === 'loggedOut') {
              await core.cancel(email);
              return connector.forget(email);
            }
            if (session.retries < 3 && (await connector.paired(email))) {
              await sleep(5000);
              if (!sessions.has(email)) await open(email, session.retries + 1);
            }
          })().catch((e) => console.error('whatsapp reconnect:', e.message));
        },
      });
    } catch (error) {
      if (current()) sessions.delete(email);
      throw error;
    }
  }

  /** Queues the follow-ups that are due and reconnects accounts with something to send or to hear. */
  async function resume() {
    await queueFollowUps(db, now());
    const active = await db.all<{ email: string }>(
      `SELECT DISTINCT email FROM wa_queue WHERE (status = 'pending' AND email NOT IN (SELECT email FROM wa_prefs WHERE paused = 1))
         OR (status = 'sent' AND sent_at > ?)`, now() - LISTEN_MS);
    for (const { email } of active) {
      if (sessions.get(email)?.state === 'connected') run(email);
      if (sessions.has(email) || sessions.size >= MAX_CONNECTIONS || !(await connector.paired(email))) continue;
      await open(email).catch((e) => console.error('whatsapp resume:', e.message));
    }
  }

  /** One loop per account: a message, a long random pause, the next one. */
  async function work(email: string) {
    if (working.has(email)) return;
    working.add(email);
    try {
      // Pause, Stop, a new order or a disconnect may happen during a wait: each step looks again.
      for (let wait = await core.step(email); wait !== null; wait = await core.step(email)) if (wait) await sleep(wait);
    } finally {
      working.delete(email);
    }
  }

  return {
    ...core,
    async connect(email: string) {
      if (sessions.has(email)) return;
      if (sessions.size >= MAX_CONNECTIONS) throw new WhatsappError(503, 'Muita gente conectada agora. Tente daqui a pouco.');
      await open(email);
    },

    /** For the light in the menu, asked every few seconds while the page is open. A fallen connection is opened again. */
    async state(email: string): Promise<'connected' | 'connecting' | 'off' | 'none'> {
      if (!sessions.has(email)) {
        if (!(await connector.paired(email))) return 'none';
        if (sessions.size < MAX_CONNECTIONS) await open(email).catch((e) => console.error('whatsapp reopen:', e.message));
      }
      const session = sessions.get(email);
      if (!session) return 'off';
      session.usedAt = now();
      // Asking for a QR code means the pairing is not finished.
      return session.state === 'qr' ? 'off' : session.state;
    },

    async status(email: string) {
      // A paired account reconnects by itself the next time its page is opened.
      if (!sessions.has(email) && sessions.size < MAX_CONNECTIONS && (await connector.paired(email))) await open(email);
      return core.status(email);
    },

    async continue(email: string) {
      await core.unpause(email);
      if (sessions.get(email)?.state === 'connected') run(email);
      else await resume();
    },

    async disconnect(email: string) {
      const session = sessions.get(email);
      sessions.delete(email);
      await core.cancel(email);
      await session?.socket?.logout().catch(() => {});
      session?.socket?.end();
      await connector.forget(email);
    },

    resume,

    /** After a restart the programmed queue goes on; a message caught mid-send is not repeated. */
    async recover() {
      await backfill(db);
      await db.run("UPDATE wa_queue SET status = 'failed' WHERE status = 'sending'");
      await resume();
    },

    /** Closes connections nobody is using or waiting an answer on; the session stays paired. */
    async closeIdle() {
      for (const [email, session] of sessions) {
        if (!working.has(email) && now() - session.usedAt > IDLE_MS && !(await listening(email)) && sessions.get(email) === session) {
          sessions.delete(email);
          session.socket?.end();
        }
      }
    },
  };
}

export type Whatsapp = ReturnType<typeof whatsappService>;
