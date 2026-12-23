import type { Db } from '../db.ts';
import { EXTRA_GAP, MIN_GAP, whatsappCore, type Link } from './core.ts';
import { queueFollowUps } from './flow.ts';

export interface CloudOptions {
  db: Db;
  now: () => number;
  /** Asks the antenna. Rejects when it is away. */
  call: (cmd: string, args: Record<string, unknown>) => Promise<any>;
  background: (work: Promise<unknown>) => void;
  sleep?: (ms: number) => Promise<void>;
}

/** WhatsApp for Cloudflare: the data and the decisions are here, the open connection is the antenna's. */
export function cloudWhatsapp({ db, now, call, background, sleep = (ms) => new Promise<void>((r) => setTimeout(r, ms)) }: CloudOptions) {
  /** undefined: never paired. null: the antenna did not answer. */
  const look = (email: string): Promise<{ state: Link['state']; qr: string | null; number: string } | null | undefined> =>
    call('state', { email }).then((found) => found ?? undefined, () => null);

  const link = async (email: string): Promise<Link | undefined> => {
    const found = await look(email);
    if (!found) return;
    return { ...found, socket: { find: (number) => call('find', { email, number }), send: (jid, text, image) => (image ? call('sendImage', { email, jid, text, image }) : call('send', { email, jid, text })) } };
  };

  const kick = (email: string) => background(core.step(email).catch((e) => console.error('whatsapp queue:', e.message)));

  const core = whatsappCore({
    db, now, link, kick, sleep, background, random: Math.random,
    // Each run of the clock is a new one, so the pause comes from the last message itself and does not change.
    gap: (last) => MIN_GAP + (last % EXTRA_GAP),
  });

  /** Answers of one account are handled one at a time. */
  const inbox = new Map<string, Promise<unknown>>();

  return {
    ...core,

    connect: async (email: string) => void (await call('connect', { email })),

    async state(email: string): Promise<'connected' | 'connecting' | 'off' | 'none'> {
      const found = await look(email);
      if (found === undefined) return 'none';
      return !found || found.state === 'qr' ? 'off' : found.state;
    },

    async continue(email: string) {
      await core.unpause(email);
      kick(email);
    },

    async disconnect(email: string) {
      await core.cancel(email);
      await call('disconnect', { email }).catch((e) => console.error('whatsapp disconnect:', e.message));
    },

    /** The clock, every minute: due follow-ups, then one message for each account whose time has come. */
    async tick() {
      // Claimed but never finished (the run died): it may have gone out, so it is not tried again.
      await db.run("UPDATE wa_queue SET status = 'failed' WHERE status = 'sending' AND sent_at < ?", now() - 5 * 60_000);
      await queueFollowUps(db, now());
      const waiting = await db.all<{ email: string }>(
        "SELECT DISTINCT email FROM wa_queue WHERE status = 'pending' AND email NOT IN (SELECT email FROM wa_prefs WHERE paused = 1)");
      for (let i = 0; i < waiting.length; i += 5) {
        await Promise.all(waiting.slice(i, i + 5).map(({ email }) => core.step(email).catch((e) => console.error('whatsapp queue:', e.message))));
      }
    },

    /** What the antenna tells by itself. */
    event({ event, email, message }: Record<string, any>): Promise<unknown> {
      const handle = async () => {
        if (event === 'message') await core.receive(email, message);
        else if (event === 'loggedOut') await core.cancel(email);
        else if (event === 'open') await core.step(email);
      };
      const next = (inbox.get(email) ?? Promise.resolve()).then(handle).catch((e) => console.error('whatsapp event:', e.message));
      inbox.set(email, next);
      return next;
    },
  };
}
