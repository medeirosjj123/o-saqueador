import type { Db } from './db.ts';

const DEFAULTS = { monthly_cap_usd: 20, default_daily_limit: 5, free_searches: 3, monthly_proposals: 100, ai_openai: 0 };
export type SettingKey = keyof typeof DEFAULTS;

export async function getSetting(db: Db, key: SettingKey): Promise<number> {
  const row = await db.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', key);
  return row ? Number(row.value) : DEFAULTS[key];
}

export const setSetting = (db: Db, key: SettingKey, value: number) =>
  db.run('INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, String(value));
