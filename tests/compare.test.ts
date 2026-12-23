import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compare } from '../public/compare.js';

const shop = (id: number, rating: number | null, votes: number | null, website: string | null = null) => ({ id, name: `E${id}`, rating, votes, website });

test('a company is compared with the first ones Google Maps showed', () => {
  const list = [shop(1, 4.9, 240, 'https://a.com'), shop(2, 4.7, 180, 'https://b.com'), shop(3, 4.8, 90), shop(4, 3.9, 500), shop(5, 4.1, 12)];
  const c = compare(list[4]!, list)!;
  assert.deepEqual([c.position, c.total, c.rivals.map((r: any) => r.name)], [5, 5, ['E1', 'E2', 'E3']]);
  assert.deepEqual([c.votes, c.rating], [{ mine: 12, top: 170 }, { mine: 4.1, top: 4.8 }]);
  assert.deepEqual(c.gaps, [
    'Aparece em 5º de 5 no Google Maps nesta busca',
    'Tem 12 avaliações; os 3 primeiros têm em média 170',
    'Nota 4,1, contra 4,8 dos 3 primeiros',
    'Não tem site; 2 dos 3 primeiros têm',
  ]);
});

test('the leader is compared with the others and no weakness is made up', () => {
  const list = [shop(1, 4.9, 240, 'https://a.com'), shop(2, 4.7, 18), shop(3, null, null)];
  const c = compare(list[0]!, list)!;
  assert.deepEqual([c.position, c.rivals.map((r: any) => r.name), c.gaps], [1, ['E2', 'E3'], []]);
});

test('no reviews at all, and a search with a single company', () => {
  const list = [shop(1, 4.5, 30), shop(2, null, null)];
  assert.deepEqual(compare(list[1]!, list)!.gaps, ['Ainda não tem avaliações; o primeiro tem 30']);
  assert.equal(compare(list[0]!, [list[0]!]), null);
});
