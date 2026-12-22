import { whatsappFromLink } from '../phone.ts';
import { instagramHandle } from '../social.ts';

export interface Found { whatsapp?: string; email?: string; instagram?: string; phone?: string; contactLinks: string[] }

const JUNK_EMAIL = /(^(seu|seunome|email|nome|usuario|user|exemplo|example|teste)@)|@(exemplo|example|email|seudominio|dominio|domain)\.|sentry|wixpress|\.(png|jpe?g|gif|webp|svg|css|js)$/i;

const decode = (value: string) => value
  .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(Math.min(parseInt(hex, 16), 0x10ffff)))
  .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Math.min(Number(dec), 0x10ffff)))
  .replace(/&amp;/g, '&')
  .replace(/\\u([0-9a-f]{4})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
  .replace(/%20/g, ' ')
  .replace(/\\\//g, '/');

/** The text a person would see. Scans once, so broken markup cannot make it slow. */
export function visibleText(html: string): string {
  const lower = html.toLowerCase();
  let out = '';
  let at = 0;
  while (at < html.length) {
    const open = html.indexOf('<', at);
    if (open < 0) return out + html.slice(at);
    out += html.slice(at, open);
    const skip = lower.startsWith('<script', open) ? '</script>' : lower.startsWith('<style', open) ? '</style>' : '>';
    const close = lower.indexOf(skip, open);
    if (close < 0) return out;
    at = close + skip.length;
  }
  return out;
}

export function extractContacts(rawHtml: string, baseUrl: string): Found {
  const html = decode(rawHtml);
  const base = new URL(baseUrl);
  const domain = base.hostname.replace(/^www\./, '');
  const found: Found = { contactLinks: [] };

  const emails = (html.match(/(?<![a-z0-9._%+-])[a-z0-9._%+-]{1,64}@(?:[a-z0-9-]{1,63}\.){1,6}[a-z]{2,10}/gi) ?? [])
    .map((e) => e.toLowerCase()).filter((e) => !JUNK_EMAIL.test(e));
  const email = emails.find((e) => e.endsWith('@' + domain)) ?? emails[0];
  if (email) found.email = email;

  for (const [link] of html.matchAll(/https?:\/\/(?:www\.)?(?:wa\.me|api\.whatsapp\.com|web\.whatsapp\.com|instagram\.com)\/[^\s"'<>\\)]*/gi)) {
    found.whatsapp ??= whatsappFromLink(link) ?? undefined;
    found.instagram ??= instagramHandle(link) ?? undefined;
  }
  const tel = html.match(/href=["']tel:([+\d\s().-]{8,20})["']/i)?.[1];
  if (tel) found.phone = tel.trim();

  for (const [, href] of html.matchAll(/<a\s[^<>]{0,500}?href=["']([^"'#<>]{1,500})["']/gi)) {
    if (!/contato|contact|fale-?conosco/i.test(href!)) continue;
    let url: URL;
    try { url = new URL(href!, base); } catch { continue; }
    if (url.hostname.replace(/^www\./, '') === domain && /^https?:$/.test(url.protocol) && !found.contactLinks.includes(url.href)) {
      found.contactLinks.push(url.href);
    }
  }
  return found;
}
