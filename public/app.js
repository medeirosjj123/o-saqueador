import { fill, formatPhone, mailLink, toCsv, waLink } from './format.js';
import { MODELS } from './models.js';
import { createBoard } from './board.js';

const app = document.getElementById('app');
const top = document.getElementById('top');
let me = null;
let view = 0; // changes on every navigation, so late answers are ignored

/** Builds an element. Text always goes in as text, never as HTML. */
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (value === true) el.setAttribute(key, '');
    else if (value !== false && value != null) el.setAttribute(key, value);
  }
  el.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

async function api(path, method = 'GET', body) {
  let res;
  try {
    res = await fetch('/api' + path, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body && JSON.stringify(body) });
  } catch {
    throw new Error('Sem conexão. Confira sua internet e tente de novo.');
  }
  const data = await res.json().catch(() => ({}));
  if (res.ok) return data;
  if (res.status === 401 && me) { me = null; route(); }
  throw Object.assign(new Error(data.error || 'O Saqueador tropeçou. Tente de novo.'), { needsKey: data.needsKey });
}

const sheet = (...children) => h('div', { class: 'sheet' }, me ? tabs() : null, children);
const show = (...children) => app.replaceChildren(...children);
const alertBox = () => h('p', { class: 'alert', role: 'alert', hidden: true });
const say = (box, message) => { box.textContent = message; box.hidden = !message; };

/** A form whose button is locked while it runs and whose errors appear below it. */
function form(fields, label, run) {
  const error = alertBox();
  const button = h('button', { class: 'btn', type: 'submit' }, label);
  return h('form', {
    onsubmit: async (event) => {
      event.preventDefault();
      say(error, '');
      button.disabled = true;
      button.textContent = 'Um instante…';
      try {
        await run(Object.fromEntries(new FormData(event.target)));
      } catch (e) {
        say(error, e.message);
      }
      button.disabled = false;
      button.textContent = label;
    },
  }, fields, button, error);
}

const field = (label, props) => h('label', {}, label, h(props.rows ? 'textarea' : 'input', props));

const TABS = [['roteiro', 'Roteiro'], ['mensagens', 'Mensagens'], ['whatsapp', 'WhatsApp'], ['horarios', 'Horários'], ['chave', 'Chave de busca']];

function header() {
  const link = (href, text) => h('a', { href, 'aria-current': location.hash === href || location.hash.startsWith(href + '/') ? 'page' : null }, text);
  top.replaceChildren(
    h('a', { class: 'brand', href: '#buscar' }, 'O ', h('b', {}, 'Saqueador')),
    me ? h('nav', {},
      me.whatsapp ? light : null,
      link('#buscar', 'Buscar'), me.whatsapp ? [link('#fila', 'Fila'), link('#conversas', 'Conversas')] : null,
      link('#config', 'Configurações'), me.isAdmin ? link('#capitao', 'Capitão') : null,
      h('button', { onclick: async () => { await api('/logout', 'POST'); me = null; location.hash = ''; route(); } }, 'Sair')) : '',
  );
}

/** Whether this account's WhatsApp is up, on every page. One element, so redrawing the menu keeps its colour. */
const light = h('a', { class: 'wa-light', href: '#config/whatsapp', role: 'status' }, 'WhatsApp');
const LIGHT = { connected: 'conectado', connecting: 'conectando', off: 'caiu', none: 'não conectado', unknown: 'sem resposta' };
async function checkLight() {
  if (!me?.whatsapp || document.hidden) return;
  const state = await api('/whatsapp/state').then((data) => data.state, () => 'unknown');
  light.dataset.state = state;
  light.textContent = `WhatsApp ${LIGHT[state]}`;
}
setInterval(checkLight, 15_000);
document.addEventListener('visibilitychange', checkLight);

