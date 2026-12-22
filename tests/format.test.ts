import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatPhone, mailLink, toCsv, waLink } from '../public/format.js';

test('{empresa} is filled and encoded', () => {
  assert.equal(waLink('5511987654321', 'Oi {empresa}, tudo bem? {empresa}', 'Zé & "Cia" #1'),
    'https://wa.me/5511987654321?text=' + encodeURIComponent('Oi Zé & "Cia" #1, tudo bem? Zé & "Cia" #1'));
});

test('a name with $ signs is inserted literally', () => {
  assert.match(decodeURIComponent(waLink('5511987654321', 'Oi {empresa}!', "A$&B$'")), /Oi A\$&B\$'!/);
});

test('mailto cannot be injected through the address or the name', () => {
  const link = mailLink('a@b.com?bcc=x@y.com', 'Para {empresa}', 'Linha 1\nLinha 2', 'A&body=hack');
  assert.equal(link.split('?').length, 2);
  assert.equal(new URL(link).searchParams.get('subject'), 'Para A&body=hack');
  assert.equal(new URL(link).searchParams.get('body'), 'Linha 1\r\nLinha 2');
  assert.equal(new URL(link).searchParams.has('bcc'), false);
});

test('phones are shown the Brazilian way', () => {
  assert.equal(formatPhone('+5511987654321'), '(11) 98765-4321');
  assert.equal(formatPhone('+551133334444'), '(11) 3333-4444');
  assert.equal(formatPhone('0800 123'), '0800 123');
  assert.equal(formatPhone(null), '');
});

test('CSV has BOM, semicolons, escaped quotes and no formulas', () => {
  const csv = toCsv([{ name: '=HYPERLINK("x")', address: 'Rua "A"; 1', phone: '+5511987654321', website: '@soma', email: null }]);
  assert.ok(csv.startsWith('\ufeff"Empresa";"Telefone";"WhatsApp";"E-mail";"Instagram";"Site";"Endereço";"Nota";"Avaliações";"Problemas";"Já chamei"\r\n'));
  assert.ok(csv.includes('"\'=HYPERLINK(""x"")";"(11) 98765-4321";"";"";"";"\'@soma";"Rua ""A""; 1";"";"";"";""'));
});
