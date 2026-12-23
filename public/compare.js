/**
 * One company against the first ones Google Maps showed in the same search (the list keeps that order).
 * Only what the search brought: nothing is estimated, and a gap is listed only when the company is behind.
 */
const mean = (values) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0);
const comma = (n) => String(n).replace('.', ',');

export function compare(business, list) {
  const at = list.findIndex((b) => b.id === business.id);
  const rivals = list.filter((b) => b.id !== business.id).slice(0, 3);
  if (at < 0 || !rivals.length) return null;
  const first = rivals.length === 1 ? 'o primeiro' : `os ${rivals.length} primeiros`;
  const votes = { mine: business.votes ?? 0, top: Math.round(mean(rivals.map((r) => r.votes ?? 0))) };
  const rated = rivals.filter((r) => r.rating).map((r) => r.rating);
  const rating = { mine: business.rating ?? null, top: rated.length ? Math.round(mean(rated) * 10) / 10 : null };
  const withSite = rivals.filter((r) => r.website).length;
  const gaps = [];
  if (at > 2) gaps.push(`Aparece em ${at + 1}º de ${list.length} no Google Maps nesta busca`);
  if (votes.top - votes.mine >= 5 && votes.top > votes.mine * 1.5) {
    const they = rivals.length === 1 ? 'tem' : 'têm em média';
    gaps.push(votes.mine ? `Tem ${votes.mine} avaliações; ${first} ${they} ${votes.top}` : `Ainda não tem avaliações; ${first} ${they} ${votes.top}`);
  }
  if (rating.mine && rating.top - rating.mine >= 0.2) gaps.push(`Nota ${comma(rating.mine)}, contra ${comma(rating.top)} ${rivals.length === 1 ? 'do primeiro' : `dos ${rivals.length} primeiros`}`);
  if (!business.website && withSite) gaps.push(`Não tem site; ${withSite} ${rivals.length === 1 ? 'que aparece na frente' : `dos ${rivals.length} primeiros`} ${withSite === 1 ? 'tem' : 'têm'}`);
  return { position: at + 1, total: list.length, rivals, votes, rating, gaps };
}
