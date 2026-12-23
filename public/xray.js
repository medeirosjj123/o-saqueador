import { compare } from './compare.js';
import { kind, solves } from './fit.js';

/** "112 Followers, 9 Following, 6 Posts - See ..." as the student would say it; anything else as it came. */
function inPortuguese(description) {
  const [, followers, posts] = description.match(/^([\d.,KM]+) Followers, [\d.,KM]+ Following, ([\d.,KM]+) Posts/) ?? [];
  const local = (n) => n.replace(/[.,]/g, (c) => (c === ',' ? '.' : ','));
  return followers ? `${local(followers)} seguidores, ${local(posts)} publicações` : description;
}

/**
 * The window of "Analisar": the site on a phone, each step marked when it really finishes, and three tabs:
 * what was found, the message and the sheet to send. Closing it before the writing starts costs nothing.
 */
export function openXray({ h, api, skeleton, business, search, contacts, standard, seoReport, editor, report, done }) {
  const name = business.name;
  let answer;
  let speed;
  let seo;
  let seoError;
  let offer;
  const shot = h('div', { class: 'phone' });
  const scores = h('div', { class: 'scores' });
  const steps = h('ol', { class: 'steps', 'aria-live': 'polite' });
  const panels = { diagnosis: h('div'), message: h('div'), report: h('div') };
  const TABS = [['diagnosis', 'Diagnóstico'], ['message', 'Mensagem'], ['report', 'Relatório']];
  const choose = (tab) => {
    for (const [id, panel] of Object.entries(panels)) panel.hidden = id !== tab;
    for (const button of nav.children) button.setAttribute('aria-selected', String(button.dataset.tab === tab));
  };
  const nav = h('div', { class: 'xray-tabs', role: 'tablist' }, TABS.map(([id, label]) =>
    h('button', { type: 'button', role: 'tab', 'data-tab': id, onclick: () => choose(id) }, label)));
  const dialog = h('dialog', { class: 'popup xray', 'aria-label': `Análise de ${name}`, onclose: () => { dialog.remove(); removeEventListener('hashchange', close); done(answer); } },
    h('div', { class: 'bar xray-top' }, h('h2', {}, name), h('button', { class: 'btn small line', type: 'button', onclick: () => dialog.close() }, 'Fechar')),
    h('div', { class: 'xray-contacts' }, contacts()),
    h('div', { class: 'xray-head' }, shot, h('div', {}, steps, scores)),
    nav, Object.values(panels));
  const close = () => dialog.close();
  addEventListener('hashchange', close);
  document.body.append(dialog);
  dialog.showModal();
  choose('diagnosis');

  async function step(label, work) {
    const note = h('small');
    const li = h('li', { class: 'running' }, h('span', {}, label), note);
    steps.append(li);
    try {
      // A moment on screen even when the answer is already saved, so the eye can follow.
      const [value] = await Promise.all([work(), new Promise((ok) => setTimeout(ok, 450))]);
      li.className = 'done';
      note.textContent = value?.note ?? '';
      return value;
    } catch (e) {
      li.className = 'failed';
      note.textContent = e.message;
      return null;
    }
  }

  // Google takes its time with the picture of the site, so it does not hold the steps.
  function picture() {
    const photo = () => (business.extra?.photo ? h('img', { src: business.extra.photo, alt: '', referrerpolicy: 'no-referrer' }) : h('p', { class: 'note' }, 'Sem imagem.'));
    if (!business.website) return void shot.replaceChildren(photo(), h('p', { class: 'note' }, 'Não tem site.'));
    shot.replaceChildren(h('span', { class: 'bone picture' }), h('p', { class: 'note' }, 'Fotografando o site no celular…'));
    return api(`/businesses/${business.id}/seo`, 'POST').then((report) => {
      const { speed } = report;
      seo = report;
      shot.replaceChildren(speed?.screenshot ? h('img', { class: 'screen', src: speed.screenshot, alt: `O site de ${name} num celular` }) : photo());
      const dial = (label, value) => h('div', { class: `score ${value >= 90 ? 'good' : value >= 50 ? 'mid' : 'low'}` }, h('b', {}, value), label);
      if (speed) scores.replaceChildren(dial('Velocidade no celular', speed.performance), dial('SEO, segundo o Google', speed.seo));
      return speed;
    }).catch((e) => { seoError = e.message; shot.replaceChildren(photo(), h('p', { class: 'note' }, 'O Google não mandou o print agora.')); });
  }

  const block = (title, ...children) => h('section', {}, h('h3', {}, title), ...children);
  const none = (text) => h('p', { class: 'note' }, text);
  /** The weak points, marking the ones the student's service solves. */
  const points = (list) => h('ul', { class: 'points' }, list.map((point) => {
    const mine = offer && solves(offer.service, point, offer.points);
    return h('li', { class: mine ? 'mine' : '' }, h('span', {}, point), mine ? h('small', {}, 'você resolve') : null);
  }));

  function diagnosis({ age, instagram, gaps }) {
    const slow = speed && speed.performance < 70 ? [`Site lento no celular: nota ${speed.performance} de 100`] : [];
    const weak = [...new Set([...gaps, ...slow, ...business.problems.map((p) => p[0].toUpperCase() + p.slice(1))])];
    const onMaps = weak.filter((point) => kind(point) === 'maps');
    const onSite = weak.filter((point) => kind(point) === 'site');
    const handle = instagram?.handle;
    return [
      block('No Google Maps', onMaps.length ? points(onMaps) : none('Nada fraco em relação a quem aparece na frente.')),
      block('No site', onSite.length ? points(onSite) : none(business.website ? 'Nenhum problema verificado.' : 'Não tem site.'),
        seo ? seoReport(seo, { scores: false }) : business.website ? none(seoError ?? 'O Google não respondeu agora.') : null),
      block('Sobre a empresa',
        answer?.summary ? h('p', {}, answer.summary) : null,
        h('p', {}, age?.facts.length ? `${age.facts.join('. ')}.` : 'Não descobri há quanto tempo existe.'),
        handle ? [
          h('p', {}, h('a', { href: `https://instagram.com/${encodeURIComponent(handle)}`, target: '_blank', rel: 'noopener noreferrer' }, `@${handle}`),
            instagram.description ? ` ${inPortuguese(instagram.description)}` : ' (o Instagram não deixou ler o perfil)'),
        ] : h('p', {}, 'Instagram não encontrado.')),
    ];
  }

  const message = h('div');
  const write = () => api(`/businesses/${business.id}/proposal`, 'POST');

  async function rewrite() {
    const before = [...message.childNodes];
    message.replaceChildren(h('p', { class: 'note', role: 'status' }, 'Escrevendo o texto…'), skeleton('lines', 1));
    try {
      answer = await write();
      message.replaceChildren(...editor(answer, rewrite));
    } catch (e) {
      message.replaceChildren(h('p', { class: 'alert' }, e.message), ...before);
    }
  }

  async function run() {
    for (const panel of Object.values(panels)) panel.replaceChildren(skeleton('lines', 2));
    shot.classList.add('scanning');
    const [mine, saved] = await Promise.all([api('/offer'), api(`/businesses/${business.id}/proposal`)]);
    offer = mine.offer;
    const post = (path) => api(`/businesses/${business.id}/${path}`, 'POST');
    await step(business.website ? 'Abrindo o site' : 'Conferindo a ficha do Google', async () => {
      if (business.enrich_status === 'pending') Object.assign(business, await post('enrich').catch(() => ({})));
      const { pages } = await post('xray/site');
      return { note: pages ? `${pages} ${pages === 1 ? 'página lida' : 'páginas lidas'}` : business.website ? 'o site não abriu' : 'sem site' };
    });
    // The window shows the contacts that have just been read.
    dialog.querySelector('.xray-contacts').replaceChildren(...contacts().filter(Boolean));
    const age = await step('Vendo há quanto tempo existe', async () => {
      const found = await post('xray/age');
      return { ...found, note: found.facts[0] ?? 'não encontrei' };
    });
    const instagram = await step('Procurando o Instagram', async () => {
      const found = await post('xray/instagram');
      return { ...found, note: found.handle ? `@${found.handle}` : 'não encontrei' };
    });
    const { gaps } = await step('Comparando com quem aparece na frente', async () => {
      const found = compare(business, search.businesses);
      return { gaps: found?.gaps ?? [], note: found ? `${found.position}º no Maps` : '' };
    });
    if (business.website) {
      await step('Medindo o site no celular', async () => {
        speed = await measured;
        return { note: speed ? `velocidade ${speed.performance} de 100` : 'o Google não respondeu' };
      });
    }
    let audit = null;
    if (business.website) {
      audit = await step('Auditando SEO técnico e links', async () => {
        const found = await post('audit');
        const broken = (found.links?.internal.length ?? 0) + (found.links?.external.length ?? 0);
        return { ...found, note: found.links ? `${found.links.checked} links conferidos, ${broken} quebrados` : 'o site não abriu' };
      });
    }
    panels.report.replaceChildren(...report({ offer, seo, audit }));
    const paintDiagnosis = () => panels.diagnosis.replaceChildren(...diagnosis({ age, instagram, gaps }));
    paintDiagnosis();
    const messageTab = (...children) => panels.message.replaceChildren(...[...children, ...standard()].filter(Boolean));
    if (!offer) {
      return messageTab(h('p', { class: 'alert' }, 'Diga o que você vende para eu escrever a proposta.'),
        h('a', { class: 'btn small', href: '#config/agente' }, 'Dizer o que eu vendo'));
    }
    messageTab(message);
    message.replaceChildren(skeleton('lines', 1));
    if (!dialog.open) return;
    await step('Escrevendo a proposta', async () => { answer = saved.answer ?? await write(); });
    message.replaceChildren(...(answer ? editor(answer, rewrite) : [h('button', { class: 'btn small', type: 'button', onclick: rewrite }, 'Tentar escrever de novo')]));
    paintDiagnosis();
  }

  const measured = picture();
  run().catch((e) => panels.diagnosis.replaceChildren(h('p', { class: 'alert' }, e.message)))
    .finally(() => Promise.resolve(measured).then(() => shot.classList.remove('scanning')));
}
