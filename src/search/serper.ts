import type { Place, RawBusiness } from '../app.ts';

/** Serper answers 20 places a page; five pages are about the 100 the house search brings. Each page costs 3 credits. */
const PAGES = 5;
const PER_PAGE = 20;

export class SerperError extends Error {
  reason: 'key' | 'credits' | 'other';
  constructor(reason: 'key' | 'credits' | 'other', detail = '') {
    super(`Serper ${reason}${detail ? `: ${detail}` : ''}`);
    this.reason = reason;
  }
}

export function parsePlaces(places: any[]): RawBusiness[] {
  const seen = new Set<string>();
  const items: RawBusiness[] = [];
  for (const item of places) {
    const id = item.placeId ?? item.cid ?? `${item.title}|${item.address}`;
    if (!item.title || seen.has(id)) continue;
    seen.add(id);
    items.push({
      name: String(item.title),
      address: item.address ?? undefined,
      rating: item.rating ?? undefined,
      votes: item.ratingCount ?? undefined,
      phone: item.phoneNumber ?? undefined,
      website: item.website ?? undefined,
      extra: JSON.parse(JSON.stringify({
        category: item.type ?? undefined,
        photo: /^https:\/\/[a-z0-9.-]+\.googleusercontent\.com\//.test(item.thumbnailUrl ?? '') ? item.thumbnailUrl : undefined,
        claimed: item.isUnclaimedListing ? false : undefined,
        // Serper leaves fields out freely, so a missing one is not taken as a missing detail on the profile.
        hours: item.openingHours ? true : undefined,
      })),
    });
  }
  return items;
}

export function serperSearcher(request: typeof fetch = fetch) {
  return async (key: string, segment: string, place: Place): Promise<RawBusiness[]> => {
    const found: any[] = [];
    let ll = `@${place.lat.toFixed(7)},${place.lon.toFixed(7)},13z`;
    for (let page = 1; page <= PAGES; page++) {
      let body: any;
      try {
        const res = await request('https://google.serper.dev/maps', {
          method: 'POST',
          headers: { 'x-api-key': key, 'content-type': 'application/json' },
          body: JSON.stringify({ q: segment, ll, page, gl: 'br', hl: 'pt-br' }),
          signal: AbortSignal.timeout(30_000),
        });
        body = await res.json().catch(() => ({}));
        if (!res.ok) {
          const message = String(body?.message ?? res.status);
          if (/credit/i.test(message) || res.status === 402) throw new SerperError('credits', message);
          throw new SerperError(res.status === 401 || res.status === 403 ? 'key' : 'other', message);
        }
      } catch (error) {
        // What already came is worth showing.
        if (found.length) break;
        throw error;
      }
      // Later pages must keep the position the first one answered with; it drifts a little on each answer.
      if (page === 1) ll = body.ll ?? ll;
      const places = body.places ?? [];
      found.push(...places);
      if (places.length < PER_PAGE) break;
    }
    return parsePlaces(found);
  };
}
