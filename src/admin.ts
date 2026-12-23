import type { Route } from './app.ts';
import { requireUser } from './auth.ts';
import type { Db } from './db.ts';
import { fail, json, readJson, text } from './http.ts';
import type { Service } from './key-test.ts';
import { isKeyName, listKeys, saveKey } from './keys-store.ts';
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
    for (const key of ['monthly_cap_usd', 'default_daily_limit', 'free_searches', 'monthly_proposals', 'ai_openai'] as const) {
      const value = number(body[key]);
      if (value !== undefined) await setSetting(deps.db, key, value);
    }
    return json({ ok: true });
  }
  if (route === 'GET /api/admin/keys') return json({ keys: await listKeys(deps.db) });
  if (route === 'PUT /api/admin/keys') {
    const body = await readJson(req);
    if (!isKeyName(body.name)) return fail(400, 'Essa chave não existe.');
    if (!deps.secretKey) return fail(503, 'Falta o segredo que cifra as chaves (WA_SECRET ou KEY_SECRET).');
    await saveKey(deps.db, deps.secretKey, body.name, text(body.value, 500), deps.now());
    return json({ ok: true });
  }
  if (route === 'POST /api/admin/keys/test') {
    const service = text((await readJson(req)).service, 20) as Service;
    if (!deps.testKey) return fail(503, 'O teste não está disponível aqui.');
    try {
      await deps.testKey(service);
      return json({ ok: true });
    } catch (error) {
      console.error(`teste ${service}:`, (error as Error).message);
      return fail(502, 'Não funcionou. Confira o que foi salvo.');
    }
  }
  if (route === 'GET /api/admin/searches') {
    const email = (url.searchParams.get('email') ?? '').toLowerCase();
    const where = email ? 'WHERE u.email = ?' : '';
    const only = email ? [email] : [];
    const rows = await deps.db.all<{ id: number; email: string; segment: string; region: string; at: number; results: number; photos: string | null }>(
      `SELECT s.id, u.email, s.segment, s.region, u.created_at AS at,
              (SELECT COUNT(*) FROM businesses b WHERE b.search_id = s.id) AS results,
              (SELECT group_concat(json_extract(b.extra, '$.photo'), ' ') FROM businesses b WHERE b.search_id = s.id) AS photos
       FROM user_searches u JOIN searches s ON s.id = u.search_id ${where} ORDER BY u.created_at DESC, u.id DESC LIMIT 1000`, ...only);
    const searches = rows.map((row) => ({ ...row, photos: row.photos?.split(' ').slice(0, 4) ?? [] }));
    // Counted here, not in SQL: SQLite's lower() leaves "Ç" and "Ã" as they are.
    const found = new Map<string, { total: number; students: Set<string> }>();
    for (const search of searches) {
      const key = search.segment.trim().toLocaleLowerCase('pt-BR');
      const entry = found.get(key) ?? found.set(key, { total: 0, students: new Set() }).get(key)!;
      entry.total++;
      entry.students.add(search.email);
    }
    const segments = [...found].map(([segment, e]) => ({ segment, total: e.total, students: e.students.size }))
      .sort((x, y) => y.total - x.total || x.segment.localeCompare(y.segment, 'pt-BR')).slice(0, 30);
    return json({ searches, segments });
  }
  const opened = url.pathname.match(/^\/api\/admin\/searches\/(\d+)$/);
  if (req.method === 'GET' && opened) {
    const companies = await deps.db.all(
      `SELECT name, rating, votes, website, json_extract(extra, '$.photo') AS photo, json_extract(extra, '$.category') AS category
       FROM businesses WHERE search_id = ? ORDER BY id`, opened[1]);
    return json({ companies });
  }
  if (route === 'GET /api/admin/summary') {
    const month = monthInBrazil(deps.now());
    const spent = await deps.db.get<{ usd: number; searches: number }>(
      'SELECT COALESCE(SUM(cost_usd), 0) AS usd, COALESCE(SUM(cost_usd > 0), 0) AS searches FROM searches WHERE month = ?', month);
    const users = await deps.db.all(
      `SELECT email, is_admin, blocked, daily_limit,
              (SELECT COUNT(*) FROM user_searches s WHERE s.email = users.email) AS searches
       FROM users ORDER BY created_at DESC, email`);
    const prints = await deps.db.get<{ usd: number }>('SELECT COALESCE(SUM(cost_usd), 0) AS usd FROM serp_prints WHERE month = ?', month);
    return json({
      spentUsd: spent!.usd + prints!.usd, paidSearches: spent!.searches, users,
      monthlyCapUsd: await getSetting(deps.db, 'monthly_cap_usd'),
      defaultDailyLimit: await getSetting(deps.db, 'default_daily_limit'),
      freeSearches: await getSetting(deps.db, 'free_searches'),
      monthlyProposals: await getSetting(deps.db, 'monthly_proposals'),
      aiOpenai: await getSetting(deps.db, 'ai_openai'),
    });
  }
  return null;
};
