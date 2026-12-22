import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { emailSender, smtpOptions } from '../src/email.ts';

/** Just enough of an SMTP server to receive one message. */
async function fakeSmtp() {
  const lines: string[] = [];
  const server = createServer((socket) => {
    let data = false;
    socket.write('220 fake\r\n');
    socket.on('data', (chunk) => {
      for (const line of chunk.toString().split('\r\n').filter(Boolean)) {
        lines.push(line);
        if (data) {
          if (line === '.') { data = false; socket.write('250 ok\r\n'); }
        } else if (/^EHLO/i.test(line)) socket.write('250-fake\r\n250 AUTH PLAIN\r\n');
        else if (/^AUTH/i.test(line)) socket.write('235 ok\r\n');
        else if (/^DATA/i.test(line)) { data = true; socket.write('354 go\r\n'); }
        else if (/^QUIT/i.test(line)) socket.end('221 bye\r\n');
        else socket.write('250 ok\r\n');
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { lines, port: (server.address() as { port: number }).port, close: () => server.close() };
}

test('sends the login code by SMTP', async () => {
  const smtp = await fakeSmtp();
  await emailSender({ SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtp.port), SMTP_USER: 'u', SMTP_PASSWORD: 'p', SMTP_FROM: 'contato@x.com' })('aluno@y.com', '123456');
  smtp.close();
  const sent = smtp.lines.join('\n');
  assert.match(sent, /RCPT TO:<aluno@y\.com>/);
  assert.match(sent, /MAIL FROM:<contato@x\.com>/);
  assert.match(sent, /123456/);
});

test('the password never travels without encryption to a real server', () => {
  assert.equal(smtpOptions({ SMTP_HOST: 'smtp.elasticemail.com', SMTP_PORT: '2525' }).requireTLS, true);
  assert.equal(smtpOptions({ SMTP_HOST: 'smtp.x.com', SMTP_PORT: '465' }).secure, true);
});

test('without SMTP settings, only development prints the code', async () => {
  await assert.rejects(emailSender({})('a@x.com', '1'), /SMTP_HOST/);
  await emailSender({ DEV: '1' })('a@x.com', '1');
});
