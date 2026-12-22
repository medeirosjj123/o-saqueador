import type { Context, Deps, Route } from './app.ts';
import { fail, json, readJson, text } from './http.ts';

const CODE_TTL = 10 * 60_000;
const SESSION_TTL = 30 * 24 * 3600_000;
const COOKIE = 'olheiro';

export interface User { email: string; is_admin: number; blocked: number; daily_limit: number | null }

async function sha256(value: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
const newCode = () => String(crypto.getRandomValues(new Uint32Array(1))[0]! % 1_000_000).padStart(6, '0');
const readCookie = (req: Request) => req.headers.get('cookie')?.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([a-f0-9]+)`))?.[1];

function cookie(deps: Deps, value: string, maxAge: number) {
  const secure = deps.env.PUBLIC_URL.startsWith('https:') ? '; Secure' : '';
  return `${COOKIE}=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${secure}`;
}

export async function requireUser({ req, deps }: Context): Promise<User | Response> {
  if (deps.env.localUser) {
    const local = await deps.db.get<User>('SELECT * FROM users WHERE email = ?', deps.env.localUser);
    if (local) return { ...local, daily_limit: 100 };
  }
  const token = readCookie(req);
  const user = token && (await deps.db.get<User>(
    'SELECT u.* FROM sessions s JOIN users u ON u.email = s.email WHERE s.token_hash = ? AND s.expires_at > ? AND u.blocked = 0',
    await sha256(token), deps.now()));
  return user || fail(401, 'Entre de novo.');
}

async function sendCode({ req, deps }: Context) {
  const email = text((await readJson(req)).email).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail(400, 'Isso não parece um e-mail.');
  const now = deps.now();
  const code = newCode();
  // Set by our own server from the proxy; anything the visitor sends is overwritten there.
  const ip = text(req.headers.get('x-client-ip'), 60);
  // Unknown addresses go through the same limits and get the same answer, so nobody can list the students.
  const user = await deps.db.get<User>('SELECT * FROM users WHERE email = ? AND blocked = 0', email);
  await deps.db.run('DELETE FROM login_codes WHERE sent_at < ?', now - 3600_000);
  const reserved = await deps.db.run(
    `INSERT INTO login_codes(email, code_hash, ip, sent_at, expires_at)
     SELECT ?, ?, ?, ?, ?
     WHERE (SELECT COUNT(*) FROM login_codes WHERE ip = ? AND ip <> '' AND sent_at > ?) < 30
       AND (SELECT COUNT(*) FROM login_codes WHERE code_hash <> '' AND sent_at > ?) < 1000
       AND (SELECT COUNT(*) FROM login_codes WHERE email = ? AND sent_at > ?) = 0
       AND (SELECT COUNT(*) FROM login_codes WHERE email = ? AND sent_at > ?) < 5`,
    email, user ? await sha256(`${email}:${code}`) : '', ip, now, now + CODE_TTL, ip, now - 3600_000, now - 3600_000, email, now - 60_000, email, now - 3600_000);
  if (!reserved.changes) return fail(429, 'Calma, marujo. Espere um pouco antes de pedir outro código.');
  // Not awaited: the response time must not reveal whether the address exists.
  if (user) deps.sendEmail(email, code).catch((error) => console.error('email failed:', error.message));
  return json({ ok: true });
}

async function verify({ req, deps }: Context) {
  const body = await readJson(req);
  const email = text(body.email).toLowerCase();
  const code = text(body.code, 6);
  const wrong = () => fail(401, 'Código errado ou vencido.');
  const row = await deps.db.get<{ id: number; code_hash: string }>(
    'SELECT id, code_hash FROM login_codes WHERE email = ? AND expires_at >= ? ORDER BY sent_at DESC, id DESC LIMIT 1', email, deps.now());
  if (!row) return wrong();
  const attempt = await deps.db.run('UPDATE login_codes SET attempts = attempts + 1 WHERE id = ? AND attempts < 5', row.id);
  if (!attempt.changes || row.code_hash !== (await sha256(`${email}:${code}`))) return wrong();
  if (!(await deps.db.get('SELECT 1 FROM users WHERE email = ? AND blocked = 0', email))) return wrong();
  const token = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('');
  await deps.db.batch([
    ['UPDATE login_codes SET expires_at = 0 WHERE email = ?', [email]],
    ['DELETE FROM sessions WHERE expires_at < ?', [deps.now()]],
    ['INSERT INTO sessions(token_hash, email, expires_at) VALUES (?, ?, ?)', [await sha256(token), email, deps.now() + SESSION_TTL]],
  ]);
  return json({ ok: true }, 200, { 'set-cookie': cookie(deps, token, SESSION_TTL / 1000) });
}

export const authRoutes: Route = async (context) => {
  const { req, url, deps } = context;
  const route = `${req.method} ${url.pathname}`;
  if (route === 'POST /api/login/code') return sendCode(context);
  if (route === 'POST /api/login/verify') return verify(context);
  if (route === 'POST /api/logout') {
    const token = readCookie(req);
    if (token) await deps.db.run('DELETE FROM sessions WHERE token_hash = ?', await sha256(token));
    return json({ ok: true }, 200, { 'set-cookie': cookie(deps, '', 0) });
  }
  return null;
};
