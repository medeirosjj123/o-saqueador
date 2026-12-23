// Pure text helpers, shared by the page and the tests.

export const fill = (template, name, pitch = 'vi uma oportunidade para trazer mais clientes para vocês') =>
  template.replaceAll('{empresa}', () => name).replaceAll('{problema}', () => pitch);

export function waLink(number, template, name, pitch) {
  return `https://wa.me/${String(number).replace(/\D/g, '')}?text=${encodeURIComponent(fill(template, name, pitch))}`;
}

export function mailLink(email, subject, body, name, pitch) {
  const to = encodeURIComponent(email).replaceAll('%40', '@');
  const text = fill(body, name, pitch).replace(/\r?\n/g, '\r\n');
  return `mailto:${to}?subject=${encodeURIComponent(fill(subject, name, pitch))}&body=${encodeURIComponent(text)}`;
}

export function formatPhone(phone) {
  if (!phone) return '';
  let digits = phone.replace(/\D/g, '');
  if (phone.startsWith('+55')) digits = digits.slice(2);
  const match = digits.match(/^([1-9]{2})(\d{4,5})(\d{4})$/);
  return match ? `(${match[1]}) ${match[2]}-${match[3]}` : phone;
}

const COLUMNS = [
  ['Empresa', (b) => b.name], ['Telefone', (b) => formatPhone(b.phone)], ['WhatsApp', (b) => b.whatsapp], ['E-mail', (b) => b.email],
  ['Instagram', (b) => b.instagram], ['Site', (b) => b.website], ['Endereço', (b) => b.address], ['Nota', (b) => b.rating], ['Avaliações', (b) => b.votes], ['Problemas', (b) => b.problems?.join(', ')], ['Já chamei', (b) => (b.contacted ? 'sim' : '')],
];

function cell(value) {
  let text = value === null || value === undefined ? '' : String(value);
  // A spreadsheet runs cells that start like a formula.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

export function toCsv(rows) {
  const lines = [COLUMNS.map(([title]) => cell(title)), ...rows.map((row) => COLUMNS.map(([, read]) => cell(read(row))))];
  return '\ufeff' + lines.map((line) => line.join(';')).join('\r\n');
}

/** Every word typed is somewhere in these fields, accents and capitals aside. */
export function matches(fields, query) {
  const plain = (value) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const all = plain(fields.join(' '));
  return plain(query).split(/\s+/).every((word) => all.includes(word));
}

/** One page of a list; a page number past the end falls back to the last one. */
export function pageOf(list, page, size) {
  const pages = Math.max(1, Math.ceil(list.length / size));
  const at = Math.min(Math.max(0, page), pages - 1);
  const items = list.slice(at * size, (at + 1) * size);
  return { items, page: at, pages, from: items.length ? at * size + 1 : 0, to: at * size + items.length };
}
