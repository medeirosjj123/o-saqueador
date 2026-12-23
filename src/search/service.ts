import type { Context, Deps, RawBusiness, Route } from '../app.ts';
import { requireUser, type User } from '../auth.ts';
import type { Db, Statement } from '../db.ts';
import { withDiagnosis } from '../diagnosis.ts';
import { fail, json, readJson, text } from '../http.ts';
import { whatsappFromLink, whatsappNumber } from '../phone.ts';
import { getSetting } from '../settings.ts';
import { instagramHandle } from '../social.ts';
import { dayInBrazil, monthInBrazil } from '../time.ts';
import { keyOf } from './keys.ts';
import { SerperError } from './serper.ts';

const COST = 0.002;
const CACHE_TTL = 30 * 24 * 3600_000;

const fold = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').replace(/ ?, ?/g, ',').trim();

/** Removes searches that were still running when the server stopped, so they stop counting. */
export const recoverPending = (db: Db) => db.batch([
  ["DELETE FROM user_searches WHERE search_id IN (SELECT id FROM searches WHERE status = 'pending') OR search_id IS NULL", []],
  ["DELETE FROM searches WHERE status = 'pending'", []],
]);

class Refusal {
  status: number;
  message: string;
  constructor(status: number, message: string) {
    this.status = status;
    this.message = message;
  }
}

