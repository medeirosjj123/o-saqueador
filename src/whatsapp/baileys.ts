import { Browsers, DisconnectReason, makeCacheableSignalKeyStore, makeWASocket } from 'baileys';
import type { Db } from '../db.ts';
import { authStore } from './auth-store.ts';
import type { Connector } from './service.ts';

// Baileys logs message internals by default; only our own errors are printed.
const silent: any = { level: 'silent', child: () => silent, trace() {}, debug() {}, info() {}, warn() {}, error() {}, fatal() {} };

export function baileysConnector(db: Db, secret: string): Connector {
  return {
    async paired(email) {
      try {
        return !!(await authStore(db, secret, email)).state.creds.me;
      } catch {
        return false;
      }
    },
    forget: async (email) => void (await db.run('DELETE FROM wa_auth WHERE email = ?', email)),
    async open(email, on) {
      const { state, saveCreds } = await authStore(db, secret, email);
      const socket = makeWASocket({
        auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, silent) },
        logger: silent,
        browser: Browsers.ubuntu('Saqueador'),
        // We only send: no history, and the phone keeps its notifications.
        syncFullHistory: false,
        shouldSyncHistoryMessage: () => false,
        markOnlineOnConnect: false,
        generateHighQualityLinkPreview: false,
      });
      socket.ev.on('creds.update', () => void saveCreds().catch((e) => console.error('whatsapp creds:', e.message)));
      socket.ev.on('connection.update', ({ connection, lastDisconnect, qr }) => {
        if (qr) on.qr(qr);
        if (connection === 'open') on.open(socket.user!.id.split(/[:@]/)[0]!);
        if (connection === 'close') {
          const status = (lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
          on.close(status === DisconnectReason.restartRequired ? 'restart' : status === DisconnectReason.loggedOut ? 'loggedOut' : 'other');
        }
      });
      socket.ev.on('messages.upsert', ({ messages }) => {
        for (const { key, message } of messages) {
          // Only direct chats from other people; groups and status never reach the database.
          if (!key.id || !message) continue;
          const jids = [key.remoteJid, key.remoteJidAlt].filter((j): j is string => !!j && /@(s\.whatsapp\.net|lid)$/.test(j));
          const body = message.ephemeralMessage?.message ?? message;
          const text = body.conversation || body.extendedTextMessage?.text || body.imageMessage?.caption
            || (body.audioMessage ? '(áudio)' : body.imageMessage || body.videoMessage || body.documentMessage || body.stickerMessage ? '(arquivo)' : '');
          if (jids.length && text) on.message({ id: key.id, jids, text, fromMe: !!key.fromMe });
        }
      });
      return {
        async find(number) {
          const [hit] = (await socket.onWhatsApp(number)) ?? [];
          return hit?.exists ? hit.jid : null;
        },
        send: async (jid, text, image) => (await socket.sendMessage(jid, image ? { image: Buffer.from(image, 'base64'), caption: text } : { text }))?.key.id ?? undefined,
        logout: () => socket.logout(),
        end: () => void socket.end(undefined),
      };
    },
  };
}
