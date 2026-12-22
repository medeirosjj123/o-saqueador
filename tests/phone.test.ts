import { test } from 'node:test';
import assert from 'node:assert/strict';
import { whatsappFromLink, whatsappNumber } from '../src/phone.ts';

test('mobile numbers in several formats', () => {
  for (const phone of ['+55 11 98765-4321', '(011) 98765-4321', '11987654321', '+551198765-4321']) {
    assert.equal(whatsappNumber(phone), '5511987654321', phone);
  }
  assert.equal(whatsappNumber('(55) 99999-8888'), '5555999998888');
});

test('landlines, 0800 and empty are not WhatsApp', () => {
  for (const phone of ['+55 11 3333-4444', '0800 123 4567', '+55753225-0101', '', null, undefined]) {
    assert.equal(whatsappNumber(phone), null, String(phone));
  }
});

test('numbers taken from WhatsApp links', () => {
  assert.equal(whatsappFromLink('https://wa.me/5511987654321?text=oi'), '5511987654321');
  assert.equal(whatsappFromLink('https://api.whatsapp.com/send?phone=11987654321'), '5511987654321');
  assert.equal(whatsappFromLink('https://web.whatsapp.com/send?l=pt&phone=%2B55%2011%2098765-4321'), '5511987654321');
  assert.equal(whatsappFromLink('https://wa.me/message/ABC123'), null);
  assert.equal(whatsappFromLink('https://exemplo.com/?phone=11987654321'), null);
});
