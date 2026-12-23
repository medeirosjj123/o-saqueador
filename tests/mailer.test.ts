import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mailer, sendVia } from '../src/mailer.ts';

function setup(vars: Record<string, string | undefined>, status: Record<string, number> = {}) {
  const calls: { url: string; headers: Record<string, string>; body: any }[] = [];
  const fallback: string[] = [];
  const request = (async (url: any, init: any) => {
    calls.push({ url: String(url), headers: Object.fromEntries(new Headers(init.headers)), body: JSON.parse(init.body) });
    const host = new URL(String(url)).host;
    return new Response(null, { status: status[host] ?? (host === 'api.sendgrid.com' ? 202 : 201) });
  }) as typeof fetch;
  return { calls, fallback, send: mailer(vars, async (to) => void fallback.push(to), request), request };
}

test('Brevo goes first, with the sender and the code', async () => {
  const s = setup({ BREVO_API_KEY: 'xkeysib', SENDGRID_API_KEY: 'SG', MAIL_FROM: 'oi@site.com' });
  await s.send('aluno@x.com', '123456');
  assert.equal(s.calls.length, 1);
  assert.equal(s.calls[0]!.url, 'https://api.brevo.com/v3/smtp/email');
  assert.equal(s.calls[0]!.headers['api-key'], 'xkeysib');
  assert.deepEqual(s.calls[0]!.body.sender, { name: 'O Saqueador', email: 'oi@site.com' });
  assert.deepEqual(s.calls[0]!.body.to, [{ email: 'aluno@x.com' }]);
  assert.match(s.calls[0]!.body.textContent, /123456/);
  assert.deepEqual(s.fallback, []);
});

test('a refused provider gives way to the next, and the installation is the last resort', async () => {
  const s = setup({ BREVO_API_KEY: 'x', SENDGRID_API_KEY: 'SG', MAIL_FROM: 'oi@site.com' }, { 'api.brevo.com': 401 });
  await s.send('aluno@x.com', '1');
  assert.equal(s.calls[1]!.url, 'https://api.sendgrid.com/v3/mail/send');
  assert.equal(s.calls[1]!.headers.authorization, 'Bearer SG');
  assert.deepEqual(s.calls[1]!.body.from, { name: 'O Saqueador', email: 'oi@site.com' });
  assert.equal(s.calls[1]!.body.personalizations[0].to[0].email, 'aluno@x.com');
  assert.deepEqual(s.fallback, []);

  const both = setup({ BREVO_API_KEY: 'x', SENDGRID_API_KEY: 'SG', MAIL_FROM: 'oi@site.com' }, { 'api.brevo.com': 500, 'api.sendgrid.com': 403 });
  await both.send('aluno@x.com', '1');
  assert.deepEqual(both.fallback, ['aluno@x.com']);
});

test('without a key, or without a sender, the installation sends; the panel test never falls back', async () => {
  const none = setup({});
  await none.send('a@x.com', '1');
  assert.deepEqual([none.calls.length, none.fallback], [0, ['a@x.com']]);
  const noSender = setup({ BREVO_API_KEY: 'x' });
  await noSender.send('a@x.com', '1');
  assert.deepEqual([noSender.calls.length, noSender.fallback], [0, ['a@x.com']]);
  await assert.rejects(sendVia('brevo', { BREVO_API_KEY: 'x' }, 'a@x.com', '1', noSender.request), /remetente/);
  await assert.rejects(sendVia('sendgrid', { MAIL_FROM: 'oi@s.com' }, 'a@x.com', '1', noSender.request), /chave/);
  // The sender of the installation serves when none was saved.
  const old = setup({ BREVO_API_KEY: 'x', SMTP_FROM: 'antigo@site.com' });
  await old.send('a@x.com', '1');
  assert.equal(old.calls[0]!.body.sender.email, 'antigo@site.com');
});
