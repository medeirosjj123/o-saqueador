import type { Route } from './app.ts';
import { requireUser } from './auth.ts';
import type { Db } from './db.ts';
import { fail, json, readJson, text } from './http.ts';
import { getSetting, setSetting } from './settings.ts';
import { monthInBrazil } from './time.ts';

export async function ensureAdmin(db: Db, email: string, now: number) {
  await db.run('INSERT INTO users(email, is_admin, created_at) VALUES (?, 1, ?) ON CONFLICT(email) DO UPDATE SET is_admin = 1, blocked = 0',
    email.trim().toLowerCase(), now);
}

const number = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined);

export const adminRoutes: Route = async (context) => {
  const { req, url, deps } = context;
  if (!url.pathname.startsWith('/api/admin/')) return null;
  const user = await requireUser(context);
  if (user instanceof Response) return user;
  if (!user.is_admin) return fail(403, 'Só o capitão entra aqui.');
  const route = `${req.method} ${url.pathname}`;

  if (route === 'POST /api/admin/users') {
    const list = text((await readJson(req)).emails, 100_000).toLowerCase().split(/[\s,;]+/).filter(Boolean);
    let added = 0, existing = 0;
    const invalid: string[] = [];
    for (const email of new Set(list)) {
      if (!/^[^@<>"']+@[^@<>"']+\.[^@<>"']+$/.test(email)) { invalid.push(email); continue; }
      const result = await deps.db.run('INSERT OR IGNORE INTO users(email, created_at) VALUES (?, ?)', email, deps.now());
      if (result.changes) added++; else existing++;
    }
    return json({ added, existing, invalid });
  }
  const target = url.pathname.match(/^\/api\/admin\/users\/([^/]+)$/);
  if (req.method === 'PATCH' && target) {
    const email = decodeURIComponent(target[1]!).toLowerCase();
    const body = await readJson(req);
    if (typeof body.blocked === 'boolean' && email !== user.email) {
      await deps.db.run('UPDATE users SET blocked = ? WHERE email = ?', body.blocked ? 1 : 0, email);
      if (body.blocked) {
        await deps.db.run('DELETE FROM sessions WHERE email = ?', email);
        await deps.whatsapp?.disconnect(email);
      }
    }
    if (body.daily_limit === null || number(body.daily_limit) !== undefined) {
      await deps.db.run('UPDATE users SET daily_limit = ? WHERE email = ?', body.daily_limit, email);
    }
    return json({ ok: true });
  }
  if (route === 'PUT /api/admin/settings') {
    const body = await readJson(req);
    for (const key of ['monthly_cap_usd', 'default_daily_limit', 'free_searches'] as const) {
      const value = number(body[key]);
      if (value !== undefined) await setSetting(deps.db, key, value);
    }
    return json({ ok: true });
  }
  if (route === 'GET /api/admin/summary') {
    const month = monthInBrazil(deps.now());
    const spent = await deps.db.get<{ usd: number; searches: number }>(
      'SELECT COALESCE(SUM(cost_usd), 0) AS usd, COALESCE(SUM(cost_usd > 0), 0) AS searches FROM searches WHERE month = ?', month);
    const users = await deps.db.all(
      `SELECT email, is_admin, blocked, daily_limit,
              (SELECT COUNT(*) FROM user_searches s WHERE s.email = users.email) AS searches
       FROM users ORDER BY created_at DESC, email`);
    return json({
      spentUsd: spent!.usd, paidSearches: spent!.searches, users,
      monthlyCapUsd: await getSetting(deps.db, 'monthly_cap_usd'),
      defaultDailyLimit: await getSetting(deps.db, 'default_daily_limit'),
      freeSearches: await getSetting(deps.db, 'free_searches'),
    });
  }
  return null;
};
