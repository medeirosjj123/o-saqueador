import { mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { Db } from './db.ts';

export function openSqlite(path: string): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  // Databases created before these columns existed.
  for (const [table, column] of [['wa_queue', 'kind INTEGER NOT NULL DEFAULT 0'], ['wa_queue', 'jid TEXT'], ['businesses', 'extra TEXT'], ['businesses', 'signals TEXT'], ['businesses', 'seo TEXT'], ['wa_flow', 'rules TEXT'], ['wa_flow', 'board TEXT'], ['wa_queue', 'node TEXT'], ['user_searches', 'own INTEGER NOT NULL DEFAULT 0']]) {
    try { db.exec(`ALTER TABLE ${table} ADD COLUMN ${column}`); } catch { /* already there */ }
  }
  const prepare = (sql: string) => db.prepare(sql);
  const bind = (params: unknown[]) => params as SQLInputValue[];
  return {
    async all<T>(sql: string, ...params: unknown[]) {
      return prepare(sql).all(...bind(params)) as T[];
    },
    async get<T>(sql: string, ...params: unknown[]) {
      return prepare(sql).get(...bind(params)) as T | undefined;
    },
    async run(sql, ...params) {
      const result = prepare(sql).run(...bind(params));
      return { changes: Number(result.changes), lastId: Number(result.lastInsertRowid) };
    },
    async batch(statements) {
      db.exec('BEGIN');
      try {
        for (const [sql, params] of statements) prepare(sql).run(...bind(params));
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  };
}
