import { hostOf } from '../../public/print.js';
import type { Place } from '../app.ts';

/** `tops` is every organic result searched, in order. */
export interface SerpPrint { costUsd: number; tops: { host: string; name: string; rank?: number }[]; png: string | null }

/** The organic results in order. Mobile results hide the address behind a redirect; the breadcrumb keeps it. */
export function parseSerp(body: any): { taskId: string; costUsd: number; tops: SerpPrint['tops'] } {
  const task = body?.tasks?.[0];
  if (task?.status_code !== 20000) throw new Error(`DataForSEO ${task?.status_code ?? body?.status_code}: ${task?.status_message ?? body?.status_message}`);
  const tops = ((task.result?.[0]?.items ?? []) as any[]).filter((i) => i.type === 'organic')
    .map((i, at) => ({ host: hostOf(String(i.breadcrumb ?? '').split(' ')[0]), name: String(i.website_name ?? ''), rank: at + 1 }));
  return { taskId: String(task.id), costUsd: Number(body.cost) || 0, tops };
}

function base64(bytes: Uint8Array) {
  let binary = '';
  for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(binary);
}

/** Searches Google's "Web" tab (organic results only, no map) as a phone would, and takes a picture of that same page. */
export function serpPrinter(env: Record<string, string | undefined>) {
  return async (keyword: string, place: Place): Promise<SerpPrint> => {
    const authorization = `Basic ${btoa(`${env.DATAFORSEO_LOGIN}:${env.DATAFORSEO_PASSWORD}`)}`;
    const post = async (path: string, task: object) => (await fetch(`https://api.dataforseo.com/v3/${path}`, {
      method: 'POST', headers: { authorization, 'content-type': 'application/json' }, body: JSON.stringify([task]), signal: AbortSignal.timeout(60_000),
    })).json() as Promise<any>;
    const found = parseSerp(await post('serp/google/organic/live/advanced',
      { keyword, language_code: 'pt', device: 'mobile', depth: 50, search_param: '&udm=14', location_coordinate: `${place.lat.toFixed(7)},${place.lon.toFixed(7)},20000` }));
    // The search is billed whether or not the picture comes out.
    try {
      const shot = await post('serp/screenshot', { task_id: found.taskId, browser_screen_scale_factor: 2 });
      const image = String(shot.tasks?.[0]?.result?.[0]?.items?.[0]?.image ?? '');
      if (!image.startsWith('https://api.dataforseo.com/')) throw new Error(`sem imagem: ${shot.tasks?.[0]?.status_message}`);
      const res = await fetch(image, { headers: { authorization }, signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`imagem ${res.status}`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      return { tops: found.tops, costUsd: found.costUsd + (Number(shot.cost) || 0), png: `data:image/png;base64,${base64(bytes)}` };
    } catch (error) {
      console.error('print:', (error as Error).message);
      return { tops: found.tops, costUsd: found.costUsd, png: null };
    }
  };
}
