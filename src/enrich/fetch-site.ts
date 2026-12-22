import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import { checkedUrl, guardedLookup, isPublicAddress, type Allow } from './url-guard.ts';

export interface FetchOptions { allow?: Allow; ports?: number[]; timeoutMs?: number }
export interface Page { url: string; html: string }

const MAX_BYTES = 1_500_000;

function get(url: URL, allow: Allow, signal: AbortSignal): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const send = url.protocol === 'https:' ? httpsRequest : httpRequest;
    send(url, {
      lookup: guardedLookup(allow),
      signal,
      agent: false,
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; Saqueador/1.0)', accept: 'text/html', 'accept-language': 'pt-BR', 'accept-encoding': 'gzip, deflate, br' },
    }, resolve).on('error', reject).end();
  });
}

function readHtml(res: IncomingMessage): Promise<string> {
  const encoding = res.headers['content-encoding'];
  const stream = encoding === 'gzip' ? res.pipe(createGunzip()) : encoding === 'br' ? res.pipe(createBrotliDecompress())
    : encoding === 'deflate' ? res.pipe(createInflate()) : res;
  const charset = res.headers['content-type']?.match(/charset=([\w-]+)/i)?.[1] ?? 'utf-8';
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let finished = false;
    const stop = () => {
      finished = true;
      // The decompressor keeps inflating what it already has unless it is destroyed too.
      stream.removeAllListeners('data');
      if (stream !== res) stream.destroy();
      res.destroy();
    };
    const fail = (error: Error) => {
      if (finished) return;
      stop();
      reject(error);
    };
    const done = () => {
      if (finished) return;
      stop();
      const bytes = Buffer.concat(chunks).subarray(0, MAX_BYTES);
      let decoder: TextDecoder;
      try { decoder = new TextDecoder(charset); } catch { decoder = new TextDecoder(); }
      resolve(decoder.decode(bytes));
    };
    stream.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
      size += chunk.length;
      if (size >= MAX_BYTES) done();
    });
    stream.on('end', done);
    stream.on('error', fail);
    res.on('error', fail);
    res.on('aborted', () => fail(new Error('connection closed')));
  });
}

/** Downloads one page, following redirects, with every hop checked. Throws on anything but a 2xx. */
export async function fetchPage(raw: string, options: FetchOptions = {}): Promise<Page> {
  const { allow = isPublicAddress, ports = [80, 443], timeoutMs = 8000 } = options;
  const signal = AbortSignal.timeout(timeoutMs);
  let url = checkedUrl(raw, allow, ports);
  try {
    for (let hop = 0; hop < 5; hop++) {
      const res = await get(url, allow, signal);
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400 && res.headers.location) {
        res.destroy();
        url = checkedUrl(new URL(res.headers.location, url).href, allow, ports);
        continue;
      }
      if (status < 200 || status >= 300) {
        res.destroy();
        throw Object.assign(new Error(`status ${status}`), { status });
      }
      if (!/text\/html|xhtml|text\/plain/i.test(res.headers['content-type'] ?? 'text/html')) {
        res.destroy();
        return { url: url.href, html: '' };
      }
      return { url: url.href, html: await readHtml(res) };
    }
    throw new Error('too many redirects');
  } catch (error) {
    if (signal.aborted) throw new Error('timeout');
    throw error;
  }
}
