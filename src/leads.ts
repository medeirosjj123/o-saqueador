import type { Context, Route, SeoReport } from './app.ts';
import { requireUser } from './auth.ts';
import type { Db } from './db.ts';
import { withDiagnosis } from './diagnosis.ts';
import { fail, json, readJson, text } from './http.ts';

interface Business { id: number; website: string | null; enrich_status: string }

const TEMPLATE = {
  whatsapp: 'Olá! Encontrei a {empresa} no Google e {problema}. Posso te explicar em 1 minuto?\n\nSe não quiser receber mensagens, responda PARAR.',
  subject: 'Uma ideia para a {empresa}',
  body: 'Olá, tudo bem?\n\nEncontrei a {empresa} no Google e {problema}. Tenho uma ideia para ajudar, posso explicar?\n\nObrigado!',
};

export async function templateFor(db: Db, email: string) {
  return (await db.get<typeof TEMPLATE>('SELECT whatsapp, subject, body FROM templates WHERE email = ?', email)) ?? TEMPLATE;
}

export function leadRoutes(share = true): Route {
  const running = new Map<number, Promise<void>>();

  async function enrich({ deps }: Context, business: Business) {
    let work = share ? running.get(business.id) : undefined;
    if (!work) {
      work = (async () => {
        const found = await deps.enrich(business.website!).catch(() => ({ status: 'failed' }) as const);
        const get = (key: 'whatsapp' | 'email' | 'instagram' | 'phone') => (key in found ? ((found as Record<string, string>)[key] ?? null) : null);
        // What Google Maps already gave wins; the site only fills the gaps.
        await deps.db.run(
          `UPDATE businesses SET enrich_status = ?, whatsapp = COALESCE(whatsapp, ?), email = COALESCE(email, ?),
             instagram = COALESCE(instagram, ?), phone = COALESCE(phone, ?), signals = ? WHERE id = ?`,
          found.status, get('whatsapp'), get('email'), get('instagram'), get('phone'), 'signals' in found && found.signals ? JSON.stringify(found.signals) : null, business.id);
      })().finally(() => running.delete(business.id));
      running.set(business.id, work);
    }
    await work;
  }

  // Slow (PageSpeed takes a while), so two clicks share one analysis and the result is kept.
  const analysing = new Map<number, Promise<SeoReport>>();

  async function seo({ deps }: Context, business: Business & { seo?: string | null }) {
    if (!business.website || !deps.seo) return fail(400, 'Essa empresa não tem site para analisar.');
    const saved = business.seo ? (JSON.parse(business.seo) as SeoReport) : null;
    // Reports kept before the measurements existed are asked again, once.
    if (saved && !(saved.speed?.screenshot && saved.speed.bytes === undefined)) return json(saved);
    let work = share ? analysing.get(business.id) : undefined;
    if (!work) {
      work = deps.seo(business.website).finally(() => analysing.delete(business.id));
      analysing.set(business.id, work);
    }
    const report = await work;
    if (!report.page && !report.speed) return fail(502, 'Não consegui analisar o site agora. Tente de novo.');
    // Only a complete report is kept, so a failed half is tried again next time.
    if (report.page && report.speed) await deps.db.run('UPDATE businesses SET seo = ? WHERE id = ?', JSON.stringify(report), business.id);
    return json(report);
  }

  return async (context) => {
    const { req, url, deps } = context;
    const action = url.pathname.match(/^\/api\/businesses\/(\d+)\/(enrich|contacted|seo)$/);
    const templates = url.pathname === '/api/templates';
    if (!action && !templates) return null;
    const user = await requireUser(context);
    if (user instanceof Response) return user;

    if (templates && req.method === 'GET') {
      return json(await templateFor(deps.db, user.email));
    }
    if (templates && req.method === 'PUT') {
      const body = await readJson(req);
      const value = { whatsapp: text(body.whatsapp, 1000), subject: text(body.subject, 150), body: text(body.body, 3000) };
      if (!value.whatsapp || !value.subject || !value.body) return fail(400, 'Preencha as três mensagens.');
      await deps.db.run('INSERT OR REPLACE INTO templates(email, whatsapp, subject, body) VALUES (?, ?, ?, ?)', user.email, value.whatsapp, value.subject, value.body);
      return json(value);
    }
    if (!action || req.method !== 'POST') return null;
    const find = () => deps.db.get<Business>(
      `SELECT b.* FROM businesses b WHERE b.id = ? AND EXISTS (SELECT 1 FROM user_searches u WHERE u.search_id = b.search_id AND u.email = ?)`,
      action[1], user.email);
    const business = await find();
    if (!business) return fail(404, 'Empresa não encontrada.');
    if (action[2] === 'contacted') {
      const { contacted } = await readJson(req);
      await deps.db.run(contacted ? 'INSERT OR IGNORE INTO contacted(email, business_id) VALUES (?, ?)' : 'DELETE FROM contacted WHERE email = ? AND business_id = ?',
        user.email, business.id);
      return json({ ok: true });
    }
    if (action[2] === 'seo') return seo(context, business);
    if (business.enrich_status === 'pending' && business.website) await enrich(context, business);
    return json(withDiagnosis((await find()) as unknown as Record<string, any>));
  };
}
