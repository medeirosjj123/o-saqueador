import type { Deps, Place } from '../app.ts';

type Fetch = typeof fetch;

/** OpenStreetMap's public geocoder: free, at most one request per second, identified by a generic agent. */
function nominatim(fetcher: Fetch): Deps['geocode'] {
  let queue = Promise.resolve();
  return (region) => {
    const request = queue.then(async () => {
      const res = await fetcher(`https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=br&accept-language=pt-BR&q=${encodeURIComponent(region)}`, {
        headers: { 'user-agent': 'saqueador/1.0' },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`Nominatim ${res.status}`);
      const [hit] = (await res.json()) as { lat: string; lon: string; display_name: string }[];
      return hit ? { lat: Number(hit.lat), lon: Number(hit.lon), label: hit.display_name.split(',').slice(0, 3).join(',') } : null;
    });
    queue = request.then(() => undefined, () => undefined).then(() => new Promise((resolve) => setTimeout(resolve, 1100).unref()));
    return request;
  };
}

/** Google first when there is a key (better with neighborhoods), OpenStreetMap when it is missing or refuses. */
export function geocoder(env: Record<string, string | undefined>, fetcher: Fetch = fetch): Deps['geocode'] {
  const openStreetMap = nominatim(fetcher);
  return async (region): Promise<Place | null> => {
    if (env.GOOGLE_API_KEY) {
      try {
        const res = await fetcher(
          `https://maps.googleapis.com/maps/api/geocode/json?region=br&language=pt-BR&components=country:BR&address=${encodeURIComponent(region)}&key=${env.GOOGLE_API_KEY}`,
          { signal: AbortSignal.timeout(10_000) });
        const body = (await res.json()) as any;
        if (body.status === 'ZERO_RESULTS') return null;
        const hit = body.results?.[0];
        // A typo comes back as the whole country; searching its middle would be money thrown away.
        if (hit?.types?.some((type: string) => type === 'country' || type === 'administrative_area_level_1')) return null;
        if (body.status === 'OK' && hit) return { lat: hit.geometry.location.lat, lon: hit.geometry.location.lng, label: hit.formatted_address };
        console.error('Google geocoding:', body.status);
      } catch (error) {
        console.error('Google geocoding:', (error as Error).name);
      }
    }
    return openStreetMap(region);
  };
}