/** The tabs of Configurações, printed at the top of each of its pages. */
function tabs() {
  const current = location.hash.match(/^#config(?:\/([a-z]+))?/);
  if (!current) return null;
  const active = current[1] ?? (me.whatsapp ? 'roteiro' : 'mensagens');
  return h('nav', { class: 'tabs', 'aria-label': 'Configurações' }, TABS.filter(([id]) => me.whatsapp || id === 'mensagens' || id === 'chave')
    .map(([id, label]) => h('a', { href: `#config/${id}`, 'aria-current': id === active ? 'page' : null }, label)));
}

const portrait = () => h('img', { class: 'portrait', src: '/img/saqueador.jpg', alt: 'O Saqueador, pirata de lenço vermelho gritando o ataque no convés, sabre em punho' });

function loginView() {
  const box = h('div');
  const askEmail = () => box.replaceChildren(
    form(field('Seu e-mail da compra', { name: 'email', type: 'email', autocomplete: 'email', required: true }), 'Receber o código', async ({ email }) => {
      await api('/login/code', 'POST', { email });
      askCode(email);
    }));
  const askCode = (email) => box.replaceChildren(
    h('p', { class: 'note' }, `Se ${email} está na tripulação, o código chegou agora. Veja também o spam.`),
    form(field('Código de 6 números', { name: 'code', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 6, required: true }), 'Entrar', async ({ code }) => {
      await api('/login/verify', 'POST', { email, code });
      location.hash = '#buscar';
      await start();
    }),
    h('p', {}, h('button', { class: 'link', type: 'button', onclick: askEmail }, 'Usar outro e-mail')));
  askEmail();
  show(sheet(h('div', { class: 'hero' },
    h('div', {}, h('h1', {}, 'Quem precisa de você está no mapa'), h('p', { class: 'lead' }, 'Me diga o ramo e o bairro. Eu invado o mapa e volto com os contatos.'), box),
    portrait())));
}

async function searchView(current) {
  const data = await api('/searches');
  if (current !== view) return;
  show(sheet(
    h('div', { class: 'hero' },
      h('div', {},
        h('h1', {}, 'O que eu procuro, e onde?'),
        h('p', { class: 'lead' }, 'Um ramo e um lugar. Quanto mais certeiro o bairro, melhor a mira.'),
        form(h('div', { class: 'pair' },
          field('Ramo', { name: 'segment', placeholder: 'dedetização', minlength: 2, maxlength: 80, required: true }),
          field('Bairro e cidade', { name: 'region', placeholder: 'Santana, São Paulo', minlength: 2, maxlength: 120, required: true })),
        'Mandar o Saqueador', async (values) => {
          try {
            const { searchId } = await api('/search', 'POST', values);
            location.hash = `#resultado/${searchId}`;
          } catch (e) {
            if (!e.needsKey) throw e;
            location.hash = '#config/chave';
          }
        }),
        h('p', { class: 'note' }, data.source === 'serper' ? 'Buscando com a sua chave do Serper.'
          : data.source === 'none' ? ['Suas buscas grátis acabaram. ', h('a', { href: '#config/chave' }, 'Cadastre a sua chave do Serper'), ' para continuar.']
          : `${data.captain ? 'Buscas de hoje' : 'Buscas grátis'}: restam ${data.remaining} de ${data.limit}. Repetir uma busca recente não gasta.`)),
      portrait()),
    data.searches.length ? h('section', { class: 'block' },
      h('h2', {}, 'O que eu já trouxe'),
      h('ul', { class: 'history' }, data.searches.map((s) => h('li', {}, h('a', { href: `#resultado/${s.id}` },
        h('span', {}, `${s.segment} em ${s.region}`), h('span', { class: 'note' }, `${s.total} empresas`)))))) : null,
  ));
}

const FILTERS = { todas: () => true, 'com WhatsApp': (b) => b.whatsapp, 'com e-mail': (b) => b.email, 'sem site': (b) => !b.website, quentes: (b) => b.heat === 'quente',
};

/** Title, description, headings and Google's PageSpeed, each with a plain verdict. */
function seoReport(report) {
  const line = (label, value, ok, advice) => h('li', { class: ok ? 'ok' : 'bad' },
    h('strong', {}, `${ok ? '✔' : '✖'} ${label}`), h('span', {}, value), ok ? null : h('small', {}, advice));
  const score = (label, value) => h('div', { class: `score ${value >= 90 ? 'good' : value >= 50 ? 'mid' : 'low'}` }, h('b', {}, value), label);
  const { page, speed } = report;
  return [
    speed ? h('div', { class: 'scores' }, score('Velocidade no celular', speed.performance), score('SEO, segundo o Google', speed.seo),
      speed.loading ? h('p', { class: 'note' }, `O principal demora ${speed.loading} para aparecer.`) : null)
      : h('p', { class: 'note' }, 'O Google não respondeu o PageSpeed agora.'),
    page ? h('ul', { class: 'onpage' },
      line('Título', page.title || 'sem título', page.title.length >= 30 && page.title.length <= 60, `O ideal é ter de 30 a 60 letras; tem ${page.title.length}.`),
      line('Descrição', page.description || 'sem descrição', page.description.length >= 70 && page.description.length <= 160, `O ideal é ter de 70 a 160 letras; tem ${page.description.length}.`),
      line('H1', page.h1.join(' | ') || 'nenhum', page.h1.length === 1, page.h1.length ? 'O ideal é um só.' : 'A página não diz qual é o assunto principal.'),
      line('H2', page.h2.join(' | ') || 'nenhum', page.h2.length >= 2, 'Faltam subtítulos para organizar o conteúdo.'),
    ) : h('p', { class: 'note' }, 'Não consegui abrir a página para ler os títulos.'),
  ].flat().filter(Boolean);
}

/** Shows the message and only sends after a yes. Without a connected WhatsApp, says how to connect. */
async function confirmAndSend(business, templates, sent) {
  const box = h('div');
  const dialog = h('dialog', { class: 'popup', 'aria-label': `Mandar mensagem para ${business.name}`, onclose: () => dialog.remove() }, box);
  document.body.append(dialog);
  const close = (label = 'Cancelar') => h('button', { class: 'btn small line', type: 'button', onclick: () => dialog.close() }, label);
  const own = h('a', { class: 'link', href: waLink(business.whatsapp, templates.whatsapp, business.name, business.pitch), target: '_blank', rel: 'noopener noreferrer', onclick: () => dialog.close() }, 'Abrir no meu WhatsApp');
  const paint = (...children) => box.replaceChildren(...children.filter(Boolean));
  paint(h('p', { class: 'note' }, 'Conferindo o seu WhatsApp…'));
  dialog.showModal();
  let status;
  try {
    status = await api('/whatsapp');
    // After a restart the connection takes a few seconds to come back.
    for (let i = 0; i < 5 && status.state === 'connecting' && dialog.open; i++) {
      await new Promise((r) => setTimeout(r, 1500));
      status = await api('/whatsapp');
    }
  } catch (e) {
    return paint(h('p', { class: 'alert' }, e.message), close('Fechar'));
  }
  if (status.state !== 'connected') {
    return paint(
      h('h2', {}, 'WhatsApp não conectado'),
      h('p', {}, 'Para eu mandar a mensagem, conecte o seu número primeiro.'),
      h('div', { class: 'bar' }, h('a', { class: 'btn small', href: '#config/whatsapp', onclick: () => dialog.close() }, 'Conectar meu WhatsApp'), close()),
      h('p', {}, own));
  }
  const error = alertBox();
  paint(
    h('h2', {}, `Mandar para ${business.name}?`),
    h('p', { class: 'note' }, `A mensagem vai ser enviada agora para ${formatPhone('+' + business.whatsapp)}. Confirma?`),
    h('p', { class: 'preview' }, fill(templates.whatsapp, business.name, business.pitch)),
    h('div', { class: 'bar' },
      h('button', { class: 'btn small', type: 'button', onclick: async (event) => {
        event.target.disabled = true;
        say(error, '');
        try {
          await api('/whatsapp/now', 'POST', { businessId: business.id });
          sent();
          paint(h('h2', {}, 'Mensagem enviada'), h('div', { class: 'bar' },
            h('a', { class: 'btn small', href: `#conversas/${business.whatsapp}`, onclick: () => dialog.close() }, 'Ver a conversa'), close('Fechar')));
        } catch (e) {
          say(error, e.message);
          event.target.disabled = false;
        }
      } }, 'Sim, enviar'),
      close()),
    error);
}

function businessRow(business, templates, changed, selected) {
  const li = h('li');
  const seoBox = h('div', { class: 'seo', hidden: true, 'aria-live': 'polite' });
  const seoButton = h('button', { class: 'btn small line', type: 'button', onclick: async () => {
    if (seoBox.childElementCount && !seoBox.dataset.error) return void (seoBox.hidden = !seoBox.hidden);
    seoBox.hidden = false;
    delete seoBox.dataset.error;
    seoBox.replaceChildren(h('p', { class: 'note' }, 'Espiando o SEO… o Google leva até um minuto.'));
    seoButton.disabled = true;
    try {
      seoBox.replaceChildren(...seoReport(await api(`/businesses/${business.id}/seo`, 'POST')));
    } catch (e) {
      seoBox.dataset.error = '1';
      seoBox.replaceChildren(h('p', { class: 'alert' }, e.message));
    }
    seoButton.disabled = false;
  } }, 'SEO');
  const paint = () => {
    const b = business;
    li.className = `${b.contacted ? 'done ' : ''}${b.heat ?? ''}`;
    const external = { target: '_blank', rel: 'noopener noreferrer' };
    const site = b.website && /^https?:\/\//i.test(b.website);
    li.replaceChildren(...[
      b.extra?.photo ? h('img', { class: 'thumb', src: b.extra.photo, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', onerror: (e) => e.target.remove() }) : null,
      h('div', { class: 'body' },
        selected && b.whatsapp ? h('label', { class: 'pick' }, h('input', {
          type: 'checkbox', checked: selected.has(b.id), 'aria-label': `Marcar ${b.name} para a fila`,
          onchange: (event) => { if (event.target.checked) selected.add(b.id); else selected.delete(b.id); changed(); },
        }), 'pôr na fila') : null,
        h('h3', {}, b.name),
        h('div', { class: 'facts' },
          b.rating ? h('span', { class: 'rating' }, `★ ${String(b.rating).replace('.', ',')} (${b.votes ?? 0})`) : h('span', {}, 'sem avaliações'),
          b.extra?.category ? h('span', {}, b.extra.category) : null),
        b.problems.length ? h('ul', { class: 'problems', 'aria-label': 'O que está faltando' }, b.problems.map((p) => h('li', {}, p))) : null,
        b.address ? h('div', { class: 'note' }, b.address) : null,
        h('div', { class: 'facts' },
          b.phone ? h('a', { href: `tel:${b.phone.replace(/[^+\d]/g, '')}` }, formatPhone(b.phone)) : null,
          site ? h('a', { href: b.website, ...external }, 'Site') : null,
          b.instagram ? h('a', { href: `https://instagram.com/${encodeURIComponent(b.instagram)}`, ...external }, `@${b.instagram}`) : null,
          b.email ? h('span', {}, b.email) : null),
        b.enrich_status === 'pending' ? h('div', { class: 'note' }, 'Espiando o site…') : null,
        b.enrich_status === 'failed' ? h('div', { class: 'note' }, 'O site não abriu. Vale o que veio do mapa.') : null),
      h('div', { class: 'actions' },
        // With the connection feature off, the button keeps opening WhatsApp itself.
        b.whatsapp && me.whatsapp ? h('button', { class: 'btn small', type: 'button', onclick: () => confirmAndSend(b, templates, () => { b.contacted = 1; paint(); }) }, 'WhatsApp') : null,
        b.whatsapp && !me.whatsapp ? h('a', { class: 'btn small', href: waLink(b.whatsapp, templates.whatsapp, b.name, b.pitch), ...external }, 'WhatsApp') : null,
        b.email ? h('a', { class: 'btn small line', href: mailLink(b.email, templates.subject, templates.body, b.name, b.pitch) }, 'E-mail') : null,
        site ? seoButton : null,
        h('label', {}, h('input', {
          type: 'checkbox', checked: !!b.contacted,
          onchange: async (event) => {
            const contacted = event.target.checked;
            try {
              await api(`/businesses/${b.id}/contacted`, 'POST', { contacted });
              b.contacted = contacted ? 1 : 0;
            } catch (e) { alert(e.message); }
            paint();
          },
        }), 'já chamei'),
        b.heat ? h('span', { class: `heat ${b.heat}` }, b.heat === 'quente' ? 'Quente' : 'Morno') : null),
      seoBox,
    ].filter(Boolean));
    changed();
  };
  return { li, paint };
}

async function resultView(current, id) {
  show(sheet(h('p', { class: 'note' }, 'Abrindo o mapa…')));
  const [search, templates] = await Promise.all([api(`/searches/${id}`), api('/templates')]);
  if (current !== view) return;
  const list = search.businesses;
  let filter = 'todas';
  const progress = h('p', { class: 'note', role: 'status' });
  const chips = h('div', { class: 'bar' });
  const score = h('p', { class: 'scoreboard' });
  const rowList = h('ul', { class: 'rows leads' });
  const rows = [];
  const selected = me.whatsapp ? new Set() : null;
  const queueBar = h('div', { class: 'queue-bar' });
  const paintQueueBar = () => {
    if (!selected) return;
    const count = selected.size;
    const callable = list.filter((b) => b.whatsapp && !b.contacted);
    queueBar.replaceChildren(
      h('button', { class: 'btn small', type: 'button', disabled: !count, onclick: confirmSend }, `Adicionar à fila (${count})`),
      h('button', { class: 'btn small line', type: 'button', disabled: !callable.length, onclick: () => {
        for (const b of callable.filter(FILTERS[filter])) selected.add(b.id);
        rows.forEach((row) => row.paint());
      } }, 'Marcar todas'),
      count ? h('button', { class: 'link', type: 'button', onclick: () => { selected.clear(); rows.forEach((row) => row.paint()); } }, 'Limpar') : '');
  };
  // Nothing goes out before the student has read the message and the number of companies.
  const confirmSend = () => {
    const first = list.find((b) => selected.has(b.id));
    const error = alertBox();
    queueBar.replaceChildren(h('div', { class: 'confirm' },
      h('h2', {}, `Adicionar ${selected.size} à fila?`),
      h('p', { class: 'preview' }, fill(templates.whatsapp, first.name, first.pitch)),
      h('p', { class: 'note' }, `Eu mando sozinho, uma por vez, a cada 10 a 12 minutos, das 8h às 21h, 20 por dia${selected.size > 20 ? `: leva uns ${Math.ceil(selected.size / 20)} dias` : ''}. Pode fechar a página. Mensagem demais ou para quem não quer pode banir o seu número.`),
      h('div', { class: 'bar' },
        h('button', { class: 'btn small', type: 'button', onclick: async (event) => {
          event.target.disabled = true;
          try {
            await api('/whatsapp/send', 'POST', { businessIds: [...selected] });
            location.hash = '#fila';
          } catch (e) {
            say(error, e.message);
            event.target.disabled = false;
          }
        } }, 'Sim, adicionar'),
        h('button', { class: 'btn small line', type: 'button', onclick: paintQueueBar }, 'Voltar')),
      error));
  };
  const refresh = () => {
    chips.replaceChildren(
      ...Object.entries(FILTERS).map(([name, test]) => h('button', {
        class: 'chip', type: 'button', 'aria-pressed': String(filter === name), onclick: () => { filter = name; refresh(); },
      }, `${name} (${list.filter(test).length})`)),
      h('button', { class: 'btn small', type: 'button', onclick: hottestFirst }, 'Mais quentes primeiro'),
      h('button', { class: 'btn small line', type: 'button', onclick: download }, 'Baixar planilha'));
    const have = (problem) => list.filter((b) => b.problems.includes(problem)).length;
    score.replaceChildren(...[['sem site', 'sem site'], ['poucas avaliações', 'com poucas avaliações'], ['ruim no celular', 'com site ruim no celular'], ['sem Pixel do Meta', 'sem Pixel do Meta']]
      .filter(([p]) => have(p)).map(([p, label]) => h('span', {}, h('b', {}, have(p)), label)));
    rows.forEach((row, i) => { row.li.hidden = !FILTERS[filter](list[i]); });
    // Do not replace the confirmation while it is open.
    if (!queueBar.querySelector('.confirm')) paintQueueBar();
  };
  // On request, not by itself: rows moving while the sites are still being read would be confusing.
  const WEIGHT = { quente: 2, morno: 1 };
  const hottestFirst = () => {
    const order = list.map((b, i) => i).sort((a, b) => (WEIGHT[list[b].heat] ?? 0) - (WEIGHT[list[a].heat] ?? 0) || list[b].problems.length - list[a].problems.length);
    rowList.append(...order.map((i) => rows[i].li));
  };
  const download = () => {
    const url = URL.createObjectURL(new Blob([toCsv(list.filter(FILTERS[filter]))], { type: 'text/csv;charset=utf-8' }));
    h('a', { href: url, download: `saqueador-${search.segment}-${search.region}.csv`.replace(/[^\p{L}\p{N}.-]+/gu, '-') }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  rows.push(...list.map((b) => businessRow(b, templates, () => queueMicrotask(refresh), selected)));
  rows.forEach((row) => row.paint());
  rowList.append(...rows.map((r) => r.li));
  show(sheet(
    h('h1', {}, list.length ? `Achei ${list.length} por aqui` : 'Não vi nada daqui'),
    h('p', { class: 'lead' }, list.length ? `${search.segment}, perto de ${search.place}.` : 'Tente outro nome para o ramo ou um lugar maior. Essa busca não foi descontada.'),
    list.length ? [score, progress, chips, rowList, selected ? queueBar : null] : h('a', { class: 'btn', href: '#buscar' }, 'Nova busca'),
  ));

  // Visit the sites a few at a time; the list is usable meanwhile.
  const queue = list.map((_, i) => i).filter((i) => list[i].enrich_status === 'pending');
  const total = queue.length;
  let done = 0;
  const report = () => { progress.textContent = done < total ? `Espiando os sites: ${done} de ${total}.` : ''; };
  report();
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (queue.length && current === view) {
      const i = queue.shift();
      try {
        Object.assign(list[i], await api(`/businesses/${list[i].id}/enrich`, 'POST'));
      } catch {
        list[i].enrich_status = 'failed';
      }
      done++;
      if (current !== view) return;
      // Repaint only this row, so the page does not jump.
      rows[i].paint();
      report();
    }
  }));
}

async function messagesView(current) {
  const templates = await api('/templates');
  if (current !== view) return;
  const saved = h('p', { class: 'note', role: 'status' });
  const messageForm = form([
    field('Mensagem de WhatsApp', { name: 'whatsapp', rows: 4, maxlength: 1000, required: true }),
    field('Assunto do e-mail', { name: 'subject', maxlength: 150, required: true }),
    field('Texto do e-mail', { name: 'body', rows: 8, maxlength: 3000, required: true }),
  ], 'Salvar mensagens', async (values) => {
    await api('/templates', 'PUT', values);
    saved.textContent = 'Mensagens salvas.';
  });
  for (const [name, value] of Object.entries(templates)) messageForm.elements[name].value = value;
  show(sheet(
    h('h1', {}, 'Mensagens'),
    h('p', { class: 'lead' }, 'Escreva do seu jeito. Onde estiver {empresa}, eu coloco o nome de quem você vai chamar. Onde estiver {problema}, o que notei nela, como “vi que vocês ainda não têm um site”.'),
    h('section', { class: 'card' }, messageForm, saved),
    me.whatsapp ? h('p', {}, h('a', { href: '#config/roteiro' }, 'O que acontece depois da primeira mensagem fica no Roteiro')) : null));
}

/** The script on a board, with a rehearsal beside it. */
async function scriptView(current) {
  const [templates, flow, inbox] = await Promise.all([api('/templates'), api('/whatsapp/flow'), api('/whatsapp/conversations')]);
  if (current !== view) return;
  const check = (checked) => h('input', { type: 'checkbox', checked });
  const switched = (input, label) => h('label', { class: 'switch' }, input, h('span', {}, label));
  const autoOn = check(flow.autoOn);
  const followOn = check(flow.followOn);
  const error = alertBox();
  const saved = h('p', { class: 'note saved', role: 'status' });
  const board = createBoard({ h, labels: inbox.labels.map((l) => l.name), onChange: () => (saved.textContent = 'Há mudanças para salvar.') });
  const draft = () => ({ autoOn: autoOn.checked, followOn: followOn.checked, board: board.read() });

  const save = h('button', { class: 'btn small', type: 'button', onclick: async () => {
    say(error, '');
    saved.textContent = '';
    save.disabled = true;
    try {
      // The board is checked first, so a mistake there does not half-save.
      await api('/whatsapp/flow', 'PUT', draft());
      await api('/templates', 'PUT', { ...templates, whatsapp: board.firstMessage() });
      saved.textContent = 'Roteiro salvo.';
    } catch (e) { say(error, e.message); }
    save.disabled = false;
  } }, 'Salvar roteiro');

  // Simulator: plays the company against what is on the board, saved or not. Nothing is sent.
  const EXAMPLE = ['Dedetizadora Exemplo', 'vi que vocês ainda não têm um site'];
  const talk = h('div', { class: 'bubbles', 'aria-live': 'polite' });
  const answer = h('input', { maxlength: 500, placeholder: 'Responda como a empresa', 'aria-label': 'Responda como se fosse a empresa' });
  let state;
  /** Each new rehearsal gets a number, so a reply still being "typed" for the old one is dropped. */
  let round = 0;
  let busy = false;
  const bubble = (kind, message) => {
    talk.append(h('div', { class: `bubble ${kind}` }, h('p', {}, message)));
    talk.scrollTo({ top: talk.scrollHeight, behavior: 'smooth' });
  };
  /** Three dots for a moment, longer for a longer message, then the message. False if the rehearsal restarted. */
  const type = async (message) => {
    const mine = round;
    busy = true;
    const dots = h('div', { class: 'bubble mine typing', role: 'status', 'aria-label': 'Escrevendo' }, h('i'), h('i'), h('i'));
    talk.append(dots);
    talk.scrollTo({ top: talk.scrollHeight, behavior: 'smooth' });
    await new Promise((r) => setTimeout(r, Math.min(2200, 700 + message.length * 9)));
    dots.remove();
    if (mine !== round) return false;
    busy = false;
    bubble('mine', message);
    return true;
  };
  const restart = () => {
    state = { at: 'start', seen: ['start'], closed: false, waiting: true };
    round++;
    talk.replaceChildren();
    board.highlight('start');
    type(fill(board.firstMessage(), ...EXAMPLE));
  };
  const respond = async (event) => {
    event.preventDefault();
    const text = answer.value.trim();
    // What was typed stays in the field until the Saqueador finishes "writing".
    if (!text || busy) return;
    answer.value = '';
    bubble('theirs', text);
    state.waiting = false;
    if (state.closed) return bubble('note-line', 'Essa empresa disse que não quer. Nada mais é enviado.');
    const mine = round;
    busy = true;
    try {
      const result = await api('/whatsapp/flow/try', 'POST', { ...draft(), text, at: state.at, seen: state.seen });
      if (mine !== round) return;
      busy = false;
      Object.assign(state, { at: result.at, seen: result.seen, closed: result.kind === 'no', waiting: result.kind === 'move' });
      board.highlight(state.at);
      if (result.reply && !(await type(result.reply))) return;
      const did = { no: 'Paro por aqui: nada mais é enviado.', silent: autoOn.checked ? 'Nenhuma linha para essa resposta. A conversa fica para você.' : '"Responder sozinho" está desligado.', move: '' }[result.kind];
      const note = [did, result.label ? `Etiqueta: ${result.label}.` : ''].filter(Boolean).join(' ');
      if (note) bubble('note-line', note);
    } catch (e) {
      busy = false;
      bubble('note-line', e.message);
    }
  };
  const silence = () => {
    if (busy) return;
    if (!followOn.checked) return bubble('note-line', '"Insistir" está desligado: nada é enviado sem resposta.');
    if (state.closed || !state.waiting) return bubble('note-line', 'A empresa respondeu por último, então não insisto.');
    const { nodes } = board.read();
    const silent = nodes.find((n) => n.id === state.at)?.silent;
    const next = nodes.find((n) => n.id === silent?.next);
    if (!next || state.seen.includes(next.id)) return bubble('note-line', 'Este bloco não tem linha de "sem resposta".');
    bubble('note-line', `${silent.days} dias sem resposta…`);
    state.at = next.id;
    state.seen.push(next.id);
    board.highlight(next.id);
    if (next.text) type(fill(next.text, ...EXAMPLE));
  };
  const simulator = h('aside', { class: 'simulator', 'aria-label': 'Simulador' },
    h('h2', {}, 'Simulador'),
    h('p', { class: 'note' }, 'Faça de conta que você é a empresa. Nada é enviado.'),
    talk,
    h('form', { class: 'composer', onsubmit: respond }, answer, h('button', { class: 'btn small', type: 'submit' }, 'Enviar')),
    h('div', { class: 'bar' },
      h('button', { class: 'btn small line', type: 'button', onclick: silence }, 'Ela não respondeu'),
      h('button', { class: 'link', type: 'button', onclick: restart }, 'Começar de novo')));

  const pick = h('select', { 'aria-label': 'Modelo pronto' }, h('option', { value: '' }, 'Escolha um modelo pronto'), Object.keys(MODELS).map((name) => h('option', { value: name }, name)));
  const useModel = () => {
    const model = MODELS[pick.value];
    if (!model) return;
    board.load(model.board, model.first);
    saved.textContent = 'Modelo carregado. Teste no simulador, ajuste e salve.';
    restart();
  };

  const page = sheet(
    h('h1', {}, 'Roteiro'),
    h('p', { class: 'lead' }, 'Arraste os blocos pelo título e puxe uma linha da bolinha até o próximo. Se você escrever para a empresa, eu saio de cena.'),
    h('div', { class: 'tools' },
      h('button', { class: 'btn small line', type: 'button', onclick: () => board.add() }, 'Novo bloco'),
      pick, h('button', { class: 'btn small line', type: 'button', onclick: useModel }, 'Usar modelo'),
      switched(autoOn, 'Responder sozinho'), switched(followOn, 'Insistir'),
      save),
    error, saved,
    h('div', { class: 'script' }, board.el, simulator),
    h('p', { class: 'note' }, 'Soltar a linha no vazio cria um bloco. Clicar numa bolinha ligada apaga a linha. Quem diz que não quer não recebe mais nada. {empresa} vira o nome, e {problema} (só na primeira) o que notei nela.'));
  page.classList.add('wide', 'full');
  board.load(flow.board, templates.whatsapp);
  restart();
  show(page);
  board.draw();
  document.fonts.ready.then(board.draw);
}

async function hoursView(current) {
  const data = await api('/whatsapp');
  if (current !== view) return;
  const saved = h('p', { class: 'note', role: 'status' });
  const hours = (name, label, from, to, value) => h('label', {}, label, h('select', { name },
    Array.from({ length: to - from + 1 }, (_, i) => from + i).map((n) => h('option', { value: n, selected: n === value }, `${n}h`))));
  show(sheet(
    h('h1', {}, 'Horários'),
    h('p', { class: 'lead' }, 'Quando eu posso mandar, e quantas mensagens por dia.'),
    form([h('div', { class: 'trio' },
      hours('startHour', 'Começo às', 0, 23, data.startHour),
      hours('endHour', 'Paro às', 1, 24, data.endHour),
      field('Mensagens por dia', { name: 'dailyLimit', type: 'number', min: 1, max: 20, value: data.limit, required: true })),
    h('p', { class: 'note' }, 'Horário de Brasília. No máximo 20 por dia: mais que isso é pedir para o número ser banido.')],
    'Salvar horário', async (v) => {
      saved.textContent = '';
      await api('/whatsapp/settings', 'PUT', { startHour: Number(v.startHour), endHour: Number(v.endHour), dailyLimit: Number(v.dailyLimit) });
      saved.textContent = 'Horário salvo.';
    }),
    saved));
}

const chat = { show: 'all', label: '', search: '', scroll: 0 }; // kept while moving between conversations
const SHOW = [['all', 'Todas', () => true], ['answered', 'Responderam', (c) => c.answered], ['waiting', 'Sem resposta', (c) => !c.answered]];

const when = (ms) => {
  const zone = { timeZone: 'America/Sao_Paulo' };
  const date = new Date(ms);
  return date.toLocaleDateString('pt-BR', zone) === new Date().toLocaleDateString('pt-BR', zone)
    ? date.toLocaleTimeString('pt-BR', { ...zone, hour: '2-digit', minute: '2-digit' })
    : date.toLocaleDateString('pt-BR', { ...zone, day: '2-digit', month: '2-digit' });
};

async function chatView(current, number) {
  const error = alertBox();
  const filters = h('div', { class: 'bar' });
  const labelPick = h('select', { 'aria-label': 'Filtrar por etiqueta', onchange: (e) => { chat.label = e.target.value; paintList(); } });
  const search = h('input', { type: 'search', placeholder: 'Buscar empresa', 'aria-label': 'Buscar empresa', value: chat.search, oninput: (e) => { chat.search = e.target.value; paintList(); } });
  const items = h('ul', { class: 'chats', onscroll: (e) => { chat.scroll = e.target.scrollTop; } });
  const head = h('div', { class: 'thread-head' });
  const bubbles = h('div', { class: 'bubbles', 'aria-live': 'polite' });
  const input = h('textarea', { rows: 2, maxlength: 1000, placeholder: 'Escreva a resposta', 'aria-label': 'Escreva a resposta' });
  const send = h('button', { class: 'btn small', type: 'submit' }, 'Enviar');
  const composer = h('form', { class: 'composer', onsubmit: async (event) => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    send.disabled = true;
    say(error, '');
    try {
      await api(`/whatsapp/conversations/${number}/send`, 'POST', { text });
      input.value = '';
      await refresh();
    } catch (e) { say(error, e.message); }
    send.disabled = false;
  } }, input, send);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); composer.requestSubmit(); } });
  const info = h('div');
  const labelBox = h('fieldset', { class: 'label-box' });
  const note = h('textarea', { rows: 4, maxlength: 2000, 'aria-label': 'Anotação' });
  const noteSaved = h('p', { class: 'note', role: 'status' });
  note.addEventListener('change', async () => {
    try { await api(`/whatsapp/conversations/${number}`, 'PUT', { note: note.value }); noteSaved.textContent = 'Anotação salva.'; }
    catch (e) { say(error, e.message); }
  });
  const newLabel = h('input', { maxlength: 30, placeholder: 'Nova etiqueta', 'aria-label': 'Nova etiqueta' });
  const addForm = h('form', { class: 'add-label', onsubmit: async (event) => {
    event.preventDefault();
    if (!newLabel.value.trim()) return;
    await api('/whatsapp/labels', 'POST', { name: newLabel.value });
    newLabel.value = '';
    await refresh();
  } }, newLabel, h('button', { class: 'btn small line', type: 'submit' }, 'Criar'));

  const listPane = h('section', { class: 'list-pane', 'aria-label': 'Empresas' }, search, labelPick, items);
  const threadPane = h('section', { class: 'thread-pane', 'aria-label': 'Conversa' },
    number ? [head, bubbles, composer] : h('p', { class: 'note empty' }, 'Escolha uma empresa para ver a conversa.'));
  const sidePane = h('aside', { class: 'side-pane' }, number ? [info, h('h3', {}, 'Etiquetas'), labelBox, addForm, h('h3', {}, 'Anotação'), note, noteSaved] : null);
  const page = sheet(h('h1', {}, 'Conversas'), filters, error, h('div', { class: `inbox${number ? ' open' : ''}` }, listPane, threadPane, sidePane));
  page.classList.add('wide');
  show(page);

  let data = null;
  let thread = null;
  const last = {};
  const changed = (key, value) => { const json = JSON.stringify(value); if (last[key] === json) return false; last[key] = json; return true; };

  // By position, so each of the first eight labels has its own colour (classes: the security policy blocks inline styles).
  const colour = (name) => `tag c${data.labels.findIndex((l) => l.name === name) % 8}`;

  function paintList() {
    if (!data) return;
    const match = SHOW.find(([id]) => id === chat.show)[2];
    const found = data.conversations.filter((c) => match(c) && (!chat.label || c.labels.includes(chat.label)) && c.name.toLowerCase().includes(chat.search.trim().toLowerCase()));
    filters.replaceChildren(...SHOW.map(([id, label, test]) => h('button', {
      class: 'chip', type: 'button', 'aria-pressed': String(chat.show === id), onclick: () => { chat.show = id; paintList(); },
    }, `${label} (${data.conversations.filter(test).length})`)));
    items.replaceChildren(...found.map((c) => h('li', {}, h('a', { href: `#conversas/${c.number}`, 'aria-current': c.number === number ? 'true' : null, class: c.unread ? 'unread' : '' },
      h('span', { class: 'who' }, h('strong', {}, c.name), h('small', {}, when(c.lastAt))),
      h('span', { class: 'last' }, `${c.lastFromMe ? 'Você: ' : ''}${c.last}`),
      h('span', { class: 'tags' }, c.unread ? h('b', {}, `${c.unread} nova${c.unread > 1 ? 's' : ''}`) : null,
        c.optedOut ? h('i', {}, 'pediu para parar') : null, !c.answered ? h('i', {}, 'sem resposta') : null, c.labels.map((l) => h('em', { class: colour(l) }, l)))))));
    if (!found.length) items.append(h('li', { class: 'note' }, data.conversations.length ? 'Nada com esse filtro.' : 'Ninguém ainda. Quem receber mensagem da fila aparece aqui.'));
    items.scrollTop = chat.scroll;
  }

  function paintLabels() {
    labelPick.replaceChildren(h('option', { value: '' }, 'Todas as etiquetas'), ...data.labels.map((l) => h('option', { value: l.name, selected: l.name === chat.label }, l.name)));
    if (!thread) return;
    const mine = thread.contact.labels;
    labelBox.replaceChildren(h('legend', { class: 'note' }, 'Marque as desta empresa'), ...data.labels.map((l) => h('div', { class: 'label-row' },
      h('label', { class: 'pick' }, h('input', { type: 'checkbox', checked: mine.includes(l.name), onchange: async (e) => {
        const next = e.target.checked ? [...mine, l.name] : mine.filter((x) => x !== l.name);
        await api(`/whatsapp/conversations/${number}`, 'PUT', { labels: next });
        await refresh();
      } }), h('span', { class: colour(l.name) }, l.name)),
      l.own ? h('button', { class: 'link', type: 'button', 'aria-label': `Apagar a etiqueta ${l.name}`, onclick: async () => { await api('/whatsapp/labels', 'DELETE', { name: l.name }); await refresh(); } }, 'apagar') : null)));
  }

  function paintThread() {
    const c = thread.contact;
    if (changed('contact', [c.name, c.website, c.instagram, c.email, c.address])) {
      head.replaceChildren(h('a', { class: 'back', href: '#conversas' }, 'Voltar'), h('h2', {}, c.name));
      info.replaceChildren(...[
        h('p', {}, h('a', { href: `https://wa.me/${c.number}`, target: '_blank', rel: 'noopener' }, formatPhone('+' + c.number))),
        c.website && /^https?:\/\//.test(c.website) ? h('p', {}, h('a', { href: c.website, target: '_blank', rel: 'noopener' }, 'Abrir o site')) : null,
        c.instagram ? h('p', { class: 'note' }, c.instagram) : null,
        c.email ? h('p', { class: 'note' }, c.email) : null,
        c.address ? h('p', { class: 'note' }, c.address) : null,
      ].filter(Boolean));
      note.value = c.note;
    }
    if (changed('messages', thread.messages)) {
      bubbles.replaceChildren(...thread.messages.map((m) => h('div', { class: `bubble ${m.fromMe ? 'mine' : 'theirs'}` },
        h('p', {}, m.text), h('small', {}, `${when(m.at)}${m.origin === 'auto' ? ', automática' : ''}`))));
      bubbles.scrollTop = bubbles.scrollHeight;
    }
  }

  async function refresh() {
    const opened = number ? await api(`/whatsapp/conversations/${number}`) : null;
    const list = await api('/whatsapp/conversations');
    if (current !== view) return;
    data = list;
    thread = opened;
    if (changed('list', list.conversations)) paintList();
    if (thread) paintThread();
    if (changed('labels', [list.labels, thread?.contact.labels])) paintLabels();
  }

  while (current === view) {
    try { await refresh(); } catch (e) { say(error, e.message); }
    await new Promise((r) => setTimeout(r, 3000));
  }
}

