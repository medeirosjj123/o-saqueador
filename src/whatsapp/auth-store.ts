import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { BufferJSON, initAuthCreds, proto, type AuthenticationCreds, type AuthenticationState } from 'baileys';
import type { Db } from '../db.ts';

/** Baileys session kept in the database, encrypted: whoever reads the file cannot use anyone's WhatsApp. */
export async function authStore(db: Db, secret: string, email: string): Promise<{ state: AuthenticationState; saveCreds: () => Promise<void> }> {
  const key = Buffer.from(secret, 'hex');
  if (key.length !== 32) throw new Error('WA_SECRET must be 64 hex characters');

  const seal = (value: unknown) => {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const data = Buffer.concat([cipher.update(JSON.stringify(value, BufferJSON.replacer), 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), data]);
  };
  const open = (stored: Uint8Array) => {
    const bytes = Buffer.from(stored);
    const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
    decipher.setAuthTag(bytes.subarray(12, 28));
    return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8'), BufferJSON.reviver);
  };
  const read = async (name: string) => {
    const row = await db.get<{ value: Uint8Array }>('SELECT value FROM wa_auth WHERE email = ? AND key = ?', email, name);
    return row ? open(row.value) : null;
  };
  const write = (name: string, value: unknown) => db.run('INSERT OR REPLACE INTO wa_auth(email, key, value) VALUES (?, ?, ?)', email, name, seal(value));

  const creds: AuthenticationCreds = (await read('creds')) ?? initAuthCreds();
  return {
    saveCreds: async () => void (await write('creds', creds)),
    state: {
      creds,
      keys: {
        async get(type, ids) {
          const found: Record<string, any> = {};
          for (const id of ids) {
            let value = await read(`${type}:${id}`);
            if (type === 'app-state-sync-key' && value) value = proto.Message.AppStateSyncKeyData.fromObject(value);
            if (value) found[id] = value;
          }
          return found;
        },
        async set(data) {
          for (const [type, entries] of Object.entries(data)) {
            for (const [id, value] of Object.entries(entries ?? {})) {
              if (value) await write(`${type}:${id}`, value);
              else await db.run('DELETE FROM wa_auth WHERE email = ? AND key = ?', email, `${type}:${id}`);
            }
          }
        },
      },
    },
  };
}
