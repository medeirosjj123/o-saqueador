import { cleanOffer, describeOffer, readOffer } from '../public/offer.js';
import { compare } from '../public/compare.js';
import { solves } from '../public/fit.js';
import { AgentError, type ProposalInput } from './agent.ts';
import type { Route } from './app.ts';
import { requireUser } from './auth.ts';
import { withDiagnosis } from './diagnosis.ts';
import { visibleText } from './enrich/extract.ts';
import { fail, json, readJson } from './http.ts';
import { onPage } from './seo.ts';
import { getSetting } from './settings.ts';
import { monthInBrazil } from './time.ts';
import { factsOf, keep } from './xray.ts';

const OPT_OUT = 'Se não quiser receber mensagens, responda PARAR.';

/** The agent: reads the company's site and writes a first message for the student to approve. */
export const proposalRoutes: Route = async (context) => {
  const { req, url, deps } = context;
  const target = url.pathname.match(/^\/api\/businesses\/(\d+)\/proposal$/);
  if (url.pathname !== '/api/offer' && !(target && (req.method === 'POST' || req.method === 'GET'))) return null;
  const user = await requireUser(context);
  if (user instanceof Response) return user;
  const offerOf = async () => readOffer((await deps.db.get<{ offer: string }>('SELECT offer FROM profiles WHERE email = ?', user.email))?.offer);

  if (url.pathname === '/api/offer') {
    if (req.method === 'GET') return json({ offer: await offerOf() });
    if (req.method !== 'PUT') return null;
    const offer = cleanOffer(await readJson(req));
    if (!offer) return fail(400, 'Escolha o que você vende e marque ou escreva pelo menos um diferencial.');
    await deps.db.run('INSERT OR REPLACE INTO profiles(email, offer) VALUES (?, ?)', user.email, JSON.stringify(offer));
    return json({ offer });
  }

  const row = await deps.db.get<Record<string, any>>(
    'SELECT b.* FROM businesses b WHERE b.id = ? AND EXISTS (SELECT 1 FROM user_searches u WHERE u.search_id = b.search_id AND u.email = ?)',
    target![1], user.email);
  if (!row) return fail(404, 'Empresa não encontrada.');
  if (req.method === 'GET') {
    const saved = await deps.db.get<{ data: string }>('SELECT data FROM xrays WHERE business_id = ? AND email = ?', row.id, user.email);
    return json({ answer: saved ? JSON.parse(saved.data) : null });
  }
  const offer = await offerOf();
  if (!offer) return fail(400, 'Diga primeiro o que você vende, em Configurações, Agente.');
  if (!deps.writeProposal) return fail(503, 'O agente ainda não foi ligado.');

  // Reserved before asking, so two clicks cannot pass the limit together; given back if it fails.
  const month = monthInBrazil(deps.now());
  const reserved = await deps.db.run('INSERT INTO proposals(email, business_id, month, created_at) VALUES (?, ?, ?, ?)', user.email, row.id, month, deps.now());
  const giveBack = () => deps.db.run('DELETE FROM proposals WHERE id = ?', reserved.lastId);
  const used = (await deps.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM proposals WHERE email = ? AND month = ?', user.email, month))!.n;
  const limit = await getSetting(deps.db, 'monthly_proposals');
  if (used > limit) {
    await giveBack();
    return fail(429, `Você usou as ${limit} propostas deste mês.`);
  }

  const business = withDiagnosis(row) as unknown as { name: string; website: string | null; extra: { category?: string } | null; problems: string[] };
  const facts = await factsOf(deps, row.id);
  // Without the X-ray (the batch button), the home page is read here.
  let site: ProposalInput['site'] = facts.site?.text ? facts.site : null;
  if (!site) {
    const page = business.website && deps.readSite ? await deps.readSite(business.website).catch(() => null) : null;
    const words = page ? visibleText(page.html).replace(/\s+/g, ' ').trim().slice(0, 3000) : '';
    site = page && words ? { ...onPage(page.html), text: words } : null;
  }
  const neighbours = await deps.db.all<{ id: number; name: string; rating: number | null; votes: number | null; website: string | null }>(
    'SELECT id, name, rating, votes, website FROM businesses WHERE search_id = ? ORDER BY id', row.search_id);
  const { handle, description } = facts.instagram ?? {};
  const speed = row.seo ? (JSON.parse(row.seo).speed?.performance as number | undefined) : undefined;
  const slow = speed !== undefined && speed < 70 ? [`site lento no celular: nota ${speed} de 100 no teste do Google`] : [];
  try {
    const proposal = await deps.writeProposal({
      name: business.name, category: business.extra?.category, offer: describeOffer(offer), problems: [...business.problems, ...slow].filter((problem) => solves(offer.service, problem, offer.points)),
      site: site && { title: site.title, description: site.description, h1: site.h1, h2: site.h2, text: site.text },
      facts: facts.age?.facts ?? [],
      ...(handle ? { instagram: `@${handle}${description ? `: ${description}` : ''}` } : {}),
      comparison: compare(row as { id: number; rating: number | null; votes: number | null; website: string | null }, neighbours)?.gaps.filter((gap) => solves(offer.service, gap, offer.points)) ?? [],
    }, (await getSetting(deps.db, 'ai_openai')) ? 'openai' : 'anthropic');
    const answer = { summary: proposal.summary ?? '', weakness: proposal.weakness, message: `${proposal.message}\n\n${OPT_OUT}`, left: limit - used };
    await keep(deps, row.id, user.email, answer);
    return json(answer);
  } catch (error) {
    await giveBack();
    if (error instanceof AgentError) return fail(error.status, error.message);
    console.error('agente:', (error as Error).message);
    return fail(502, 'O agente não conseguiu escrever agora. Tente de novo.');
  }
};
