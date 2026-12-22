import { test } from 'node:test';
import assert from 'node:assert/strict';
import { geocoder } from '../src/search/geocode.ts';

const reply = (body: unknown) => async () => new Response(JSON.stringify(body));
const google = { status: 'OK', results: [{ formatted_address: 'Santana, São Paulo - SP, Brasil', geometry: { location: { lat: -23.5, lng: -46.6 } } }] };

test('uses Google when there is a key', async () => {
  const place = await geocoder({ GOOGLE_API_KEY: 'k' }, reply(google))('Santana');
  assert.deepEqual(place, { lat: -23.5, lon: -46.6, label: 'Santana, São Paulo - SP, Brasil' });
});

test('Google finding nothing is an unknown place', async () => {
  assert.equal(await geocoder({ GOOGLE_API_KEY: 'k' }, reply({ status: 'ZERO_RESULTS', results: [] }))('zzz'), null);
});

test('falls back to OpenStreetMap when Google refuses or there is no key', async () => {
  const fetcher = async (url: string | URL | Request) => String(url).includes('googleapis')
    ? new Response(JSON.stringify({ status: 'REQUEST_DENIED' }))
    : new Response(JSON.stringify([{ lat: '-1', lon: '-2', display_name: 'A, B, C, D' }]));
  assert.deepEqual(await geocoder({ GOOGLE_API_KEY: 'k' }, fetcher)('x'), { lat: -1, lon: -2, label: 'A, B, C' });
  assert.deepEqual(await geocoder({}, fetcher)('x'), { lat: -1, lon: -2, label: 'A, B, C' });
});
