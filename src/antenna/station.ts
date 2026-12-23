import QRCode from 'qrcode';
import type { Connector, Socket } from '../whatsapp/service.ts';

interface Session { state: 'connecting' | 'qr' | 'connected'; qr: string | null; number: string; socket?: Socket; retries: number }
export interface Command { cmd: string; email: string; number?: string; jid?: string; text?: string; image?: string }

/** The antenna itself: holds the WhatsApp connections and does what the cloud asks. It decides nothing. */
export function createStation(connector: Connector, emit: (event: Record<string, unknown>) => void,
  sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms).unref()), max = 200) {
  const sessions = new Map<string, Session>();

  async function open(email: string, retries = 0) {
    if (sessions.has(email)) return;
    if (sessions.size >= max) throw new Error('full');
    const session: Session = { state: 'connecting', qr: null, number: '', retries };
    sessions.set(email, session);
    const current = () => sessions.get(email) === session;
    try {
      session.socket = await connector.open(email, {
        qr: (code) => {
          QRCode.toDataURL(code, { margin: 1, width: 320 }).then((url) => {
            if (current() && session.state !== 'connected') Object.assign(session, { state: 'qr', qr: url });
          }, (e) => console.error('qr:', e.message));
        },
        open: (number) => {
          if (!current()) return;
          Object.assign(session, { state: 'connected', qr: null, number, retries: 0 });
          emit({ event: 'open', email });
        },
        message: (message) => { if (current()) emit({ event: 'message', email, message }); },
        close: (reason) => {
          if (!current()) return;
          sessions.delete(email);
          void (async () => {
            // Pairing ends with a required restart; that one is not a lost connection.
            if (reason === 'restart') return open(email, session.retries);
            if (reason === 'loggedOut') {
              await connector.forget(email);
              return emit({ event: 'loggedOut', email });
            }
            // Never gives up on a paired account: waits longer each time, up to five minutes.
            if (!(await connector.paired(email))) return;
            await sleep(Math.min(5 * 60_000, 5000 * 2 ** session.retries));
            await open(email, session.retries + 1);
          })().catch((e) => console.error('whatsapp reconnect:', e.message));
        },
      });
    } catch (error) {
      if (current()) sessions.delete(email);
      throw error;
    }
  }

  const socket = (email: string) => {
    const session = sessions.get(email);
    if (session?.state !== 'connected' || !session.socket) throw new Error('not connected');
    return session.socket;
  };

  return {
    open,
    async handle({ cmd, email, number, jid, text, image }: Command): Promise<unknown> {
      if (cmd === 'state') {
        if (!sessions.has(email) && (await connector.paired(email))) await open(email);
        const session = sessions.get(email);
        return session ? { state: session.state, qr: session.qr, number: session.number } : null;
      }
      if (cmd === 'connect') return open(email);
      if (cmd === 'disconnect') {
        const session = sessions.get(email);
        sessions.delete(email);
        await session?.socket?.logout().catch(() => {});
        session?.socket?.end();
        return connector.forget(email);
      }
      if (cmd === 'find') return socket(email).find(number!);
      if (cmd === 'send') return (await socket(email).send(jid!, text!)) ?? null;
      // Its own command, so an antenna not yet updated refuses instead of sending the words without the picture.
      if (cmd === 'sendImage') return (await socket(email).send(jid!, text!, image!)) ?? null;
      throw new Error('unknown command');
    },
  };
}
