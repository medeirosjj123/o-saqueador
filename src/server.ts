import { createServer } from 'node:http';
import { ensureAdmin } from './admin.ts';
import { proposalWriter } from './agent.ts';
import { maxBody } from './http.ts';
import { fetchPage } from './enrich/fetch-site.ts';
import { keyTester } from './key-test.ts';
import { liveKeys } from './keys-store.ts';
import { mailer } from './mailer.ts';
import { localUser, missingSettings } from './config.ts';
import { openSqlite } from './db-sqlite.ts';
import { emailSender } from './email.ts';
import { siteEnricher } from './enrich/enrich.ts';
import { buildApp } from './routes.ts';
import { mapsSearcher } from './search/dataforseo.ts';
import { geocoder } from './search/geocode.ts';
import { recoverPending } from './search/service.ts';
import { serpPrinter } from './search/serp.ts';
import { seoAnalyzer } from './seo.ts';
import { serperSearcher } from './search/serper.ts';
import { serveStatic } from './static.ts';
import { baileysConnector } from './whatsapp/baileys.ts';
import { whatsappService } from './whatsapp/service.ts';

const env = process.env;
const missing = missingSettings(env);
if (missing.length) throw new Error(`Faltam variáveis: ${missing.join(', ')} (veja .dev.vars.example).`);
const db = openSqlite(env.DB_PATH || 'data/saqueador.db');
await recoverPending(db);
if (env.ADMIN_EMAIL) await ensureAdmin(db, env.ADMIN_EMAIL, Date.now());

// Optional: without a secret to encrypt the sessions, the WhatsApp feature stays off.
const whatsapp = env.WA_SECRET ? whatsappService({ db, connector: baileysConnector(db, env.WA_SECRET), now: Date.now }) : undefined;
await whatsapp?.recover();
if (whatsapp) {
  setInterval(() => void whatsapp.closeIdle().catch((e) => console.error('whatsapp idle:', e.message)), 60_000).unref();
  setInterval(() => void whatsapp.resume().catch((e) => console.error('whatsapp resume:', e.message)), 10 * 60_000).unref();
}

const keys = liveKeys(db, env.WA_SECRET, env);
await keys.refresh();
const sendEmail = mailer(keys.vars, emailSender(env));
const app = buildApp({
  whatsapp,
  readSite: (url) => fetchPage(url),
  writeProposal: proposalWriter(keys.vars),
  testKey: keyTester(keys.vars, env.ADMIN_EMAIL!),
  db,
  env: { PUBLIC_URL: env.PUBLIC_URL!, ADMIN_EMAIL: env.ADMIN_EMAIL, localUser: localUser(env) },
  now: Date.now,
  sendEmail,
  geocode: geocoder(keys.vars),
  searchMaps: mapsSearcher(keys.vars),
  serpPrint: serpPrinter(keys.vars),
  searchSerper: serperSearcher(),
  secretKey: env.WA_SECRET,
  seo: seoAnalyzer(keys.vars),
  enrich: siteEnricher(),
});
const publicDir = new URL('../public/', import.meta.url);
const SECURITY = {
  'content-security-policy': "default-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: https://*.googleusercontent.com; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'same-origin',
};

createServer(async (incoming, outgoing) => {
  try {
    const url = new URL(incoming.url ?? '/', env.PUBLIC_URL);
    let response: Response;
    if (url.pathname.startsWith('/api/')) {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of incoming) {
        size += chunk.length;
        if (size > maxBody(new URL(incoming.url ?? '/', 'http://x').pathname)) return void outgoing.writeHead(413).end();
        chunks.push(chunk);
      }
      const headers = new Headers();
      for (const [key, value] of Object.entries(incoming.headers)) if (typeof value === 'string') headers.set(key, value);
      // The last entry is the one our reverse proxy added; earlier ones can be forged.
      const forwarded = headers.get('x-forwarded-for')?.split(',').at(-1)?.trim();
      headers.set('x-client-ip', forwarded || incoming.socket.remoteAddress || '');
      const hasBody = incoming.method !== 'GET' && incoming.method !== 'HEAD';
      await keys.refresh();
      response = await app(new Request(url, { method: incoming.method, headers, body: hasBody ? Buffer.concat(chunks) : undefined }));
    } else {
      response = await serveStatic(publicDir, incoming.url!.split('?')[0]!);
    }
    outgoing.writeHead(response.status, { ...SECURITY, ...Object.fromEntries(response.headers) });
    outgoing.end(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    console.error(error);
    if (!outgoing.headersSent) outgoing.writeHead(500);
    outgoing.end();
  }
}).listen(Number(env.PORT) || 3000, env.HOST || '127.0.0.1', () => console.log(`O Saqueador está a postos em ${env.PUBLIC_URL}`));
