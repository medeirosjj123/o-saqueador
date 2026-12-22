/** Brazilian mobile number as wa.me expects it (55 + DDD + 9 digits), or null. */
export function whatsappNumber(phone: string | null | undefined): string | null {
  let digits = (phone ?? '').replace(/\D/g, '');
  if (digits.length >= 12 && digits.startsWith('55')) digits = digits.slice(2);
  else if (digits.startsWith('0')) digits = digits.slice(1);
  return /^[1-9]{2}9\d{8}$/.test(digits) ? '55' + digits : null;
}

/** Number inside a wa.me or whatsapp.com/send link. A published link is trusted even if it is a landline. */
export function whatsappFromLink(link: string): string | null {
  let url: URL;
  try { url = new URL(link); } catch { return null; }
  const host = url.hostname.replace(/^www\./, '');
  const raw = host === 'wa.me' ? url.pathname.match(/^\/\+?(\d+)\/?$/)?.[1]
    : host === 'api.whatsapp.com' || host === 'web.whatsapp.com' ? url.searchParams.get('phone')
    : null;
  const digits = (raw ?? '').replace(/\D/g, '');
  if (digits.length === 10 || digits.length === 11) return '55' + digits;
  return digits.length >= 12 && digits.length <= 15 ? digits : null;
}
