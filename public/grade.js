/**
 * What the measurements mean: each item is critical, worth attention or good, with a sentence the owner of the
 * company understands. Speed limits are Google's; page weight and broken links are ours. Unmeasured items are left out.
 */
const comma = (n, digits = 1) => n.toFixed(digits).replace('.', ',');
export const size = (bytes) => (bytes >= 1024 ** 2 ? `${comma(bytes / 1024 ** 2)} MB` : `${Math.round(bytes / 1024)} KB`);
const RANK = { bad: 0, warn: 1, good: 2 };

export function grade(audit, speed) {
  const items = [];
  const add = (group, id, level, title, value, meaning) => items.push({ group, id, level, title, value, meaning });
  const limit = (value, good, warn) => (value <= good ? 'good' : value <= warn ? 'warn' : 'bad');
  if (speed) {
    if (typeof speed.performance === 'number') add('Velocidade', 'speed', speed.performance >= 90 ? 'good' : speed.performance >= 50 ? 'warn' : 'bad', 'Nota de velocidade no celular', `${speed.performance} de 100`, 'É a nota que o próprio Google dá ao site.');
    if (speed.lcp) add('Velocidade', 'lcp', limit(speed.lcp, 2500, 4000), 'Tempo até aparecer o principal', `${comma(speed.lcp / 1000)} s`, 'Quem espera demais fecha a página antes de ver o que a empresa faz.');
    if (speed.bytes) add('Velocidade', 'weight', limit(speed.bytes, 2 * 1024 ** 2, 4 * 1024 ** 2), 'Peso da página', size(speed.bytes), 'Quanto mais pesada, mais demora e mais gasta a internet de quem visita.');
    if (typeof speed.cls === 'number') add('Velocidade', 'cls', limit(speed.cls, 0.1, 0.25), 'Tela pulando enquanto carrega', comma(speed.cls, 2), 'Quando a tela se mexe sozinha, a pessoa clica no lugar errado.');
  }
  const { page, links } = audit;
  if (links?.checked) {
    for (const [id, title, list] of [['links-in', 'Links quebrados dentro do site', links.internal], ['links-out', 'Links quebrados para fora (inclui redes sociais)', links.external]]) {
      add('Links', id, limit(list.length, 0, 5), title, list.length ? `${list.length} de ${links.checked} conferidos` : 'nenhum', 'O visitante clica e cai numa página que não existe.');
    }
  }
  if (page) {
    add('SEO técnico', 'https', page.https ? 'good' : 'bad', 'Conexão segura (HTTPS)', page.https ? 'tem' : 'não tem', 'Sem isso o navegador avisa que o site não é seguro.');
    add('SEO técnico', 'viewport', page.viewport ? 'good' : 'bad', 'Adaptado ao celular', page.viewport ? 'sim' : 'não', 'A maioria procura pelo celular.');
    add('SEO técnico', 'index', page.noindex || audit.blocked ? 'bad' : 'good', 'O Google pode mostrar o site', page.noindex || audit.blocked ? 'está bloqueado' : 'sim', 'Página bloqueada não aparece nas buscas.');
    add('SEO técnico', 'title', page.title ? 'good' : 'bad', 'Título da página', page.title || 'sem título', 'É a linha azul que aparece no Google.');
    add('SEO técnico', 'description', page.description ? 'good' : 'warn', 'Descrição para o Google', page.description ? 'tem' : 'não tem', 'É o texto que convence a clicar.');
    add('SEO técnico', 'h1', page.h1 === 1 ? 'good' : 'warn', 'Título principal (H1)', page.h1 === 1 ? 'um, como deve ser' : page.h1 ? `${page.h1} na mesma página` : 'nenhum', 'Diz ao Google qual é o assunto da página.');
    add('SEO técnico', 'canonical', page.canonical ? 'good' : 'warn', 'Endereço oficial (canonical)', page.canonical ? 'tem' : 'não tem', 'Evita que o Google veja a mesma página como várias.');
    add('SEO técnico', 'schema', page.schema ? 'good' : 'warn', 'Dados de empresa local', page.schema ? 'tem' : 'não tem', 'Ajuda o Google a ligar o site ao endereço e ao telefone.');
    if (page.images) add('SEO técnico', 'alt', page.noAlt ? 'warn' : 'good', 'Imagens com descrição', page.noAlt ? `${page.noAlt} de ${page.images} sem` : 'todas', 'O Google não enxerga imagem sem descrição.');
    add('SEO técnico', 'preview', page.og.image && page.og.title ? 'good' : 'warn', 'Prévia do link no WhatsApp', page.og.image && page.og.title ? 'completa' : page.og.image ? 'sem título' : 'sem foto', 'Um link sem foto parece golpe e é menos clicado.');
  }
  if (audit.sitemap !== null) add('SEO técnico', 'sitemap', audit.sitemap ? 'good' : 'warn', 'Mapa do site (sitemap.xml)', audit.sitemap ? 'tem' : 'não encontrei', 'É a lista de páginas que o Google deve visitar.');
  if (audit.robots !== null) add('SEO técnico', 'robots', audit.robots ? 'good' : 'warn', 'Arquivo robots.txt', audit.robots ? 'tem' : 'não encontrei', 'Orienta o Google sobre o que ler no site.');
  return items.sort((a, b) => RANK[a.level] - RANK[b.level]);
}

export const tally = (items) => items.reduce((sum, item) => ({ ...sum, [item.level]: sum[item.level] + 1 }), { bad: 0, warn: 0, good: 0 });

/** Three steps out of what was found, the critical first. Nothing is promised about results. */
export function plan(items) {
  const names = (level) => items.filter((item) => item.level === level).map((item) => item.title.toLowerCase());
  const bad = names('bad');
  const warn = names('warn');
  return [
    { when: 'Semana 1', what: bad.length ? `Resolver o que é crítico: ${bad.join('; ')}.` : 'Nada crítico: começar pelos pontos de atenção.' },
    { when: 'Semanas 2 e 3', what: warn.length ? `Ajustar o que pede atenção: ${warn.join('; ')}.` : 'Cuidar do conteúdo e do perfil no Google.' },
    { when: 'Semana 4', what: 'Medir tudo de novo e comparar com este relatório.' },
  ];
}

export const planText = (steps) => steps.map((step) => (step.when ? `${step.when}: ${step.what}` : step.what)).join('\n');
export const readPlan = (text) => text.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
  const [, when = '', what = line] = line.match(/^([^:]{1,30}):\s*(.+)$/) ?? [];
  return { when, what };
});
