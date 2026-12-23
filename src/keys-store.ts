import type { Db } from './db.ts';
import { vault } from './vault.ts';

/** What the captain may set in the panel. The admin e-mail and the secrets that protect the data stay in the installation. */
export const KEY_NAMES = ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'DATAFORSEO_LOGIN', 'DATAFORSEO_PASSWORD', 'GOOGLE_API_KEY', 'PSI_API_KEY',
  'BREVO_API_KEY', 'SENDGRID_API_KEY', 'MAIL_FROM'] as const;
export type KeyName = (typeof KEY_NAMES)[number];
export const isKeyName = (name: unknown): name is KeyName => KEY_NAMES.includes(name as KeyName);

export async function saveKey(db: Db, secret: string, name: KeyName, value: string, now: number) {
  if (!value) return void (await db.run('DELETE FROM app_keys WHERE name = ?', name));
  await db.run('INSERT OR REPLACE INTO app_keys(name, value, hint, updated_at) VALUES (?, ?, ?, ?)',
    name, vault(secret).seal(value), value.length > 8 ? value.slice(-4) : '', now);
}

/** Never the values, only which ones are saved and their last characters. */
export async function listKeys(db: Db) {
  const rows = await db.all<{ name: string; hint: string }>('SELECT name, hint FROM app_keys');
  return KEY_NAMES.map((name) => {
    const row = rows.find((r) => r.name === name);
    return { name, saved: !!row, hint: row?.hint ?? '' };
  });
}

/**
 * The installation's settings with the panel's on top. The same object is handed to every client,
 * so `refresh` before a request is all it takes for a new key to count.
 */
export function liveKeys(db: Db, secret: string | undefined, base: Record<string, string | undefined>) {
  const vars: Record<string, string | undefined> = { ...base };
  async function refresh() {
    if (!secret) return;
    const rows = await db.all<{ name: string; value: Uint8Array | number[] }>('SELECT name, value FROM app_keys');
    const stored = new Map<string, string>();
    for (const row of rows) {
      try { stored.set(row.name, vault(secret).open(new Uint8Array(row.value))); } catch { console.error(`chave ${row.name}: não consegui abrir`); }
    }
    for (const name of KEY_NAMES) vars[name] = stored.get(name) ?? base[name];
  }
  return { vars, refresh };
}