const STATUS = { pending: 'na fila', sending: 'saindo…', sent: 'enviada', no_whatsapp: 'sem WhatsApp', failed: 'não saiu', cancelled: 'cancelada' };

async function whatsappView(current) {
  const box = h('div');
  const error = alertBox();
  show(sheet(h('h1', {}, 'WhatsApp'), box, error));
  const act = (path, done) => async () => {
    say(error, '');
    try {
      await api(`/whatsapp/${path}`, 'POST');
      if (done) say(error, done);
      await paint();
    } catch (e) { say(error, e.message); }
  };
  let last = '';
  async function paint() {
    const data = await api('/whatsapp');
    if (current !== view) return;
    // Rebuild only on change, so buttons and the QR code do not flicker.
    const now = JSON.stringify(data);
    if (now === last) return;
    last = now;
    const waiting = data.waiting;
    const parts = [];
    if (data.state === 'disconnected') {
      parts.push(
        h('p', { class: 'lead' }, 'Conecte o seu número e eu entrego as mensagens, uma de cada vez.'),
        h('p', { class: 'note' }, 'Esta conexão não é oficial do WhatsApp, e o número pode ser banido. Use com moderação, de preferência um chip separado.'),
        h('button', { class: 'btn', type: 'button', onclick: act('connect') }, 'Conectar meu WhatsApp'));
    } else if (data.state === 'connected') {
      parts.push(
        h('p', { class: 'lead' }, `Conectado no ${formatPhone('+' + data.number)}. Hoje: ${data.sentToday} de ${data.limit} mensagens.`),
        h('div', { class: 'bar' },
          h('button', { class: 'btn small line', type: 'button', onclick: act('test', 'Teste enviado para o seu próprio número.') }, 'Enviar teste para mim'),
          h('button', { class: 'link', type: 'button', onclick: act('disconnect') }, 'Desconectar')));
    } else {
      parts.push(
        data.qr ? [
          h('p', { class: 'lead' }, 'No celular: WhatsApp, Aparelhos conectados, Conectar aparelho. Aponte para o código.'),
          h('img', { class: 'qr', src: data.qr, alt: 'QR code para conectar o WhatsApp' }),
        ] : h('p', { class: 'lead' }, 'Preparando o código…'),
        h('p', {}, h('button', { class: 'link', type: 'button', onclick: act('disconnect') }, 'Cancelar')));
    }
    if (data.state === 'connected') {
      parts.push(h('p', {}, h('a', { href: '#fila' }, waiting ? `Ver a fila (${waiting} esperando)` : 'Ver a fila de envio')));
    }
    box.replaceChildren(...parts.flat());
  }
  while (current === view) {
    await paint();
    await new Promise((r) => setTimeout(r, 2000));
  }
}

