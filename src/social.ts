const RESERVED = new Set(['p', 'reel', 'reels', 'share', 'sharer', 'explore', 'accounts', 'stories', 'tv', 'direct']);

/** The profile handle of an instagram.com link, or null when it points to something else. */
export function instagramHandle(link: string): string | null {
  let url: URL;
  try { url = new URL(link); } catch { return null; }
  if (url.hostname.replace(/^www\./, '') !== 'instagram.com') return null;
  const handle = url.pathname.split('/')[1] ?? '';
  return /^[A-Za-z0-9._]{1,30}$/.test(handle) && !RESERVED.has(handle.toLowerCase()) ? handle.toLowerCase() : null;
}
