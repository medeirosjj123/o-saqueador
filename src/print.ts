import { fillMessage, MESSAGE, onTop, positionOf } from '../public/print.js';
import type { Route } from './app.ts';
import { requireUser } from './auth.ts';
import { fail, json, readJson, text } from './http.ts';
import { getSetting } from './settings.ts';
import { monthInBrazil } from './time.ts';
import { WhatsappError } from './whatsapp/core.ts';

const PER_MONTH = 30;
/** The cropped picture, at its tallest: still small enough to store and to travel to the antenna. */
const MAX_IMAGE = 420_000;
/** The tall page it was cut from, kept only to change the cut. */
const MAX_FULL = 700_000;

interface Saved { id: number; keyword: string; tops: string; image: string; created_at: number }

export const printRoutes: Route = async (context) => {
  const { req, url, deps } = context;
  const target = url.pathname.match(/^\/api\/searches\/(\d+)\/print(\/queue|\/test|\/now)?$/);
  if (!target) return null;
  const user = await requireUser(context);
  if (user instanceof Response) return user;
  const search = await deps.db.get<{ id: number; segment: string; region: string }>(
    'SELECT s.id, s.segment, s.region FROM searches s JOIN user_searches u ON u.search_id = s.id WHERE s.id = ? AND u.email = ?', target[1], user.email);
  if (!search) return fail(404, 'Busca não encontrada.');

  const businesses = () => deps.db.all<{ id: number; name: string; website: string | null; whatsapp: string | null }>(
    'SELECT id, name, website, whatsapp FROM businesses WHERE search_id = ?', search.id);
  const latest = () => deps.db.get<Saved>(
    "SELECT id, keyword, tops, image, created_at FROM serp_prints WHERE search_id = ? AND email = ? AND tops != '[]' ORDER BY id DESC LIMIT 1", search.id, user.email);
  type Results = { host: string; name: string; rank?: number }[];
  const above = async (tops: Results) => (await businesses()).filter((b) => onTop(b, tops)).map((b) => b.id);
  /** Each company's place in the results. Null for prints saved before places were kept. */
  const google = async (results: Results) => (results.every((r) => r.rank) ? {
    depth: results.length,
    ranks: Object.fromEntries((await businesses()).flatMap((b) => { const rank = positionOf(b, results); return rank ? [[b.id, rank]] : []; })),
  } : null);

  if (target[2]) {
    if (req.method !== 'POST') return null;
    if (!deps.whatsapp) return fail(404, 'WhatsApp desligado.');
    const saved = await latest();
    if (!saved?.image) return fail(409, 'Tire o print antes de colocar na fila.');
    const body = await readJson(req);
    const message = text(body.message, 1000) || MESSAGE;
    const picture = saved.image.split(',')[1]!;
    const top = new Set(await above(JSON.parse(saved.tops)));
    const attempt = async (send: () => Promise<Response>) => {
      try {
        return await send();
      } catch (error) {
        if (error instanceof WhatsappError) return fail(error.status, error.message);
        console.error('print:', (error as Error).message);
        return fail(502, 'O WhatsApp não respondeu. Tente de novo.');
      }
    };
    if (target[2] === '/test') {
      return attempt(async () => {
        await deps.whatsapp!.sendTest(user.email, fillMessage(message, 'Empresa de Teste', saved.keyword), picture);
        return json({ ok: true });
      });
    }
    if (target[2] === '/now') {
      const business = (await businesses()).find((b) => b.id === body.businessId && b.whatsapp);
      if (!business) return fail(404, 'Empresa não encontrada.');
      if (top.has(business.id)) return fail(409, 'Essa empresa já está no topo para essa palavra.');
      return attempt(async () => {
        await deps.whatsapp!.sendNow(user.email, business as { id: number; name: string; whatsapp: string }, fillMessage(message, business.name, saved.keyword), picture);
        return json({ ok: true });
      });
    }
    const ids = new Set(Array.isArray(body.ids) ? body.ids.slice(0, 200) : []);
    const chosen = (await businesses()).filter((b) => ids.has(b.id) && b.whatsapp);
    const send = chosen.filter((b) => !top.has(b.id)) as { id: number; name: string; whatsapp: string }[];
    return attempt(async () => {
      const result = await deps.whatsapp!.enqueue(user.email, send, (b) => fillMessage(message, b.name, saved.keyword), search.id);
      return json({ ...result, atTop: chosen.length - send.length });
    });
  }

  if (req.method === 'GET') {
    const saved = await latest();
    return json({
      keyword: saved?.keyword ?? `${search.segment} ${search.region}`,
      message: MESSAGE,
      print: saved?.image ? {
        image: saved.image, at: saved.created_at,
        full: (await deps.db.get<{ image: string }>('SELECT image FROM serp_full WHERE search_id = ? AND email = ?', search.id, user.email))?.image ?? null,
      } : null,
      onTop: saved ? await above(JSON.parse(saved.tops)) : [],
      google: saved ? await google(JSON.parse(saved.tops)) : null,
    });
  }

  if (req.method === 'PUT') {
    const { image, full } = await readJson(req);
    const jpeg = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(v);
    if (!jpeg(image, MAX_IMAGE) || (full !== undefined && !jpeg(full, MAX_FULL))) return fail(400, 'Print inválido.');
    const saved = await latest();
    if (!saved) return fail(409, 'Tire o print primeiro.');
    // Only the newest picture is kept.
    await deps.db.run("UPDATE serp_prints SET image = '' WHERE search_id = ? AND email = ?", search.id, user.email);
    await deps.db.run('UPDATE serp_prints SET image = ? WHERE id = ?', image, saved.id);
    if (full) await deps.db.run('INSERT OR REPLACE INTO serp_full(search_id, email, image) VALUES (?, ?, ?)', search.id, user.email, full);
    return json({ ok: true });
  }

  if (req.method !== 'POST') return null;
  if (!deps.serpPrint) return fail(404, 'O print não está ligado aqui.');
  const keyword = text((await readJson(req)).keyword, 120);
  if (keyword.length < 3) return fail(400, 'Escreva o que o cliente digitaria no Google.');
  const month = monthInBrazil(deps.now());
  const used = (await deps.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM serp_prints WHERE email = ? AND month = ?', user.email, month))!.n;
  if (!user.is_admin && used >= PER_MONTH) return fail(429, `Você usou os ${PER_MONTH} prints deste mês.`);
  const spent = (await deps.db.get<{ n: number }>(
    'SELECT (SELECT COALESCE(SUM(cost_usd), 0) FROM searches WHERE month = ?) + (SELECT COALESCE(SUM(cost_usd), 0) FROM serp_prints WHERE month = ?) AS n', month, month))!.n;
  if (spent + 0.02 > (await getSetting(deps.db, 'monthly_cap_usd'))) return fail(429, 'O baú de buscas deste mês esvaziou. Avise o capitão.');
  const place = await deps.geocode(search.region);
  if (!place) return fail(422, 'Não achei essa região no mapa.');
  let taken;
  try {
    taken = await deps.serpPrint(keyword, place);
  } catch (error) {
    console.error('print:', (error as Error).message);
    return fail(502, 'O Google não respondeu. Tente de novo.');
  }
  await deps.db.run('INSERT INTO serp_prints(search_id, email, month, cost_usd, keyword, tops, image, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    search.id, user.email, month, taken.costUsd, keyword, taken.png ? JSON.stringify(taken.tops) : '[]', '', deps.now());
  if (!taken.png) return fail(502, 'O print não saiu. Tente de novo.');
  return json({ png: taken.png, onTop: await above(taken.tops), google: await google(taken.tops) });
};
