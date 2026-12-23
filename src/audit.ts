import type { Deps, Route } from './app.ts';
import { requireUser } from './auth.ts';
import { fail, json } from './http.ts';
import { onPage } from './seo.ts';
import { factsOf, keep, pickPages } from './xray.ts';

/** The technical check behind the report. */
export interface Audit {
  page: {
    https: boolean; viewport: boolean; title: string; description: string; h1: number; noindex: boolean; canonical: boolean; schema: boolean;
    images: number; noAlt: number; og: { title: string; description: string; image: boolean };
  } | null;
  robots: boolean | null;
  blocked: boolean;
  sitemap: boolean | null;
  links: { checked: number; internal: Broken[]; external: Broken[] } | null;
}
interface Broken { url: string; why: string }

const MAX_LINKS = 50;

type Read = NonNullable<Deps['readSite']>;

/** Only "it is not there" counts: many sites refuse robots while working fine for people. */
function reason(error: any): string | null {
  const status = error?.status ?? Number(String(error?.message).match(/^status (\d{3})/)?.[1]);
  if (status === 404 || status === 410) return String(status);
  return error?.code === 'ENOTFOUND' ? 'o endereço não existe' : null;
}

/** true or false when the site answered, null when we could not tell. */
const exists = async (read: Read, url: string, looksRight: (html: string) => boolean): Promise<{ found: boolean | null; html: string }> => {
  try {
    const { html } = await read(url);
    return { found: looksRight(html), html };
  } catch (error) {
    return { found: reason(error) ? false : null, html: '' };
  }
};

const attribute = (tag: string, name: string) => tag.match(new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`, 'i'))?.[1] ?? '';

function inspect(url: string, html: string): NonNullable<Audit['page']> {
  const bare = html.replace(/<script\b(?![^<>]*ld\+json)[^]*?(?:<\/script>|$)/gi, ' ');
  const metas = [...bare.matchAll(/<meta\s[^<>]{0,1000}>/gi)].map((m) => m[0]);
  const meta = (key: string) => attribute(metas.find((tag) => [attribute(tag, 'name'), attribute(tag, 'property')].includes(key)) ?? '', 'content');
  const images = [...bare.matchAll(/<img\b[^<>]{0,2000}>/gi)].map((m) => m[0]);
  const { title, description, h1 } = onPage(html);
  return {
    https: url.startsWith('https://'),
    viewport: /<meta[^<>]{0,200}name=["']?viewport/i.test(bare),
    title, description, h1: h1.length,
    noindex: /noindex/i.test(meta('robots')),
    canonical: /<link[^<>]{0,500}rel=["']?canonical/i.test(bare),
    // A business, an organisation or one of their kinds, described for machines.
    schema: /"@type"\s*:\s*"[^"]*(?:Business|Organization|Service|Store|Restaurant|Clinic|Dentist)/i.test(html) || /itemtype=["'][^"']*(?:Business|Organization)/i.test(bare),
    images: images.length,
    noAlt: images.filter((tag) => !/\salt\s*=\s*["'][^"']+["']/i.test(tag)).length,
    og: { title: meta('og:title'), description: meta('og:description'), image: !!meta('og:image') },
  };
}

function linksOf(pages: { url: string; html: string }[]) {
  const found = new Set<string>();
  for (const page of pages) {
    for (const [, href] of page.html.matchAll(/<a\s[^<>]{0,500}?href=["']([^"'<>]{1,500})["']/gi)) {
      try {
        const url = new URL(href!.replace(/&amp;/g, '&'), page.url);
        url.hash = '';
        // Cloudflare's own addresses (the hidden e-mail) answer 404 to robots and work for people.
        if (/^https?:$/.test(url.protocol) && !url.pathname.startsWith('/cdn-cgi/')) found.add(url.href);
      } catch { /* not an address */ }
    }
  }
  return [...found].slice(0, MAX_LINKS);
}

async function checkSite(read: Read, website: string): Promise<Audit> {
  const home = await read(website).catch(() => null);
  if (!home?.html) return { page: null, robots: null, blocked: false, sitemap: null, links: null };
  const others = await Promise.all(pickPages(home.html, home.url).map((url) => read(url).catch(() => null)));
  const pages = [home, ...others.filter((page) => page !== null)];
  const origin = new URL(home.url).origin;
  const robots = await exists(read, `${origin}/robots.txt`, (text) => /user-agent\s*:/i.test(text));
  // The group for every robot, up to the next one, refusing the whole site.
  const everyone = robots.html.split(/^\s*user-agent\s*:/im).find((group) => /^\s*\*/.test(group)) ?? '';
  const declared = robots.html.match(/^\s*sitemap\s*:\s*(\S+)/im)?.[1];
  // A missing file often answers with the site's own page.
  const notAPage = (html: string) => !/<(?:html|body|title|h1)\b/i.test(html);
  let sitemap = await exists(read, declared ?? `${origin}/sitemap.xml`, notAPage);
  if (sitemap.found === false) sitemap = await exists(read, `${origin}/sitemap_index.xml`, notAPage);

  const all = linksOf(pages);
  const internal: Broken[] = [];
  const external: Broken[] = [];
  const host = new URL(home.url).host.replace(/^www\./, '');
  const waiting = [...all];
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let url = waiting.shift(); url; url = waiting.shift()) {
      const why = await read(url).then(() => null, reason);
      if (why) (new URL(url).host.replace(/^www\./, '') === host ? internal : external).push({ url, why });
    }
  }));
  return {
    page: inspect(home.url, home.html),
    robots: robots.found,
    blocked: /^\s*disallow\s*:\s*\/\s*$/im.test(everyone) && !/^\s*allow\s*:/im.test(everyone),
    sitemap: sitemap.found,
    links: { checked: all.length, internal, external },
  };
}

export const auditRoutes: Route = async (context) => {
  const { req, url, deps } = context;
  const target = url.pathname.match(/^\/api\/businesses\/(\d+)\/audit$/);
  if (!target || req.method !== 'POST') return null;
  const user = await requireUser(context);
  if (user instanceof Response) return user;
  const row = await deps.db.get<{ id: number; website: string | null }>(
    `SELECT b.id, b.website FROM businesses b
     WHERE b.id = ? AND EXISTS (SELECT 1 FROM user_searches u WHERE u.search_id = b.search_id AND u.email = ?)`, target[1], user.email);
  if (!row) return fail(404, 'Empresa não encontrada.');

  if (!row.website || !deps.readSite) return json({ page: null, robots: null, blocked: false, sitemap: null, links: null } satisfies Audit);
  const facts = (await factsOf(deps, row.id)) as { audit?: Audit };
  if (facts.audit) return json(facts.audit);
  const audit = await checkSite(deps.readSite, row.website);
  // A site that did not open is tried again next time.
  if (audit.page) await keep(deps, row.id, '', { ...(await factsOf(deps, row.id)), audit });
  return json(audit);
};
