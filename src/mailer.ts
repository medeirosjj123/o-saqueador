import { loginMessage } from './email.ts';

type Vars = Record<string, string | undefined>;
type Send = (to: string, code: string) => Promise<void>;
export type MailProvider = 'brevo' | 'sendgrid';

const PROVIDERS = {
  brevo: {
    key: 'BREVO_API_KEY',
    url: 'https://api.brevo.com/v3/smtp/email',
    headers: (key: string): Record<string, string> => ({ 'api-key': key }),
    body: (from: string, to: string, subject: string, text: string): unknown => ({ sender: { name: 'O Saqueador', email: from }, to: [{ email: to }], subject, textContent: text }),
  },
  sendgrid: {
    key: 'SENDGRID_API_KEY',
    url: 'https://api.sendgrid.com/v3/mail/send',
    headers: (key: string): Record<string, string> => ({ authorization: `Bearer ${key}` }),
    body: (from: string, to: string, subject: string, text: string): unknown => ({
      personalizations: [{ to: [{ email: to }] }], from: { name: 'O Saqueador', email: from }, subject, content: [{ type: 'text/plain', value: text }],
    }),
  },
};

/** The login code through one provider's HTTP API. Errors carry only the status, never the address. */
export async function sendVia(name: MailProvider, vars: Vars, to: string, code: string, request: typeof fetch = fetch) {
  const provider = PROVIDERS[name];
  const key = vars[provider.key];
  const from = vars.MAIL_FROM || vars.SMTP_FROM;
  if (!key) throw new Error(`${name}: falta a chave`);
  if (!from) throw new Error(`${name}: falta o remetente`);
  const { subject, text } = loginMessage(code);
  const res = await request(provider.url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...provider.headers(key) },
    body: JSON.stringify(provider.body(from, to, subject, text)),
    signal: AbortSignal.timeout(15_000),
  });
  await res.body?.cancel();
  if (!res.ok) throw new Error(`${name} ${res.status}`);
}

/**
 * Brevo, then SendGrid, then whatever the installation has: a wrong key saved in the panel must not
 * lock everyone out. Keys are read at each call.
 */
export function mailer(vars: Vars, installation: Send, request: typeof fetch = fetch): Send {
  return async (to, code) => {
    for (const name of ['brevo', 'sendgrid'] as const) {
      if (!vars[PROVIDERS[name].key] || !(vars.MAIL_FROM || vars.SMTP_FROM)) continue;
      try {
        return await sendVia(name, vars, to, code, request);
      } catch (error) {
        console.error('email:', (error as Error).message);
      }
    }
    await installation(to, code);
  };
}
