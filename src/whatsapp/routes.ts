import type { Route } from '../app.ts';
import { requireUser } from '../auth.ts';
import { fillTemplate, withDiagnosis } from '../diagnosis.ts';
import { fail, json, readJson, text } from '../http.ts';
import { templateFor } from '../leads.ts';
import { decide, parseFlow, readFlow, saveFlow } from './flow.ts';
import { addLabel, conversations, labelsOf, removeLabel, saveContact, thread } from './inbox.ts';
import type { whatsappCloudShape } from './shape.ts';
import { WhatsappError } from './core.ts';

export type Whatsapp = whatsappCloudShape;

export const whatsappRoutes: Route = async (context) => {
  const { req, url, deps } = context;
  const service = deps.whatsapp;
  if (!service || !url.pathname.startsWith('/api/whatsapp')) return null;
  const user = await requireUser(context);
  if (user instanceof Response) return user;
  const route = `${req.method} ${url.pathname.slice('/api/whatsapp'.length)}`;
  try {
    if (route === 'GET ') return json(await service.status(user.email));
    if (route === 'GET /state') return json({ state: await service.state(user.email) });
    const chat = url.pathname.match(/^\/api\/whatsapp\/conversations\/(\d{8,15})(\/send)?$/);
    if (chat) {
      const [, number, send] = chat as unknown as [string, string, string?];
      if (send && req.method === 'POST') {
        const body = text((await readJson(req)).text, 1000);
        if (!body) return fail(400, 'Escreva a mensagem.');
        await service.reply(user.email, number, body);
        return json({ ok: true });
      }
      if (!send && req.method === 'GET') {
        const found = await thread(deps.db, user.email, number, deps.now());
        return found ? json(found) : fail(404, 'Conversa não encontrada.');
      }
      if (!send && req.method === 'PUT') {
        return (await saveContact(deps.db, user.email, number, await readJson(req))) ? json({ ok: true }) : fail(404, 'Conversa não encontrada.');
      }
      return null;
    }
    if (route === 'GET /conversations') return json({ conversations: await conversations(deps.db, user.email), labels: await labelsOf(deps.db, user.email) });
    if (route === 'GET /flow') return json(await readFlow(deps.db, user.email));
    if (route === 'POST /flow/try') {
      // Answers with what the script would do; nothing is sent or saved.
      const body = await readJson(req);
      const place = { at: text(body.at, 12) || 'start', seen: Array.isArray(body.seen) ? body.seen.slice(0, 20).map((v) => text(v, 12)) : ['start'] };
      const { kind, node, at, seen } = decide(parseFlow(body), text(body.text, 500), place);
      return json({ kind, reply: node?.text.replaceAll('{empresa}', () => 'Dedetizadora Exemplo') ?? '', label: kind === 'no' ? 'Sem interesse' : node?.label ?? '', at, seen });
    }
    if (route === 'PUT /flow') {
      const problem = await saveFlow(deps.db, user.email, await readJson(req), deps.now());
      return problem ? fail(400, problem) : json({ ok: true });
    }
    if (route === 'POST /connect') await service.connect(user.email);
    else if (route === 'POST /disconnect') await service.disconnect(user.email);
    else if (route === 'POST /labels') await addLabel(deps.db, user.email, text((await readJson(req)).name, 30));
    else if (route === 'DELETE /labels') await removeLabel(deps.db, user.email, text((await readJson(req)).name, 30));
    else if (route === 'POST /stop') await service.stop(user.email);
    else if (route === 'POST /pause') await service.pause(user.email);
    else if (route === 'POST /continue') await service.continue(user.email);
    else if (route === 'POST /remove') await service.remove(user.email, Number((await readJson(req)).id));
    else if (route === 'POST /first') await service.first(user.email, Number((await readJson(req)).id));
    else if (route === 'PUT /settings') {
      const body = await readJson(req);
      await service.settings(user.email, body.startHour, body.endHour, body.dailyLimit);
    }
    else if (route === 'POST /test') {
      const template = await templateFor(deps.db, user.email);
      await service.sendTest(user.email, fillTemplate(template.whatsapp, 'Empresa de Teste', 'vi que vocês ainda não têm um site'));
    } else if (route === 'POST /now') {
      const body = await readJson(req);
      const row = await deps.db.get<Record<string, any>>(
        `SELECT b.* FROM businesses b WHERE b.id = ? AND b.whatsapp IS NOT NULL
           AND EXISTS (SELECT 1 FROM user_searches u WHERE u.search_id = b.search_id AND u.email = ?)`, Number(body.businessId), user.email);
      if (!row) return fail(404, 'Empresa não encontrada.');
      const business = withDiagnosis(row) as unknown as { id: number; name: string; whatsapp: string; pitch: string };
      const template = await templateFor(deps.db, user.email);
      await service.sendNow(user.email, business, text(body.message, 1000) || fillTemplate(template.whatsapp, business.name, business.pitch));
      return json({ ok: true, number: business.whatsapp });
    } else if (route === 'POST /send') {
      const { businessIds, messages } = await readJson(req);
      const approved = (id: number) => text((messages as Record<string, unknown> | undefined)?.[id], 1000);
      const ids = Array.isArray(businessIds) ? businessIds.filter(Number.isInteger).slice(0, 200) : [];
      const businesses: { id: number; name: string; whatsapp: string; pitch: string }[] = [];
      for (const id of ids) {
        // Only companies from this student's own searches.
        const business = await deps.db.get<Record<string, any>>(
          `SELECT b.* FROM businesses b WHERE b.id = ? AND b.whatsapp IS NOT NULL
             AND EXISTS (SELECT 1 FROM user_searches u WHERE u.search_id = b.search_id AND u.email = ?)`, id, user.email);
        if (business) businesses.push(withDiagnosis(business) as unknown as (typeof businesses)[number]);
      }
      const template = await templateFor(deps.db, user.email);
      return json(await service.enqueue(user.email, businesses, (b) => approved(b.id) || fillTemplate(template.whatsapp, b.name, b.pitch)));
    } else return null;
    return json({ ok: true });
  } catch (error) {
    if (error instanceof WhatsappError) return fail(error.status, error.message);
    console.error('whatsapp:', (error as Error).message);
    return fail(502, 'O WhatsApp não respondeu. Tente de novo.');
  }
};
