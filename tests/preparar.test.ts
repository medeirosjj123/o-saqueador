import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { localVars } from '../scripts/preparar.ts';
import { localUser, missingSettings } from '../src/config.ts';

const parse = (text: string) => Object.fromEntries(text.split('\n').filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));

test('the file made for your own computer only lacks the search account', () => {
  const env = parse(localVars(readFileSync(new URL('../.dev.vars.example', import.meta.url), 'utf8'), 'ab'.repeat(32)));
  assert.deepEqual(missingSettings(env), ['DATAFORSEO_LOGIN', 'DATAFORSEO_PASSWORD']);
  assert.equal(localUser(env), 'voce@localhost');
  assert.equal(env.WA_SECRET, 'ab'.repeat(32));
});
