import type { SeoReport } from './app.ts';
import { visibleText } from './enrich/extract.ts';
import { fetchPage, type Page } from './enrich/fetch-site.ts';

const entities = (value: string) => value.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, ' ')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Math.min(Number(n), 0x10ffff)));
const clean = (value: string) => entities(value.replace(/<[^<>]*>/g, ' ')).replace(/\s+/g, ' ').trim().slice(0, 300);

/** Text between each opening and closing tag. Scans forward only, so broken markup cannot make it slow. */
function tags(html: string, lower: string, name: string) {
  const out: string[] = [];
  let at = 0;
  while (out.length < 20) {
    const open = lower.indexOf(`<${name}`, at);
    if (open < 0) break;
    const start = lower.indexOf('>', open) + 1;
    const end = lower.indexOf(`</${name}>`, start);
    if (!start || end < 0) break;
    const text = clean(html.slice(start, Math.min(end, start + 2000)));
    if (text) out.push(text);
    at = end + 1;
  }
  return out;
}

export function onPage(raw: string) {
  // Headings written inside scripts are not on the page.
  const html = raw.replace(/<script\b[^]*?(?:<\/script>|$)/gi, ' ');
  const lower = html.toLowerCase();
  const meta = [...html.matchAll(/<meta\s[^<>]{0,1000}>/gi)].map((m) => m[0]).find((m) => /name=["']description["']/i.test(m));
  return {
    title: tags(html, lower, 'title')[0] ?? '',
    description: clean(meta?.match(/content="([^"]*)"|content='([^']*)'/i)?.slice(1).find(Boolean) ?? ''),
    h1: tags(html, lower, 'h1'),
    h2: tags(html, lower, 'h2').slice(0, 8),
  };
}

interface Tools { readPage?: (url: string) => Promise<Page>; fetch?: typeof fetch }

/** What the report grades, and the page loading frame by frame. */
function measures(audits: any) {
  if (!['largest-contentful-paint', 'total-byte-weight', 'screenshot-thumbnails'].some((name) => audits[name]?.numericValue !== undefined || audits[name]?.details)) return {};
  const number = (name: string): number | null => (typeof audits[name]?.numericValue === 'number' ? audits[name].numericValue : null);
  const picture = (data: unknown): data is string => typeof data === 'string' && data.startsWith('data:image/');
  return {
    lcp: number('largest-contentful-paint'),
    cls: number('cumulative-layout-shift'),
    bytes: number('total-byte-weight'),
    heavy: ((audits['total-byte-weight']?.details?.items ?? []) as any[]).slice(0, 5).map((item) => ({ url: String(item.url).slice(0, 300), bytes: Number(item.totalBytes) || 0 })),
    film: ((audits['screenshot-thumbnails']?.details?.items ?? []) as any[]).filter((item) => picture(item.data)).slice(0, 8).map((item) => ({ at: Number(item.timing) || 0, data: item.data as string })),
  };
}

/** The page's own tags plus Google's PageSpeed (mobile). Either half may be missing. */
export function seoAnalyzer(env: Record<string, string | undefined>, { readPage = fetchPage, fetch: call = fetch }: Tools = {}) {
  async function speed(website: string): Promise<SeoReport['speed']> {
    const url = new URL('https://www.googleapis.com/pagespeedonline/v5/runPagespeed');
    url.search = new URLSearchParams([['url', website], ['strategy', 'mobile'], ['category', 'performance'], ['category', 'seo'], ['locale', 'pt-BR'],
      ...(env.PSI_API_KEY ? [['key', env.PSI_API_KEY]] : [])]).toString();
    const res = await call(url, { signal: AbortSignal.timeout(75_000) });
    if (!res.ok) return null;
    const result = ((await res.json()) as any).lighthouseResult;
    const score = (name: string) => Math.round((result?.categories?.[name]?.score ?? NaN) * 100);
    const report = { performance: score('performance'), seo: score('seo'), loading: result?.audits?.['largest-contentful-paint']?.displayValue ?? '' };
    // Google's own picture of the page on a phone.
    const shot = result?.audits?.['final-screenshot']?.details?.data;
    return Number.isNaN(report.performance) || Number.isNaN(report.seo) ? null
      : { ...report, ...(typeof shot === 'string' && shot.startsWith('data:image/') ? { screenshot: shot } : {}), ...measures(result?.audits ?? {}) };
  }

  return async (website: string): Promise<SeoReport> => {
    const [page, scores] = await Promise.all([
      // The same guarded download used to look for contacts.
      readPage(website).then((p) => visibleText(p.html) || /<title/i.test(p.html) ? onPage(p.html) : null).catch(() => null),
      speed(website).catch(() => null),
    ]);
    return { page, speed: scores };
  };
}
