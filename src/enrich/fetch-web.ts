import type { Page } from './fetch-site.ts';

const MAX_BYTES = 1_500_000;

/**
 * fetchPage for Cloudflare Workers. There is no internal network to reach from there
 * (global_fetch_strictly_public), so only the scheme and port are checked.
 */
export async function readWebPage(raw: string, request: typeof fetch = fetch): Promise<Page> {
  const url = new URL(raw);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('blocked scheme');
  if (url.port && url.port !== '80' && url.port !== '443') throw new Error('blocked port');
  const res = await request(url.href, {
    signal: AbortSignal.timeout(8000),
    headers: { 'user-agent': 'Mozilla/5.0 (compatible; Saqueador/1.0)', accept: 'text/html', 'accept-language': 'pt-BR' },
  });
  const finalUrl = res.url || url.href;
  const type = res.headers.get('content-type') ?? 'text/html';
  if (!res.ok || !/text\/html|xhtml|text\/plain/i.test(type)) {
    await res.body?.cancel();
    if (!res.ok) throw new Error(`status ${res.status}`);
    return { url: finalUrl, html: '' };
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = res.body!.getReader();
  while (size < MAX_BYTES) {
    const { value, done } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.length;
  }
  await reader.cancel().catch(() => {});
  const bytes = new Uint8Array(size);
  chunks.reduce((at, chunk) => (bytes.set(chunk, at), at + chunk.length), 0);
  let decoder: TextDecoder;
  try { decoder = new TextDecoder(type.match(/charset=([\w-]+)/i)?.[1] ?? 'utf-8'); } catch { decoder = new TextDecoder(); }
  return { url: finalUrl, html: decoder.decode(bytes.subarray(0, MAX_BYTES)) };
}
