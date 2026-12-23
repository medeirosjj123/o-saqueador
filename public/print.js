/** The Google print approach: show the owner the search for their main word, where they are not at the top. */
const fold = (value) => String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
export const hostOf = (url) => { try { return new URL(url).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; } };
// Many companies live at these addresses; finding one of them says nothing about this company.
const SHARED = /(^|\.)(instagram\.com|facebook\.com|wa\.me|whatsapp\.com|linktr\.ee|google\.com)$/;

/** Where the company shows in the results searched, or null. Results without a rank count by their order. */
export function positionOf(business, results) {
  const host = hostOf(business.website);
  const name = fold(business.name);
  const at = results.findIndex((result) => (host && !SHARED.test(host) && result.host === host) || (name && fold(result.name) === name));
  return at < 0 ? null : results[at].rank ?? at + 1;
}

/** The first five are the top: they are what the print shows. */
export const onTop = (business, results) => (positionOf(business, results) ?? Infinity) <= 5;

// WhatsApp shows *this* in bold and _this_ in italics.
export const MESSAGE = [
  'Oi, tudo bem?',
  'Pesquisei *{busca}* no Google (olha o print) e a *{empresa}* não aparece no topo.',
  'Quem procura o serviço está indo direto pro concorrente, e isso é dinheiro perdido.',
  'Gravei um vídeo de *90 segundos* mostrando como ficar no topo.',
  '*Quer que eu mande?*',
  '_Se não quiser receber mensagens, responda PARAR._',
].join('\n\n');

export const fillMessage = (text, name, keyword) => text.replaceAll('{empresa}', () => name).replaceAll('{busca}', () => keyword);
