/** The only database surface the app uses, so Cloudflare D1 can replace SQLite later. */
export type Statement = [sql: string, params: unknown[]];

export interface Db {
  all<T>(sql: string, ...params: unknown[]): Promise<T[]>;
  get<T>(sql: string, ...params: unknown[]): Promise<T | undefined>;
  run(sql: string, ...params: unknown[]): Promise<{ changes: number; lastId: number }>;
  batch(statements: Statement[]): Promise<void>;
}
