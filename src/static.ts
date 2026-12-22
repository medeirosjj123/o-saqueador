import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.ico': 'image/x-icon',
};

/** Serves a file from `root`. Only plain names are accepted, so nothing outside `root` is reachable. */
export async function serveStatic(root: URL, pathname: string): Promise<Response> {
  const path = pathname === '/' ? '/index.html' : pathname;
  const type = TYPES[extname(path)];
  if (!type || !/^(\/[a-z0-9_-]+(\.[a-z0-9_-]+)*)+$/i.test(path)) return new Response('Not found', { status: 404 });
  try {
    const file = fileURLToPath(new URL('.' + path, pathToFileURL(fileURLToPath(root))));
    return new Response(new Uint8Array(await readFile(file)), { headers: { 'content-type': type, 'cache-control': 'no-cache' } });
  } catch {
    return new Response('Not found', { status: 404 });
  }
}
