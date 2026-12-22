import { connect } from 'cloudflare:sockets';
import { loginMessage } from './email.ts';

/** The login code by SMTP over a Workers socket (implicit TLS, port 465), one message per connection. */
export function workerEmail(env: Record<string, string | undefined>) {
  return async (to: string, code: string) => {
    const socket = connect({ hostname: env.SMTP_HOST!, port: 465 }, { secureTransport: 'on', allowHalfOpen: false });
    const reader = socket.readable.getReader();
    const writer = socket.writable.getWriter();
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    const timer = setTimeout(() => void socket.close().catch(() => {}), 20_000);
    let buffer = '';
    const step = async (line: string | null, ...expected: number[]) => {
      if (line !== null) await writer.write(encoder.encode(`${line}\r\n`));
      for (;;) {
        // A reply ends at its first line with a space after the code.
        const end = buffer.match(/^(\d{3}) [^\n]*\r\n/m);
        if (end) {
          buffer = buffer.slice(end.index! + end[0].length);
          // Only the number is reported: what the server says may name the student.
          if (!expected.includes(Number(end[1]))) throw new Error(`SMTP ${end[1]}`);
          return;
        }
        const { value, done } = await reader.read();
        if (done) throw new Error('SMTP connection closed');
        buffer += decoder.decode(value, { stream: true });
      }
    };
    const base64 = (text: string) => btoa(String.fromCharCode(...encoder.encode(text)));
    const plain = (address: string) => address.replace(/[\r\n<>]/g, '');
    const from = env.SMTP_FROM!;
    const message = loginMessage(code);
    try {
      await step(null, 220);
      await step(`EHLO ${from.split('@')[1]}`, 250);
      await step(`AUTH PLAIN ${base64(`\0${env.SMTP_USER}\0${env.SMTP_PASSWORD}`)}`, 235);
      await step(`MAIL FROM:<${plain(from)}>`, 250);
      await step(`RCPT TO:<${plain(to)}>`, 250, 251);
      await step('DATA', 354);
      await step([
        `From: "O Saqueador" <${plain(from)}>`,
        `To: ${plain(to)}`,
        `Subject: =?UTF-8?B?${base64(message.subject)}?=`,
        `Date: ${new Date().toUTCString()}`,
        `Message-ID: <${crypto.randomUUID()}@${from.split('@')[1]}>`,
        'MIME-Version: 1.0',
        'Content-Type: text/plain; charset="utf-8"',
        'Content-Transfer-Encoding: base64',
        '',
        base64(message.text).replace(/.{76}/g, '$&\r\n'),
        '.',
      ].join('\r\n'), 250);
    } finally {
      clearTimeout(timer);
      void socket.close().catch(() => {});
    }
  };
}
