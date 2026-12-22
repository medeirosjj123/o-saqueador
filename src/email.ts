import { createTransport } from 'nodemailer';

type Env = Record<string, string | undefined>;

export function smtpOptions(env: Env) {
  const port = Number(env.SMTP_PORT) || 587;
  const local = env.SMTP_HOST === '127.0.0.1' || env.SMTP_HOST === 'localhost';
  return {
    host: env.SMTP_HOST,
    port,
    secure: port === 465,
    // On the other ports the connection must upgrade to TLS before the password is sent.
    requireTLS: port !== 465 && !local,
    auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASSWORD } : undefined,
    connectionTimeout: 15_000,
    socketTimeout: 15_000,
  };
}

export const loginMessage = (code: string) => ({
  subject: `${code} é o seu código do Saqueador`,
  text: `Seu código para entrar no Saqueador: ${code}\n\nEle vale por 10 minutos. Se não foi você que pediu, ignore este e-mail.\n`,
});

/** Sends the login code by SMTP. Without a server set, DEV=1 prints it instead. */
export function emailSender(env: Env) {
  const transport = env.SMTP_HOST ? createTransport(smtpOptions(env)) : undefined;
  return async (to: string, code: string) => {
    if (!transport) {
      if (env.DEV === '1') return console.log(`[dev] código para ${to}: ${code}`);
      throw new Error('SMTP_HOST is not set');
    }
    await transport.sendMail({
      from: { name: 'O Saqueador', address: env.SMTP_FROM! },
      to,
      ...loginMessage(code),
    });
  };
}
