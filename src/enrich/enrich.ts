import type { EnrichResult } from '../app.ts';
import { siteSignals } from '../diagnosis.ts';
import { extractContacts, visibleText } from './extract.ts';
import { fetchPage, type FetchOptions, type Page } from './fetch-site.ts';

export interface EnrichOptions { fetchOptions?: FetchOptions; readPage?: (url: string) => Promise<Page> }

/** Limits how many of the same kind of work run at once. */
export function limiter(max: number) {
  let active = 0;
  const waiting: (() => void)[] = [];
  return async <T>(work: () => Promise<T>): Promise<T> => {
    if (active >= max) await new Promise<void>((resolve) => waiting.push(resolve));
    else active++;
    try {
      return await work();
    } finally {
      const next = waiting.shift();
      if (next) next(); else active--;
    }
  };
}

/** Reads the home page and up to two contact pages. */
export function siteEnricher({ fetchOptions = {}, readPage = (url: string) => fetchPage(url, fetchOptions) }: EnrichOptions = {}) {
  const http = limiter(12);

  return async (website: string): Promise<EnrichResult> => {
    const first = await http(() => readPage(website)).catch(() => null);
    if (!first) return { status: 'failed' };
    const found = extractContacts(first.html, first.url);
    for (const link of found.contactLinks.slice(0, 2)) {
      if (found.email && found.whatsapp && found.instagram) break;
      try {
        const page = await http(() => readPage(link));
        const more = extractContacts(page.html, page.url);
        found.email ??= more.email;
        found.whatsapp ??= more.whatsapp;
        found.instagram ??= more.instagram;
        found.phone ??= more.phone;
      } catch { /* the home page already counts */ }
    }
    const { contactLinks, ...contacts } = found;
    const signals = siteSignals(first.html, first.url);
    return { status: 'ok', ...JSON.parse(JSON.stringify(contacts)), ...(signals ? { signals } : {}) };
  };
}
