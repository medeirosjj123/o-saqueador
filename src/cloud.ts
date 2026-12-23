import { ensureAdmin } from './admin.ts';
import { proposalWriter } from './agent.ts';
import { liveKeys } from './keys-store.ts';
import type { Deps } from './app.ts';
import { d1Db, type D1 } from './db-d1.ts';
import { siteEnricher } from './enrich/enrich.ts';
import { readWebPage } from './enrich/fetch-web.ts';
import { fail, maxBody } from './http.ts';
import { buildApp } from './routes.ts';
import { mapsSearcher } from './search/dataforseo.ts';
import { geocoder } from './search/geocode.ts';
import { serperSearcher } from './search/serper.ts';
import { serpPrinter } from './search/serp.ts';
import { seoAnalyzer } from './seo.ts';
import { cloudWhatsapp } from './whatsapp/cloud.ts';

export interface CloudEnv {
  DB: D1;
  PUBLIC_URL: string;
  ADMIN_EMAIL: string;
  /** The object holding the antenna's wire. Without it (or its secret) there is no WhatsApp. */
  ANTENNA?: { idFromName(name: string): unknown; get(id: unknown): { ask(cmd: string, args: Record<string, unknown>): Promise<any>; fetch(request: Request): Promise<Response> } };
  ANTENNA_SECRET?: string;
  /** Encrypts the students' Serper keys. */
  KEY_SECRET: string;
  [name: string]: unknown;
}

/**
 * The app as a Cloudflare Worker. WhatsApp needs a connection that stays open, so it is not part of it,
 * and neither is the local sign-in without a code. Workers cannot share a pending answer between two
 * requests, so everything that holds one is built for each call.
 */
export const antennaOf = (env: CloudEnv) => env.ANTENNA!.get(env.ANTENNA!.idFromName('antena'));

/** WhatsApp as seen from the Worker: the same service, asking the antenna through its object. */
export const whatsappOf = (env: CloudEnv, background: (work: Promise<unknown>) => void) =>
  env.ANTENNA && env.ANTENNA_SECRET ? cloudWhatsapp({
    db: d1Db(env.DB), now: Date.now, background,
    call: (cmd, args) => antennaOf(env).ask(cmd, args),
  }) : undefined;

export const keysOf = (env: CloudEnv) => liveKeys(d1Db(env.DB), env.KEY_SECRET, env as unknown as Record<string, string | undefined>);

export function createCloudApp(env: CloudEnv, over: Partial<Deps> & Pick<Deps, 'sendEmail'>, keys = keysOf(env)) {
  const vars = keys.vars;
  const db = d1Db(env.DB);
  const deps: Deps = {
    db,
    env: { PUBLIC_URL: env.PUBLIC_URL, ADMIN_EMAIL: env.ADMIN_EMAIL },
    now: Date.now,
    geocode: (region) => geocoder(vars, (input, init) => fetch(input, init))(region),
    searchMaps: mapsSearcher(vars),
    serpPrint: serpPrinter(vars),
    searchSerper: serperSearcher((input, init) => fetch(input, init)),
    secretKey: env.KEY_SECRET,
    seo: seoAnalyzer(vars, { readPage: (url) => readWebPage(url), fetch: (input, init) => fetch(input, init) }),
    enrich: (website) => siteEnricher({ readPage: (url) => readWebPage(url) })(website),
    readSite: (url) => readWebPage(url),
    writeProposal: proposalWriter(vars),
    ...over,
  };
  const app = buildApp(deps, { share: false });
  let admin: Promise<void> | undefined;

  return async (request: Request): Promise<Response> => {
    let response: Response;
    try {
      await (admin ??= ensureAdmin(db, env.ADMIN_EMAIL, deps.now()).catch((error) => { admin = undefined; throw error; }));
      await keys.refresh();
      const headers = new Headers(request.headers);
      // Cloudflare sets this one; whatever the visitor sent as x-client-ip is overwritten.
      headers.set('x-client-ip', headers.get('cf-connecting-ip') ?? '');
      const body = request.method === 'GET' || request.method === 'HEAD' ? undefined : await request.arrayBuffer();
      response = body && body.byteLength > maxBody(new URL(request.url).pathname) ? new Response(null, { status: 413 })
        : await app(new Request(request.url, { method: request.method, headers, body }));
    } catch (error) {
      console.error(error);
      response = fail(500, 'O Saqueador tropeçou. Tente de novo.');
    }
    const out = new Response(response.body, response);
    out.headers.set('x-content-type-options', 'nosniff');
    out.headers.set('referrer-policy', 'same-origin');
    return out;
  };
}

/** Searches cut off in the middle (a request that died) would keep counting against the student. */
export async function dropStuckSearches(d1: D1, now: number) {
  const old = now - 5 * 60_000;
  await d1Db(d1).batch([
    ["DELETE FROM user_searches WHERE created_at < ? AND (search_id IS NULL OR search_id IN (SELECT id FROM searches WHERE status = 'pending'))", [old]],
    ["DELETE FROM searches WHERE status = 'pending' AND created_at < ?", [old]],
  ]);
}
