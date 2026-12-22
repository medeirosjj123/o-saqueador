import type { Deps, RawBusiness } from '../app.ts';

export function parseMaps(body: any): { items: RawBusiness[]; costUsd: number } {
  const task = body?.tasks?.[0];
  const costUsd = Number(body?.cost) || 0;
  if (task?.status_code === 40102) return { items: [], costUsd };
  if (task?.status_code !== 20000) {
    throw new Error(`DataForSEO ${task?.status_code ?? body?.status_code}: ${task?.status_message ?? body?.status_message}`);
  }
  const seen = new Set<string>();
  const items: RawBusiness[] = [];
  for (const item of task.result?.[0]?.items ?? []) {
    const id = item.place_id ?? `${item.title}|${item.address}`;
    if (item.type !== 'maps_search' || !item.title || seen.has(id)) continue;
    seen.add(id);
    items.push({
      name: String(item.title),
      address: item.address ?? undefined,
      rating: item.rating?.value ?? undefined,
      votes: item.rating?.votes_count ?? undefined,
      phone: item.phone ?? undefined,
      website: item.url ?? undefined,
      extra: JSON.parse(JSON.stringify({
        category: item.category ?? undefined,
        photo: /^https:\/\/[a-z0-9.-]+\.googleusercontent\.com\//.test(item.main_image ?? '') ? item.main_image : undefined,
        claimed: item.is_claimed ?? undefined,
        photos: item.total_photos ?? undefined,
        // Absent altogether and empty mean the same: no opening hours on the profile.
        hours: 'work_hours' in item ? !!item.work_hours?.timetable : undefined,
      })),
    });
  }
  return { items, costUsd };
}

export function mapsSearcher(env: Record<string, string | undefined>): Deps['searchMaps'] {
  return async (segment, place) => {
    const auth = btoa(`${env.DATAFORSEO_LOGIN}:${env.DATAFORSEO_PASSWORD}`);
    const res = await fetch('https://api.dataforseo.com/v3/serp/google/maps/live/advanced', {
      method: 'POST',
      headers: { authorization: `Basic ${auth}`, 'content-type': 'application/json' },
      body: JSON.stringify([{ keyword: segment, language_code: 'pt', depth: 100, location_coordinate: `${place.lat.toFixed(7)},${place.lon.toFixed(7)},13z` }]),
      signal: AbortSignal.timeout(60_000),
    });
    return parseMaps(await res.json());
  };
}
