import { env, waitUntil } from 'cloudflare:workers';
import { antennaOf, createCloudApp, dropStuckSearches, keysOf, whatsappOf, type CloudEnv } from './cloud.ts';
import { workerEmail } from './email-worker.ts';
import { keyTester } from './key-test.ts';
import { mailer } from './mailer.ts';

const settings = env as unknown as CloudEnv;
const installation = env as unknown as Record<string, string | undefined>;
const keys = keysOf(settings);
const send = mailer(keys.vars, workerEmail(installation));
const whatsapp = whatsappOf(settings, (work) => waitUntil(work));
const app = createCloudApp(settings, {
  whatsapp,
  // The answer does not wait for the e-mail, so the Worker has to be told to stay alive for it.
  sendEmail: (to, code) => {
    const sending = send(to, code);
    waitUntil(sending.catch(() => {}));
    return sending;
  },
  testKey: keyTester(keys.vars, settings.ADMIN_EMAIL),
}, keys);

const digest = async (text: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));

/** Only our antenna may plug in. Compared as digests, so the time taken tells nothing. */
async function isAntenna(request: Request) {
  if (!settings.ANTENNA || !settings.ANTENNA_SECRET) return false;
  const [a, b] = await Promise.all([digest(request.headers.get('authorization') ?? ''), digest(`Bearer ${settings.ANTENNA_SECRET}`)]);
  return a.every((byte, i) => byte === b[i]);
}

export { Antenna } from './antenna/durable.ts';

export default {
  async fetch(request: Request) {
    if (new URL(request.url).pathname !== '/api/antenna') return app(request);
    if (request.headers.get('upgrade') !== 'websocket' || !(await isAntenna(request))) return new Response(null, { status: 404 });
    return antennaOf(settings).fetch(request);
  },
  async scheduled() {
    await dropStuckSearches(settings.DB, Date.now());
    await whatsapp?.tick();
  },
};
