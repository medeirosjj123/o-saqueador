import type { Extra, Signals } from './app.ts';
import { visibleText } from './enrich/extract.ts';

/** What the home page has. null for Pixel and Analytics means we cannot tell. */
export function siteSignals(html: string, url: string): Signals | null {
  // A shell drawn by JavaScript says nothing about the site.
  if (visibleText(html).trim().length < 200) return null;
  const lower = html.toLowerCase();
  const tagManager = /googletagmanager\.com\/gtm\.js|['"]gtm-[a-z0-9]{4,}/.test(lower);
  const known = (found: boolean) => found || (tagManager ? null : false);
  return {
    mobile: /<meta[^<>]{0,200}name=["']?viewport/.test(lower),
    https: url.startsWith('https://'),
    pixel: known(/connect\.facebook\.net|fbq\(/.test(lower)),
    analytics: known(/googletagmanager\.com\/gtag|google-analytics\.com|gtag\(/.test(lower)),
    whatsapp: /wa\.me\/|api\.whatsapp\.com|whatsapp\.com\/send|wa\.link\//.test(lower),
  };
}

export interface Diagnosable { website: string | null; rating: number | null; votes: number | null; extra: Extra | null; signals: Signals | null }

/** The problems worth selling a fix for, in order, and the opening line for the first one that is safe to say. */
export function diagnose(b: Diagnosable) {
  const e = b.extra ?? {};
  const s = b.website ? b.signals : null;
  const rules: [boolean, string, number, string?][] = [
    [!b.website, 'sem site', 3, 'vi que vocês ainda não têm um site'],
    [e.claimed === false, 'perfil do Google sem dono', 2, 'vi que o perfil de vocês no Google ainda não foi reivindicado'],
    [(b.votes ?? 0) < 10, 'poucas avaliações', 2, 'vi que o perfil de vocês no Google ainda tem poucas avaliações'],
    [b.rating !== null && b.rating < 4, 'nota baixa', 1],
    [e.photos !== undefined && e.photos < 5, 'poucas fotos', 1],
    [e.hours === false, 'sem horário no Google', 1],
    [s?.mobile === false, 'ruim no celular', 2, 'vi que o site de vocês não se ajusta bem ao celular'],
    [s?.https === false, 'site abre sem HTTPS', 1],
    [s?.pixel === false, 'sem Pixel do Meta', 1],
    [s?.analytics === false, 'sem Google Analytics', 1],
    [s?.whatsapp === false, 'site sem botão de WhatsApp', 1],
  ];
  const found = rules.filter(([is]) => is);
  const weight = found.reduce((sum, [, , w]) => sum + w, 0);
  return {
    problems: found.map(([, name]) => name),
    heat: weight >= 4 ? 'quente' : weight >= 2 ? 'morno' : null,
    pitch: found.find(([, , , line]) => line)?.[3] ?? 'vi uma oportunidade para trazer mais clientes para vocês',
  };
}

const parse = <T>(value: unknown): T | null => (typeof value === 'string' ? (JSON.parse(value) as T) : null);

/** A database row, as the page and the messages use it. */
export function withDiagnosis<T extends Record<string, any>>(row: T) {
  const extra = parse<Extra>(row.extra);
  const signals = parse<Signals>(row.signals);
  const { seo, ...rest } = row;
  return { ...rest, extra, signals, ...diagnose({ website: row.website, rating: row.rating, votes: row.votes, extra, signals }) };
}

export const fillTemplate = (template: string, name: string, pitch: string) =>
  template.replaceAll('{empresa}', () => name).replaceAll('{problema}', () => pitch);
