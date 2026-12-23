import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matches, pageOf } from '../public/format.js';

test('the search box ignores accents and case, and every word must be somewhere', () => {
  const row = ['Dedetização', 'São Paulo', 'ana@x.com'];
  assert.ok(matches(row, ''));
  assert.ok(matches(row, 'dedetizacao sao'));
  assert.ok(matches(row, '  ANA paulo '));
  assert.ok(!matches(row, 'dedetizacao moema'));
});

test('pages hold the chosen number of items and never fall off the end', () => {
  const items = [...Array(23).keys()];
  assert.deepEqual(pageOf(items, 0, 10), { items: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], page: 0, pages: 3, from: 1, to: 10 });
  assert.deepEqual(pageOf(items, 2, 10), { items: [20, 21, 22], page: 2, pages: 3, from: 21, to: 23 });
  assert.equal(pageOf(items, 9, 10).page, 2);
  assert.deepEqual(pageOf([], 0, 10), { items: [], page: 0, pages: 1, from: 0, to: 0 });
});
