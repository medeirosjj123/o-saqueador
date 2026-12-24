// Makes .dev.vars for running on your own computer: no login code, no e-mail server.
//   node scripts/preparar.ts
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

export function localVars(example: string, secret: string): string {
  const values: Record<string, string> = { DEV: '1', NO_LOGIN: '1', ADMIN_EMAIL: 'voce@localhost', WA_SECRET: secret };
  let text = example;
  for (const [name, value] of Object.entries(values)) {
    const line = new RegExp(`^${name}=.*$`, 'm');
    text = line.test(text) ? text.replace(line, `${name}=${value}`) : `${text.trimEnd()}\n${name}=${value}\n`;
  }
  return text;
}

if (import.meta.main) {
  const file = new URL('../.dev.vars', import.meta.url);
  if (existsSync(file)) console.log('.dev.vars já existe: não mexi nele.');
  else {
    const example = readFileSync(new URL('../.dev.vars.example', import.meta.url), 'utf8');
    writeFileSync(file, localVars(example, randomBytes(32).toString('hex')), { mode: 0o600 });
    console.log('Criei o .dev.vars. Abra e preencha DATAFORSEO_LOGIN e DATAFORSEO_PASSWORD. Depois: pnpm local');
  }
}
