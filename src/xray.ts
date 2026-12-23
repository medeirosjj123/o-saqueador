import type { Deps, Route } from './app.ts';
import { requireUser } from './auth.ts';
import { visibleText } from './enrich/extract.ts';
import { fail, json } from './http.ts';
import { onPage } from './seo.ts';
import { instagramHandle } from './social.ts';
import { yearInBrazil } from './time.ts';

/**
 * The X-ray of a company: what its site says, how long it has existed and its Instagram. One step per request,
 * so the screen can show each one as it really finishes. Whatever is not found stays empty.
 */
export interface Facts {
  site?: { pages: number; title: string; description: string; h1: string[]; h2: string[]; text: string; cnpj: string | null; since: number | null; instagram: string | null };
  age?: { facts: string[] };
  instagram?: { handle: string | null; description: string | null };
}

const ABOUT = /sobre|quem[-_ ]?somos|empresa|hist[oó]ria|servi[cç]/i;

export function pickPages(html: string, base: string): string[] {
  const home = new URL(base);
  const found = new Set<string>();
  for (const [, href, label] of html.matchAll(/<a\s[^<>]{0,500}?href=["']([^"'<>]{1,300})["'][^<>]{0,500}>([^<]{0,120})/gi)) {
    if (!ABOUT.test(`${href} ${label}`)) continue;
    let url: URL;
    try { url = new URL(href!, home); } catch { continue; }
    url.hash = '';
    if (url.host !== home.host || !/^https?:$/.test(url.protocol) || url.pathname === home.pathname) continue;
    found.add(url.href);
    if (found.size === 2) break;
  }
  return [...found];
}

export const findCnpj = (text: string) => text.match(/\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/)?.[0].replace(/\D/g, '') ?? null;

export function findSince(text: string, thisYear: number) {
  const year = Number(text.match(/(?:desde|fundad[ao] em)\s+(?:o ano de\s+)?((?:19|20)\d{2})\b/i)?.[1]);
  return year && year <= thisYear ? year : null;
}

/** The start and the end: the footer is where the address and the company's data usually are. */
const excerpt = (text: string, size: number) => (text.length <= size ? text : `${text.slice(0, size * 0.7)} […] ${text.slice(-size * 0.3)}`);

