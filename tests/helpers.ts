import { openSqlite } from '../src/db-sqlite.ts';
import type { Deps } from '../src/app.ts';

export function makeDeps(over: Partial<Deps> = {}) {
  const clock = { time: Date.parse('2026-12-22T15:00:00Z') };
  const sent: { to: string; code: string }[] = [];
  const calls: string[] = [];
  const deps: Deps = {
    db: openSqlite(':memory:'),
    env: { PUBLIC_URL: 'http://localhost:3000', ADMIN_EMAIL: 'chefe@x.com' },
    now: () => clock.time,
    sendEmail: async (to, code) => void sent.push({ to, code }),
    geocode: async () => ({ lat: -23.5, lon: -46.6, label: 'Santana, São Paulo' }),
    searchMaps: async (segment) => {
      calls.push(segment);
      return { costUsd: 0.002, items: [{ name: 'Empresa A', phone: '+551199999-0000', website: 'https://a.com.br', address: 'Rua 1', rating: 4.5, votes: 3 }] };
    },
    enrich: async () => ({ status: 'ok', email: 'oi@a.com.br' }),
    ...over,
  };
  // The trial is covered in serper.test.ts; elsewhere it stays out of the way.
  void deps.db.run("INSERT INTO settings(key, value) VALUES ('free_searches', '1000')");
  return { ...deps, clock, sent, calls };
}
export type TestDeps = ReturnType<typeof makeDeps>;

export function client(app: (req: Request) => Promise<Response>) {
  let cookie = '';
  return async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await app(new Request('http://localhost:3000' + path, {
      method,
      headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    }));
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0]!;
    return { status: res.status, data: (await res.json()) as any };
  };
}

export async function addUser(deps: TestDeps, email: string) {
  await deps.db.run('INSERT INTO users(email, created_at) VALUES (?, ?)', email, deps.now());
}

export async function signIn(app: (req: Request) => Promise<Response>, deps: TestDeps, email: string) {
  const call = client(app);
  await call('POST', '/api/login/code', { email });
  const { code } = deps.sent.at(-1)!;
  await call('POST', '/api/login/verify', { email, code });
  return call;
}