function toRow(searchId: number, item: RawBusiness): Statement {
  let website = item.website ?? null;
  let whatsapp = whatsappNumber(item.phone);
  let instagram: string | null = null;
  if (website) {
    const fromLink = whatsappFromLink(website);
    instagram = instagramHandle(website);
    if (fromLink) whatsapp = fromLink;
    if (fromLink || instagram || !/^https?:\/\//i.test(website)) website = null;
  }
  return [
    `INSERT INTO businesses(search_id, name, address, rating, votes, phone, website, whatsapp, instagram, enrich_status, extra)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [searchId, item.name, item.address ?? null, item.rating ?? null, item.votes ?? null, item.phone ?? null, website, whatsapp, instagram, website ? 'pending' : 'none', JSON.stringify(item.extra ?? {})],
  ];
}

/** Searches paid by the house: the ones with the student's own key do not count. */
const usedToday = async (deps: Deps, email: string) =>
  (await deps.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM user_searches WHERE email = ? AND day = ? AND charged = 1 AND own = 0', email, dayInBrazil(deps.now())))!.n;
const usedEver = async (deps: Deps, email: string) =>
  (await deps.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM user_searches WHERE email = ? AND charged = 1 AND own = 0', email))!.n;

/** How many searches the house still pays for. The captain has no trial, only the daily limit. */
async function houseLeft(deps: Deps, user: User) {
  const today = (await dailyLimit(deps, user)) - (await usedToday(deps, user.email));
  if (user.is_admin) return Math.max(0, today);
  return Math.max(0, Math.min(today, (await getSetting(deps.db, 'free_searches')) - (await usedEver(deps, user.email))));
}

/** Who pays for the next search: the house during the trial, then the student's key. The captain uses a key as soon as there is one. */
async function source(deps: Deps, user: User) {
  const trial = user.is_admin || (await usedEver(deps, user.email)) < (await getSetting(deps.db, 'free_searches'));
  const key = user.is_admin || !trial ? await keyOf(deps, user.email) : undefined;
  if (key && deps.searchSerper) return { key };
  return trial ? {} : undefined;
}

const dailyLimit = async (deps: Deps, user: User) => user.daily_limit ?? (await getSetting(deps.db, 'default_daily_limit'));

const findCached = (deps: Deps, key: string) => deps.db.get<{ id: number }>(
  // Searches saved without the profile details are asked again, or they would show no diagnosis for a month.
  `SELECT id FROM searches s WHERE query_key = ? AND status = 'done' AND created_at > ?
     AND NOT EXISTS (SELECT 1 FROM businesses b WHERE b.search_id = s.id AND b.extra IS NULL) ORDER BY created_at DESC LIMIT 1`, key, deps.now() - CACHE_TTL);

const remember = (deps: Deps, email: string, searchId: number) => deps.db.run(
  `INSERT INTO user_searches(email, search_id, day, charged, created_at)
   SELECT ?, ?, ?, 0, ? WHERE NOT EXISTS (SELECT 1 FROM user_searches WHERE email = ? AND search_id = ?)`,
  email, searchId, dayInBrazil(deps.now()), deps.now(), email, searchId);

async function locate(deps: Deps, region: string) {
  const key = fold(region);
  const known = await deps.db.get<{ lat: number; lon: number; label: string }>('SELECT lat, lon, label FROM geocodes WHERE region_key = ?', key);
  if (known) return known;
  const place = await deps.geocode(region);
  if (place) await deps.db.run('INSERT OR REPLACE INTO geocodes(region_key, lat, lon, label) VALUES (?, ?, ?, ?)', key, place.lat, place.lon, place.label);
  return place;
}

/** Runs one new search: reserves the user's slot and the money first, and gives both back on failure. */
async function paidSearch(deps: Deps, user: User, key: string, segment: string, region: string): Promise<number> {
  const paying = await source(deps, user);
  if (!paying) throw new Refusal(402, 'Suas buscas grátis acabaram. Cadastre a sua chave do Serper para continuar.');
  const own = paying.key ? 1 : 0;
  const cost = own ? 0 : COST;
  const now = deps.now();
  const day = dayInBrazil(now);
  const month = monthInBrazil(now);
  const slot = await deps.db.run(
    `INSERT INTO user_searches(email, search_id, day, charged, created_at, own) SELECT ?, NULL, ?, 1, ?, ?
     WHERE ? = 1 OR ((SELECT COUNT(*) FROM user_searches WHERE email = ? AND day = ? AND charged = 1 AND own = 0) < ?
       AND (SELECT COUNT(*) FROM user_searches WHERE email = ? AND charged = 1 AND own = 0) < ?)`,
    user.email, day, now, own, own, user.email, day, await dailyLimit(deps, user),
    user.email, user.is_admin ? Number.MAX_SAFE_INTEGER : await getSetting(deps.db, 'free_searches'));
  if (!slot.changes) throw new Refusal(429, 'Suas buscas de hoje acabaram. Amanhã o Saqueador volta a atacar.');
  let searchId: number | undefined;
  let asked = false;
  try {
    // Empty and unknown searches are free to the student but not to us, so they have a ceiling of their own.
    const attempt = await deps.db.run(
      `INSERT INTO search_attempts(email, day) SELECT ?, ?
       WHERE (SELECT COUNT(*) FROM search_attempts WHERE email = ? AND day = ?) < ?`,
      user.email, day, user.email, day, own ? 200 : Math.max(20, 3 * (await dailyLimit(deps, user))));
    if (!attempt.changes) throw new Refusal(429, 'Muitas tentativas hoje. Amanhã o Saqueador volta a atacar.');
    const place = await locate(deps, region);
    if (!place) throw new Refusal(422, 'Não achei esse lugar no mapa. Escreva bairro e cidade, como "Santana, São Paulo".');
    const reserved = await deps.db.run(
      `INSERT INTO searches(query_key, segment, region, place, created_at, month, cost_usd, status)
       SELECT ?, ?, ?, ?, ?, ?, ?, 'pending'
       WHERE ? = 1 OR (SELECT COALESCE(SUM(cost_usd), 0) FROM searches WHERE month = ?)
         + (SELECT COALESCE(SUM(cost_usd), 0) FROM serp_prints WHERE month = ?) + ? <= ? + 1e-9`,
      key, segment, region, place.label, now, month, cost, own, month, month, cost, await getSetting(deps.db, 'monthly_cap_usd'));
    if (!reserved.changes) throw new Refusal(429, 'O baú de buscas deste mês esvaziou. Avise o capitão.');
    searchId = reserved.lastId;
    asked = true;
    const { items, costUsd } = paying.key
      ? { items: await deps.searchSerper!(paying.key, segment, place), costUsd: 0 }
      : await deps.searchMaps(segment, place);
    await deps.db.batch([
      ...items.map((item) => toRow(searchId!, item)),
      ["UPDATE searches SET status = 'done', cost_usd = ? WHERE id = ?", [costUsd, searchId]],
      ['UPDATE user_searches SET search_id = ?, charged = ? WHERE id = ?', [searchId, items.length ? 1 : 0, slot.lastId]],
    ]);
    return searchId;
  } catch (error) {
    await deps.db.run('DELETE FROM user_searches WHERE id = ?', slot.lastId);
    // A request that timed out may still be billed, so its cost stays in the month's total.
    const billed = asked && ['TimeoutError', 'AbortError'].includes((error as Error).name);
    if (searchId !== undefined) {
      await deps.db.run(billed ? "UPDATE searches SET status = 'error' WHERE id = ?" : 'DELETE FROM searches WHERE id = ?', searchId);
    }
    if (error instanceof SerperError && error.reason !== 'other') {
      throw new Refusal(422, error.reason === 'key'
        ? 'O Serper recusou a sua chave. Confira em Configurações > Chave de busca.'
        : 'Os créditos da sua chave do Serper acabaram.');
    }
    throw error;
  }
}

export function searchRoutes(share = true): Route {
  // Identical searches running at the same moment share one paid call.
  const running = new Map<string, Promise<number>>();

  async function search(context: Context, user: User) {
    const { req, deps } = context;
    const body = await readJson(req);
    const segment = text(body.segment, 80);
    const region = text(body.region, 120);
    if (segment.length < 2 || region.length < 2) return fail(400, 'Diga o que procurar e onde.');
    const key = `${fold(segment)}|${fold(region)}`;
    const reuse = async (searchId: number) => {
      await remember(deps, user.email, searchId);
      return json({ searchId, cached: true });
    };
    try {
      const cached = await findCached(deps, key);
      if (cached) return await reuse(cached.id);
      const other = share ? running.get(key) : undefined;
      if (other) {
        // If the other person's attempt fails (their limit, say), this one tries on its own.
        const searchId = await other.catch(() => null);
        if (searchId) return await reuse(searchId);
      }
      const mine = paidSearch(deps, user, key, segment, region);
      running.set(key, mine);
      try {
        return json({ searchId: await mine, cached: false });
      } finally {
        if (running.get(key) === mine) running.delete(key);
      }
    } catch (error) {
      if (error instanceof Refusal) {
        return error.status === 402 ? json({ error: error.message, needsKey: true }, 402) : fail(error.status, error.message);
      }
      console.error('search failed:', (error as Error).message);
      return fail(502, 'O Saqueador não conseguiu olhar agora. Nada foi descontado, tente de novo.');
    }
  }

  return async (context) => {
    const { req, url, deps } = context;
    const one = url.pathname.match(/^\/api\/searches\/(\d+)$/);
    const isSearch = req.method === 'POST' && url.pathname === '/api/search';
    const isList = req.method === 'GET' && url.pathname === '/api/searches';
    if (!isSearch && !isList && !(req.method === 'GET' && one)) return null;
    const user = await requireUser(context);
    if (user instanceof Response) return user;
    if (isSearch) return search(context, user);
    if (isList) {
      const rows = await deps.db.all<{ photos: string | null }>(
        `SELECT s.id, s.segment, s.region, MAX(u.created_at) AS created_at, (SELECT COUNT(*) FROM businesses b WHERE b.search_id = s.id) AS total,
                (SELECT group_concat(json_extract(b.extra, '$.photo'), ' ') FROM businesses b WHERE b.search_id = s.id) AS photos
         FROM user_searches u JOIN searches s ON s.id = u.search_id WHERE u.email = ? GROUP BY s.id ORDER BY created_at DESC LIMIT 30`, user.email);
      const searches = rows.map((row) => ({ ...row, photos: row.photos?.split(' ').slice(0, 4) ?? [] }));
      const paying = await source(deps, user);
      const trial = user.is_admin ? undefined : await getSetting(deps.db, 'free_searches');
      return json({
        searches, limit: trial ?? (await dailyLimit(deps, user)), remaining: await houseLeft(deps, user),
        source: paying?.key ? 'serper' : paying ? 'house' : 'none', captain: !!user.is_admin,
      });
    }
    const found = await deps.db.get<{ id: number; segment: string; region: string; place: string }>(
      `SELECT s.id, s.segment, s.region, s.place FROM searches s
       WHERE s.id = ? AND EXISTS (SELECT 1 FROM user_searches u WHERE u.search_id = s.id AND u.email = ?)`, one![1], user.email);
    if (!found) return fail(404, 'Busca não encontrada.');
    const businesses = await deps.db.all(
      `SELECT b.*, EXISTS (SELECT 1 FROM contacted c WHERE c.business_id = b.id AND c.email = ?) AS contacted
       FROM businesses b WHERE b.search_id = ? ORDER BY b.id`, user.email, found.id);
    return json({ ...found, businesses: businesses.map((b) => withDiagnosis(b as Record<string, any>)) });
  };
}