async function readPages(deps: Deps, website: string | null): Promise<NonNullable<Facts['site']>> {
  const home = website && deps.readSite ? await deps.readSite(website).catch(() => null) : null;
  const others = home ? await Promise.all(pickPages(home.html, home.url).map((url) => deps.readSite!(url).catch(() => null))) : [];
  const pages = [home, ...others].filter((page) => page !== null);
  const html = pages.map((page) => page.html).join('\n');
  const texts = pages.map((page) => visibleText(page.html).replace(/\s+/g, ' ').trim());
  const all = texts.join(' ');
  const link = html.match(/https?:\/\/(?:www\.)?instagram\.com\/[^\s"'<>\\)]+/i)?.[0];
  return {
    pages: pages.length,
    ...(home ? onPage(home.html) : { title: '', description: '', h1: [], h2: [] }),
    // A share of each page, so a long home page does not push the others out.
    text: texts.map((text) => excerpt(text, pages.length > 1 ? 2200 : 4000)).join('\n').trim(),
    cnpj: findCnpj(all),
    since: findSince(all, yearInBrazil(deps.now())),
    instagram: link ? instagramHandle(link) : null,
  };
}

async function howOld(deps: Deps, website: string | null, site: NonNullable<Facts['site']>): Promise<NonNullable<Facts['age']>> {
  const get = deps.lookup ?? ((url: string, init?: RequestInit) => fetch(url, init));
  const ask = async (url: string) => {
    const res = await get(url, { headers: { accept: 'application/json', 'user-agent': 'Saqueador/1.0' }, signal: AbortSignal.timeout(12_000) });
    return res.ok ? ((await res.json()) as any) : null;
  };
  const host = website ? new URL(website).hostname.replace(/^www\./, '') : '';
  // Only the company's own .br address: a shared one (something.wixsite.com) says nothing about them.
  const own = /^[a-z0-9-]+\.(com|net|eco|ind|srv|emp)\.br$/.test(host);
  const [company, domain] = await Promise.all([
    site.cnpj ? ask(`https://brasilapi.com.br/api/cnpj/v1/${site.cnpj}`).catch(() => null) : null,
    own ? ask(`https://rdap.registro.br/domain/${host}`).catch(() => null) : null,
  ]);
  const opened = String(company?.data_inicio_atividade ?? '').slice(0, 4);
  const registered = String(domain?.events?.find((e: any) => e.eventAction === 'registration')?.eventDate ?? '').slice(0, 4);
  return {
    facts: [
      site.since ? `O site diz que atua desde ${site.since}` : '',
      /^\d{4}$/.test(opened) ? `CNPJ aberto em ${opened}` : '',
      /^\d{4}$/.test(registered) ? `Endereço do site registrado em ${registered}` : '',
    ].filter(Boolean),
  };
}

async function lookAtInstagram(deps: Deps, handle: string | null): Promise<NonNullable<Facts['instagram']>> {
  if (!handle || !/^[\w.]{1,30}$/.test(handle)) return { handle: null, description: null };
  const get = deps.lookup ?? ((url: string, init?: RequestInit) => fetch(url, init));
  // Instagram often refuses; the handle alone is still worth showing.
  const html = await get(`https://www.instagram.com/${handle}/`, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; Saqueador/1.0)' }, signal: AbortSignal.timeout(12_000) })
    .then((res) => (res.ok ? res.text() : '')).catch(() => '');
  const description = html.match(/<meta property="og:description" content="([^"]{1,500})"/i)?.[1];
  return { handle, description: description?.replace(/&#064;/g, '@').replace(/&amp;/g, '&').replace(/&quot;/g, '"') ?? null };
}

export async function factsOf(deps: Deps, businessId: number): Promise<Facts> {
  const row = await deps.db.get<{ data: string }>("SELECT data FROM xrays WHERE business_id = ? AND email = ''", businessId);
  return row ? (JSON.parse(row.data) as Facts) : {};
}

export const keep = (deps: Deps, businessId: number, email: string, data: unknown) =>
  deps.db.run('INSERT OR REPLACE INTO xrays(business_id, email, data, created_at) VALUES (?, ?, ?, ?)', businessId, email, JSON.stringify(data), deps.now());

export const xrayRoutes: Route = async (context) => {
  const { req, url, deps } = context;
  const target = url.pathname.match(/^\/api\/businesses\/(\d+)\/xray\/(site|age|instagram)$/);
  if (!target || req.method !== 'POST') return null;
  const user = await requireUser(context);
  if (user instanceof Response) return user;
  const row = await deps.db.get<{ id: number; website: string | null; instagram: string | null }>(
    'SELECT b.id, b.website, b.instagram FROM businesses b WHERE b.id = ? AND EXISTS (SELECT 1 FROM user_searches u WHERE u.search_id = b.search_id AND u.email = ?)',
    target[1], user.email);
  if (!row) return fail(404, 'Empresa não encontrada.');
  const step = target[2] as keyof Facts;
  const facts = await factsOf(deps, row.id);
  if (!facts[step]) {
    const site = facts.site ?? await readPages(deps, row.website);
    facts.site = site;
    if (step === 'age') facts.age = await howOld(deps, row.website, site);
    if (step === 'instagram') facts.instagram = await lookAtInstagram(deps, row.instagram ?? site.instagram);
    // A site that did not open is tried again next time.
    await keep(deps, row.id, '', site.pages || !row.website ? facts : { ...facts, site: undefined, age: undefined });
  }
  if (step === 'site') return json({ pages: facts.site!.pages, title: facts.site!.title });
  return json(facts[step]);
};