const clockTime = (ms) => new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });

async function queueView(current) {
  const error = alertBox();
  const headline = h('h1', { role: 'status' });
  const big = h('p', { class: 'countdown', 'aria-hidden': 'true' });
  const under = h('p', { class: 'under' });
  const bar = h('progress', { max: 1, value: 0, 'aria-label': 'Quanto da fila de hoje já saiu' });
  const tally = h('p', { class: 'tally' });
  const controls = h('div', { class: 'bar' });
  const nextList = h('ol', { class: 'next' });
  const sentList = h('ul', { class: 'sent' });
  const nextTitle = h('h2', {}, 'Próximas');
  const columns = h('div', { class: 'columns' },
    h('section', {}, nextTitle, nextList), h('section', {}, h('h2', {}, 'Já saíram'), sentList));
  const settings = h('p', { class: 'block' }, h('a', { href: '#config/horarios' }, 'Mudar horário e quantidade por dia'));
  show(sheet(
    h('div', { class: 'board' }, headline, big, under, bar, tally, controls),
    error, columns, settings));

  let data = null;
  let skew = 0;
  let lastLists = '';
  let lastControls = '';
  let seen = null; // ids already delivered when the page opened get no stamp
  let confirming = false;

  const act = (path, body, method = 'POST') => async () => {
    say(error, '');
    try {
      await api(`/whatsapp/${path}`, method, body);
      confirming = false;
      await refresh();
    } catch (e) { say(error, e.message); }
  };

  function tick() {
    if (!data) return;
    const seconds = data.nextAt ? Math.max(0, Math.round((data.nextAt - (Date.now() + skew)) / 1000)) : null;
    big.hidden = seconds === null;
    if (seconds === null) return;
    big.textContent = seconds ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` : 'Saindo';
  }

  function paintControls() {
    const key = [data.mode, data.state, data.waiting > 0, confirming].join();
    if (key === lastControls) return;
    lastControls = key;
    const button = (label, onclick, line) => h('button', { class: `btn${line ? ' line' : ''}`, type: 'button', onclick }, label);
    if (confirming) {
      controls.replaceChildren(
        button('Sim, cancelar tudo', act('stop')),
        button('Voltar', () => { confirming = false; lastControls = ''; paintControls(); }, true));
      return;
    }
    controls.replaceChildren(...[
      data.state === 'disconnected' || data.state === 'qr' ? h('a', { class: 'btn', href: '#config/whatsapp' }, 'Conectar meu WhatsApp') : null,
      data.waiting && data.mode === 'paused' ? button('Continuar', act('continue')) : null,
      data.waiting && data.mode !== 'paused' ? button('Pausar', act('pause')) : null,
      data.waiting ? button('Cancelar tudo', () => { confirming = true; lastControls = ''; paintControls(); }, true) : null,
      !data.waiting && data.state === 'connected' ? h('a', { class: 'btn', href: '#buscar' }, 'Buscar empresas') : null,
    ].filter(Boolean));
  }

  function paintLists() {
    const key = JSON.stringify(data.queue);
    if (key === lastLists) return;
    lastLists = key;
    const next = data.queue.filter((q) => q.status === 'pending' || q.status === 'sending');
    const past = data.queue.filter((q) => ['sent', 'failed', 'no_whatsapp'].includes(q.status))
      .sort((a, b) => (b.sentAt ?? 0) - (a.sentAt ?? 0));
    nextTitle.textContent = next.length ? `Próximas ${data.waiting}` : 'Próximas';
    nextList.replaceChildren(...next.map((q, i) => h('li', {},
      h('div', {}, h('strong', {}, q.name), h('div', { class: 'note' }, `${formatPhone('+' + q.number)}${q.kind ? ', follow-up' : ''}`)),
      q.status === 'pending' ? h('div', { class: 'actions' },
        i ? h('button', { class: 'link', type: 'button', onclick: act('first', { id: q.id }), 'aria-label': `Passar ${q.name} na frente` }, 'passar na frente') : null,
        h('button', { class: 'link', type: 'button', onclick: act('remove', { id: q.id }), 'aria-label': `Tirar ${q.name} da fila` }, 'tirar')) : null)));
    if (!next.length) nextList.append(h('li', { class: 'note' }, 'Ninguém esperando.'));
    const delivered = new Set(past.filter((q) => q.status === 'sent').map((q) => q.id));
    sentList.replaceChildren(...past.map((q) => h('li', {},
      h('div', {}, h('strong', {}, q.name), h('div', { class: 'note' }, `${q.sentAt ? clockTime(q.sentAt) : ''}${q.kind ? ' follow-up' : ''}`)),
      h('span', { class: `stamp ${q.status}${seen && delivered.has(q.id) && !seen.has(q.id) ? ' fresh' : ''}` },
        q.status === 'sent' ? 'Entregue' : STATUS[q.status]))));
    if (!past.length) sentList.append(h('li', { class: 'note' }, 'Nada saiu ainda.'));
    seen = delivered;
  }

  function paint() {
    const sending = data.queue.find((q) => q.status === 'sending') ?? data.queue.find((q) => q.status === 'pending');
    const days = data.days > 1 ? `Termino em ${data.days} dias.` : 'Termino hoje.';
    const [title, detail] = {
      sending: ['Próxima mensagem em', `para ${sending?.name}`],
      paused: ['Fila pausada', 'Nada sai até você clicar em Continuar.'],
      night: ['Fora do horário', `Volto a mandar às ${data.startHour}h. Pode deixar comigo.`],
      limit: ['Por hoje chega', `Já foram ${data.sentToday} hoje. Amanhã eu continuo sozinho.`],
      offline: ['Sem WhatsApp', 'Conecte o seu número e a fila continua de onde parou.'],
      empty: data.done ? ['Missão cumprida', 'Tudo o que estava na fila já saiu.'] : ['Fila vazia', 'Faça uma busca e marque as empresas para a fila.'],
    }[data.mode];
    if (headline.textContent !== title) headline.textContent = title;
    under.textContent = detail;
    const total = data.done + data.waiting;
    bar.hidden = tally.hidden = !total;
    bar.max = total || 1;
    bar.value = data.done;
    tally.textContent = `${data.done} de ${total} saíram. ${data.waiting ? days : ''}`;
    columns.hidden = !data.queue.length;
    tick();
    paintControls();
    paintLists();
  }

  async function refresh() {
    const answer = await api('/whatsapp');
    if (current !== view) return;
    data = answer;
    skew = data.serverNow - Date.now();
    paint();
  }

  const timer = setInterval(() => (current === view ? tick() : clearInterval(timer)), 250);
  while (current === view) {
    try { await refresh(); say(error, ''); } catch (e) { say(error, e.message); }
    await new Promise((r) => setTimeout(r, 2000));
  }
}

/** Where the student puts their own Serper key, to go on after the free searches. */
async function keyView(current) {
  const [key, data] = await Promise.all([api('/search-key'), api('/searches')]);
  if (current !== view) return;
  show(sheet(
    h('h1', {}, 'Chave de busca'),
    h('p', { class: 'lead' }, data.source === 'none' ? 'Suas buscas grátis acabaram. Para continuar, coloque a sua chave do Serper.'
      : 'Com a sua chave do Serper você busca sem depender das buscas grátis.'),
    h('ol', {},
      h('li', {}, 'Abra ', h('a', { href: 'https://serper.dev/', target: '_blank', rel: 'noopener noreferrer' }, 'serper.dev'), ' e crie a sua conta.'),
      h('li', {}, 'No painel deles, entre em API Keys e copie a chave.'),
      h('li', {}, 'Cole aqui embaixo.')),
    h('p', { class: 'note' }, 'Cada busca no Saqueador gasta até 15 créditos da sua conta no Serper. A chave fica guardada cifrada.'),
    key.saved ? h('div', { class: 'bar' },
      h('p', {}, `Chave salva, terminada em ${key.hint}.`),
      h('button', { class: 'link', type: 'button', onclick: async () => { await api('/search-key', 'DELETE'); route(); } }, 'Apagar')) : null,
    form(field(key.saved ? 'Trocar a chave' : 'Sua chave do Serper', { name: 'key', type: 'password', autocomplete: 'off', required: true }), 'Salvar chave', async (values) => {
      await api('/search-key', 'PUT', values);
      route();
    }),
  ));
}

async function adminView(current) {
  const data = await api('/admin/summary');
  if (current !== view) return;
  const report = h('p', { class: 'note', role: 'status' });
  const money = (value) => `US$ ${value.toFixed(3).replace('.', ',')}`;
  const settings = form(h('div', { class: 'pair' },
    field('Buscas grátis, por aluno (no total)', { name: 'free_searches', type: 'number', min: 0, value: data.freeSearches, required: true }),
    field('Teto do mês (US$)', { name: 'monthly_cap_usd', type: 'number', min: 0, step: '0.5', value: data.monthlyCapUsd, required: true }),
    field('Buscas por dia, por aluno', { name: 'default_daily_limit', type: 'number', min: 0, value: data.defaultDailyLimit, required: true })),
  'Salvar limites', async (v) => {
    await api('/admin/settings', 'PUT', { free_searches: Number(v.free_searches), monthly_cap_usd: Number(v.monthly_cap_usd), default_daily_limit: Number(v.default_daily_limit) });
  });
  show(sheet(
    h('h1', {}, 'Capitão'),
    h('p', { class: 'lead' }, `Este mês: ${data.paidSearches} buscas pagas, ${money(data.spentUsd)} de ${money(data.monthlyCapUsd)}.`),
    h('h2', {}, 'Cadastrar alunos'),
    form(field('E-mails da compra, um por linha ou separados por vírgula', { name: 'emails', rows: 6, required: true }), 'Cadastrar', async ({ emails }) => {
      const result = await api('/admin/users', 'POST', { emails });
      report.textContent = `${result.added} novos, ${result.existing} já cadastrados.` + (result.invalid.length ? ` Não entendi: ${result.invalid.join(', ')}` : '');
    }),
    report,
    h('section', { class: 'block' }, h('h2', {}, 'Limites'), settings),
    h('section', { class: 'block' }, h('h2', {}, `Tripulação (${data.users.length})`),
      h('ul', { class: 'rows' }, data.users.map((u) => h('li', {},
        h('div', {}, h('strong', {}, u.email), h('div', { class: 'note' },
          `${u.searches} buscas${u.daily_limit !== null ? `, limite próprio de ${u.daily_limit}` : ''}${u.blocked ? ', bloqueado' : ''}${u.is_admin ? ', capitão' : ''}`)),
        u.is_admin ? null : h('button', {
          class: 'btn small line', type: 'button',
          onclick: async () => {
            await api(`/admin/users/${encodeURIComponent(u.email)}`, 'PATCH', { blocked: !u.blocked });
            route();
          },
        }, u.blocked ? 'Liberar' : 'Bloquear'))))),
  ));
}

async function route() {
  const current = ++view;
  header();
  if (!me) return loginView();
  checkLight();
  // Old addresses still lead to the right place.
  const old = { '#mensagens': '#config/mensagens', '#whatsapp': '#config/whatsapp', '#respostas': '#conversas' }[location.hash];
  if (old) return void location.replace(old);
  const [, name, id] = location.hash.match(/^#([a-z]+)(?:\/([a-z0-9]+))?/) ?? [];
  try {
    if (name === 'resultado' && id) await resultView(current, id);
    else if (name === 'config' && id === 'whatsapp' && me.whatsapp) await whatsappView(current);
    else if (name === 'config' && id === 'chave') await keyView(current);
    else if (name === 'config' && id === 'horarios' && me.whatsapp) await hoursView(current);
    else if (name === 'config' && id !== 'mensagens' && me.whatsapp) await scriptView(current);
    else if (name === 'config') await messagesView(current);
    else if (name === 'conversas' && me.whatsapp) await chatView(current, id);
    else if (name === 'fila' && me.whatsapp) await queueView(current);
    else if (name === 'capitao' && me.isAdmin) await adminView(current);
    else await searchView(current);
  } catch (e) {
    if (current === view) show(sheet(h('h1', {}, 'Deu ruim no mastro'), h('p', { class: 'lead' }, e.message), h('a', { class: 'btn', href: '#buscar' }, 'Voltar')));
  }
}

async function start() {
  me = await api('/me').catch(() => null);
  await route();
}

addEventListener('hashchange', route);
start();
