import type { Db } from './db.ts';

/** The part of Cloudflare D1 the app uses. */
interface D1Statement {
  bind(...params: unknown[]): D1Statement;
  all(): Promise<{ results: unknown[] }>;
  first(): Promise<unknown>;
  run(): Promise<{ meta: { changes: number; last_row_id: number } }>;
}
export interface D1 {
  prepare(sql: string): D1Statement;
  batch(statements: D1Statement[]): Promise<unknown>;
}

export function d1Db(d1: D1): Db {
  const prepare = (sql: string, params: unknown[]) => (params.length ? d1.prepare(sql).bind(...params) : d1.prepare(sql));
  return {
    async all<T>(sql: string, ...params: unknown[]) {
      return (await prepare(sql, params).all()).results as T[];
    },
    async get<T>(sql: string, ...params: unknown[]) {
      return ((await prepare(sql, params).first()) ?? undefined) as T | undefined;
    },
    async run(sql, ...params) {
      const { meta } = await prepare(sql, params).run();
      return { changes: meta.changes, lastId: meta.last_row_id };
    },
    // D1 runs a batch as one transaction.
    async batch(statements) {
      if (statements.length) await d1.batch(statements.map(([sql, params]) => prepare(sql, params)));
    },
  };
}
