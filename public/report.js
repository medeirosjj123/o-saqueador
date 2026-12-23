import { compare } from './compare.js';
import { grade, plan, planText, readPlan, size, tally } from './grade.js';

const LABEL = { bad: 'Crítico', warn: 'Atenção', good: 'Bom' };
const stars = (rating) => (rating ? `★ ${String(rating).replace('.', ',')}` : 'sem nota');
const seconds = (ms) => `${(ms / 1000).toFixed(1).replace('.', ',')} s`;
const short = (url) => { try { const u = new URL(url); return decodeURIComponent(u.pathname.split('/').pop() || u.host).slice(0, 60); } catch { return url.slice(0, 60); } };

/**
 * The report on one company, made to be saved as PDF and sent to it. Everything in it was measured or came from
 * the search; what could not be measured is left out. Signed with the student's name, kept on this computer.
 */
export function reportTab({ h, business, search, offer, seo, audit }) {
  const c = compare(business, search.businesses);
  const speed = seo?.speed;
  const onMaps = (c?.gaps ?? []).filter((gap) => !gap.startsWith('Não tem site'))
    .map((gap, i) => ({ group: 'Google Maps', id: `maps-${i}`, level: 'warn', title: gap, value: '', meaning: '' }));
  const noSite = business.website ? [] : [{ group: 'Site', id: 'site', level: 'bad', title: 'A empresa não tem site', value: '', meaning: 'Quem procura no Google não tem onde conhecer os serviços.' }];
  const items = [...noSite, ...grade(audit ?? { page: null, links: null, robots: null, sitemap: null, blocked: false }, speed), ...onMaps];
  const order = { bad: 0, warn: 1, good: 2 };
  items.sort((a, b) => order[a.level] - order[b.level]);
  const count = tally(items);

  const badge = (level) => h('span', { class: `level ${level}` }, LABEL[level]);
  const part = (title, ...children) => h('section', {}, h('h2', {}, title), ...children);

  const scoreboard = () => h('section', {},
    h('div', { class: 'tally' }, [['bad', 'críticos'], ['warn', 'de atenção'], ['good', 'bons']].map(([level, label]) =>
      h('div', { class: level }, h('b', {}, count[level]), h('span', {}, label)))),
    items.some((item) => item.level !== 'good') ? [h('h2', {}, 'Comece por aqui'),
      h('ol', { class: 'first' }, items.filter((item) => item.level !== 'good').slice(0, 3).map((item) =>
        h('li', {}, badge(item.level), h('strong', {}, item.value ? `${item.title}: ${item.value}` : item.title), item.meaning ? h('span', {}, item.meaning) : null)))] : null);

  const rivals = () => {
    if (!c) return null;
    const rows = [...c.rivals.map((r) => ({ ...r, label: r.name })), { ...business, label: `${business.name} (${c.position}º)`, mine: true }];
    const most = Math.max(1, ...rows.map((r) => r.votes ?? 0));
    const others = search.businesses.filter((b) => b.id !== business.id);
    const ahead = Math.round((others.filter((b) => (b.votes ?? 0) > (business.votes ?? 0)).length / others.length) * 100);
    return part(`Avaliações: a empresa e quem aparece primeiro`,
      h('ul', { class: 'bars' }, rows.map((r) => h('li', { class: r.mine ? 'mine' : '' },
        h('span', {}, r.label),
        h('span', { class: 'track' }, h('span', { class: `fill w${Math.round(((r.votes ?? 0) / most) * 20) * 5}` })),
        h('b', {}, `${r.votes ?? 0}`), h('small', {}, `${stars(r.rating)}${r.website ? '' : ', sem site'}`)))),
      h('p', {}, `Das ${others.length} outras empresas desta busca, ${ahead}% têm mais avaliações que esta.`));
  };

  const phone = () => speed?.screenshot && part('O site no celular',
    h('div', { class: 'loading' },
      h('img', { class: 'screen', src: speed.screenshot, alt: 'O site num celular' }),
      h('div', {},
        speed.film?.length ? [h('p', {}, 'A página carregando no teste do Google, quadro a quadro:'),
          h('ol', { class: 'film' }, speed.film.map((frame) => h('li', {}, h('img', { src: frame.data, alt: '' }), h('span', {}, seconds(frame.at))))),
          // The frames come from the recording; the graded time is Google's estimate for a weaker phone and network.
          speed.lcp ? h('p', { class: 'note' }, `Os quadros são da gravação do teste. Para um celular comum em internet móvel, o Google estima ${seconds(speed.lcp)} até o principal aparecer.`) : null] : null,
        speed.heavy?.length ? [h('h3', {}, `O que mais pesa${speed.bytes ? `, de um total de ${size(speed.bytes)}` : ''}`),
          h('ul', { class: 'heavy' }, speed.heavy.map((file) => h('li', {}, h('span', {}, short(file.url)), h('b', {}, size(file.bytes)))))] : null)));

  const preview = () => audit?.page && part('Como o link aparece no WhatsApp',
    h('div', { class: 'bubble' },
      h('div', { class: audit.page.og.image ? 'thumbnail' : 'thumbnail missing' }, audit.page.og.image ? 'foto configurada' : 'sem foto'),
      h('div', {}, h('strong', {}, audit.page.og.title || audit.page.title || 'sem título'),
        h('span', {}, audit.page.og.description || audit.page.description || 'sem descrição'),
        h('small', {}, business.website))));

  const checklist = () => {
    const groups = [...new Set(items.map((item) => item.group))].filter((group) => group !== 'Google Maps');
    return groups.map((group) => part(group, h('ul', { class: 'checks' }, items.filter((item) => item.group === group).map((item) =>
      h('li', {}, badge(item.level), h('div', {}, h('strong', {}, item.title), item.level === 'good' ? null : h('span', {}, item.meaning)), h('em', {}, item.value))))));
  };

  const broken = () => {
    const list = [...(audit?.links?.internal ?? []), ...(audit?.links?.external ?? [])];
    return list.length ? part('Links que não funcionam', h('ul', { class: 'broken' }, list.map((link) => h('li', {}, h('span', {}, link.url), h('b', {}, link.why))))) : null;
  };

  const signature = h('p', { class: 'signature' });
  const paintSignature = () => {
    const who = [localStorage.getItem('reportName'), localStorage.getItem('reportContact')].filter(Boolean).join(', ');
    signature.textContent = who ? `Preparado por ${who}` : '';
  };
  const sign = (key, label, placeholder) => {
    const input = h('input', { type: 'text', maxlength: 80, placeholder });
    input.value = localStorage.getItem(key) ?? '';
    input.addEventListener('input', () => { localStorage.setItem(key, input.value); paintSignature(); });
    return h('label', {}, label, input);
  };

  // The plan is of this company; the help is the student's own and follows them to the next report.
  const planKey = `reportPlan:${business.id}`;
  const automatic = {
    plan: planText(plan(items)),
    help: offer ? [...offer.points, offer.difference, offer.proof, offer.next].filter(Boolean).join('\n') : '',
  };
  const written = (which) => localStorage.getItem(which === 'plan' ? planKey : 'reportHelp') ?? automatic[which];
  const planned = () => {
    const steps = readPlan(written('plan'));
    return steps.length ? part('Plano para 30 dias', h('ol', { class: 'plan' }, steps.map((step) => h('li', {}, h('strong', {}, step.when), h('span', {}, step.what))))) : null;
  };
  const helping = () => {
    const lines = written('help').split('\n').map((line) => line.trim()).filter(Boolean);
    return lines.length ? part('Como posso ajudar', h('ul', {}, lines.map((line) => h('li', {}, line)))) : null;
  };
  const article = h('article', { class: 'report' });
  const paint = () => article.replaceChildren(...[
    h('header', {},
      business.extra?.photo ? h('img', { src: business.extra.photo, alt: '', referrerpolicy: 'no-referrer', onerror: (e) => e.target.remove() }) : null,
      h('div', {}, h('h1', {}, business.name), h('p', {}, `Raio-X da presença no Google, em ${new Date().toLocaleDateString('pt-BR')}`))),
    scoreboard(), rivals(), phone(), preview(), checklist(), broken(),
    planned(), helping(),
    signature,
  ].flat().filter(Boolean));

  // Only a copy of the sheet goes to paper; the window stays as it is.
  const save = () => {
    document.querySelector('.report-page')?.remove();
    const copy = h('div', { class: 'report-page' }, article.cloneNode(true));
    document.body.append(copy);
    document.body.classList.add('reporting');
    addEventListener('afterprint', () => { copy.remove(); document.body.classList.remove('reporting'); }, { once: true });
    print();
  };

  const editor = (which, key, label) => {
    const area = h('textarea', { rows: 6, maxlength: 1500 });
    area.value = written(which);
    area.addEventListener('input', () => { localStorage.setItem(key, area.value); paint(); });
    const undo = h('button', { class: 'link', type: 'button', onclick: () => {
      localStorage.removeItem(key);
      area.value = automatic[which];
      paint();
    } }, 'Voltar ao texto automático');
    return h('div', {}, h('label', {}, label, area), undo);
  };

  paintSignature();
  paint();
  return [
    h('div', { class: 'report-tools' },
      h('div', { class: 'pair' }, sign('reportName', 'Seu nome ou empresa', 'aparece no fim do relatório'), sign('reportContact', 'Seu contato', 'WhatsApp ou e-mail')),
      h('details', { class: 'report-edit' }, h('summary', {}, 'Editar o relatório'),
        editor('plan', planKey, 'Plano para 30 dias, um passo por linha'),
        editor('help', 'reportHelp', 'Como posso ajudar, um item por linha')),
      h('div', { class: 'bar' }, h('button', { class: 'btn small', type: 'button', onclick: save }, 'Salvar em PDF')),
      h('p', { class: 'note' }, 'Na janela que abrir, escolha "Salvar como PDF".')),
    article,
  ];
}
