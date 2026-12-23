import { SERVICES as SELLS } from './offer.js';
import { compare } from './compare.js';
import { reportTab } from './report.js';
import { openXray } from './xray.js';
import { printCard } from './printcard.js';
import { fill, formatPhone, mailLink, matches, pageOf, toCsv, waLink } from './format.js';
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

/** Grey shapes of what is coming: cards, rows with a picture, or plain lines. */
function skeleton(kind, count = kind === 'cards' ? 8 : 4) {
  const bone = (cls) => h('span', { class: `bone ${cls}` });
  const one = () => (kind === 'cards' ? h('li', { class: 'ghost card-ghost' }, bone('picture'), bone('title'), bone('line'))
    : kind === 'rows' ? h('li', { class: 'ghost row-ghost' }, bone('thumb-ghost'), h('div', {}, bone('title'), bone('line'), bone('line short')))
    : h('li', { class: 'ghost' }, bone('title'), bone('field-ghost')));
  return h('ul', { class: `skeleton ${kind === 'cards' ? 'grid' : ''}`, role: 'status', 'aria-label': 'Carregando' }, Array.from({ length: count }, one));
}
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

const TABS = [['roteiro', 'Roteiro'], ['mensagens', 'Mensagens'], ['whatsapp', 'WhatsApp'], ['horarios', 'Horários'], ['agente', 'Agente'], ['chave', 'Chave de busca']];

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
  return h('nav', { class: 'tabs', 'aria-label': 'Configurações' }, TABS.filter(([id]) => me.whatsapp || ['mensagens', 'agente', 'chave'].includes(id))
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

const initial = (name) => h('span', { class: 'initial', 'aria-hidden': 'true' }, (name.trim()[0] ?? '?').toUpperCase());
const picture = (url, name) => (url ? h('img', { src: url, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', onerror: (e) => e.target.replaceWith(initial(name)) }) : initial(name));
const mosaic = (photos, name) => h('div', { class: `mosaic of-${photos.length || 1}` }, photos.length ? photos.map((url) => picture(url, name)) : initial(name));
const companies = (count) => `${count} ${count === 1 ? 'empresa' : 'empresas'}`;

// Cards or a plain list, remembered on this computer and shared by the pages that offer it.
const layoutNow = () => (localStorage.getItem('layout') === 'list' ? 'list' : 'cards');
function layoutSwitch(target) {
  const choose = (value, label) => h('button', { class: 'chip', type: 'button', 'aria-pressed': String(layoutNow() === value), onclick: (event) => {
    localStorage.setItem('layout', value);
    target().classList.toggle('as-list', value === 'list');
    for (const chip of event.target.parentElement.children) chip.setAttribute('aria-pressed', String(chip === event.target));
  } }, label);
  return h('div', { class: 'bar', role: 'group', 'aria-label': 'Como mostrar' }, choose('cards', 'Cards'), choose('list', 'Lista'));
}

async function searchView(current) {
  const data = await api('/searches');
  if (current !== view) return;
  const hunting = h('div', { 'aria-live': 'polite' });
  show(sheet(
    h('div', { class: 'hero' },
      h('div', {},
        h('h1', {}, 'O que eu procuro, e onde?'),
        h('p', { class: 'lead' }, 'Um ramo e um lugar. Quanto mais certeiro o bairro, melhor a mira.'),
        form(h('div', { class: 'pair' },
          field('Ramo', { name: 'segment', placeholder: 'dedetização', minlength: 2, maxlength: 80, required: true }),
          field('Bairro e cidade', { name: 'region', placeholder: 'Santana, São Paulo', minlength: 2, maxlength: 120, required: true })),
        'Mandar o Saqueador', async (values) => {
          hunting.replaceChildren(h('p', { class: 'note' }, 'O Saqueador está vasculhando o mapa…'), skeleton('rows', 3));
          try {
            const { searchId } = await api('/search', 'POST', values);
            location.hash = `#resultado/${searchId}`;
          } catch (e) {
            if (!e.needsKey) throw e;
            location.hash = '#config/chave';
          } finally {
            hunting.replaceChildren();
          }
        }),
        hunting,
        h('p', { class: 'note' }, data.source === 'serper' ? 'Buscando com a sua chave do Serper.'
          : data.source === 'none' ? ['Suas buscas grátis acabaram. ', h('a', { href: '#config/chave' }, 'Cadastre a sua chave do Serper'), ' para continuar.']
          : `${data.captain ? 'Buscas de hoje' : 'Buscas grátis'}: restam ${data.remaining} de ${data.limit}. Repetir uma busca recente não gasta.`)),
      portrait()),
    data.searches.length ? brought(data.searches) : null,
  ));
}

function brought(searches) {
  const section = h('section', { class: `block${layoutNow() === 'list' ? ' as-list' : ''}` });
  section.append(h('h2', {}, 'O que eu já trouxe'), layoutSwitch(() => section),
    h('ul', { class: 'grid' }, searches.map((s) => h('li', {}, h('a', { class: 'tile', href: `#resultado/${s.id}` },
      mosaic(s.photos, s.segment),
      h('h3', {}, s.segment),
      h('span', {}, s.region),
      h('span', { class: 'note' }, companies(s.total)))))));
  return section;
}

const FILTERS = { todas: () => true, 'com WhatsApp': (b) => b.whatsapp, 'com e-mail': (b) => b.email, 'sem site': (b) => !b.website, quentes: (b) => b.heat === 'quente',
};

/** Title, description, headings and Google's PageSpeed, each with a plain verdict. */
function seoReport(report, { scores = true } = {}) {
  const line = (label, value, ok, advice) => h('li', { class: ok ? 'ok' : 'bad' },
    h('strong', {}, `${ok ? '✔' : '✖'} ${label}`), h('span', {}, value), ok ? null : h('small', {}, advice));
  const score = (label, value) => h('div', { class: `score ${value >= 90 ? 'good' : value >= 50 ? 'mid' : 'low'}` }, h('b', {}, value), label);
  const { page, speed } = report;
  return [
    !scores ? null : speed ? h('div', { class: 'scores' }, score('Velocidade no celular', speed.performance), score('SEO, segundo o Google', speed.seo),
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

/** The message to approve, with the ways of sending it. */
function proposalEditor(business, templates, sent, answer, rewrite) {
  const outside = { target: '_blank', rel: 'noopener noreferrer' };
  business.proposal = answer.message;
  const status = h('p', { class: 'note', role: 'status' });
  const text = h('textarea', { rows: 7, maxlength: 1000, 'aria-label': `Mensagem para ${business.name}` });
  text.value = answer.message;
  const ownLink = business.whatsapp && !me.whatsapp ? h('a', { class: 'btn small', ...outside }, 'Abrir no WhatsApp') : null;
  const mail = business.email ? h('a', { class: 'btn small line' }, 'Abrir no e-mail') : null;
  const links = () => {
    if (ownLink) ownLink.href = waLink(business.whatsapp, text.value, business.name, business.pitch);
    if (mail) mail.href = mailLink(business.email, templates.subject, text.value, business.name, business.pitch);
  };
  links();
  text.addEventListener('input', () => { business.proposal = text.value.trim() || undefined; links(); });
  const send = business.whatsapp && me.whatsapp ? h('button', { class: 'btn small', type: 'button', onclick: async () => {
    if (!business.proposal || !confirm(`Mandar agora para ${business.name}?`)) return;
    send.disabled = true;
    try {
      await api('/whatsapp/now', 'POST', { businessId: business.id, message: business.proposal });
      status.textContent = 'Mensagem enviada.';
      sent();
    } catch (e) {
      status.textContent = e.message;
      send.disabled = false;
    }
  } }, 'Aprovar e enviar') : null;
  return [
    h('p', { class: 'note' }, `Ponto escolhido: ${answer.weakness.replace(/\.+$/, '')}. Confira antes de mandar. Restam ${answer.left} propostas neste mês.`),
    text,
    h('div', { class: 'bar' }, send, ownLink, mail,
      h('button', { class: 'btn small line', type: 'button', onclick: async () => {
        try { await navigator.clipboard.writeText(text.value); status.textContent = 'Copiado.'; } catch { text.select(); status.textContent = 'Selecionei o texto para você copiar.'; }
      } }, 'Copiar'),
      h('button', { class: 'btn small line', type: 'button', onclick: rewrite }, 'Reescrever')),
    status,
  ].filter(Boolean);
}

function proposalPanel(business, templates, sent) {
  const box = h('div', { class: 'proposal', hidden: true, 'aria-live': 'polite' });
  const write = async () => {
    box.hidden = false;
    business.proposal = undefined;
    box.replaceChildren(h('p', { class: 'note' }, 'Lendo o site e escrevendo…'), skeleton('lines', 1));
    let answer;
    try {
      answer = await api(`/businesses/${business.id}/proposal`, 'POST');
    } catch (e) {
      box.replaceChildren(h('p', { class: 'alert' }, e.message), /o que você vende/.test(e.message) ? h('a', { href: '#config/agente' }, 'Dizer o que eu vendo') : '');
      return false;
    }
    fill(answer);
    return true;
  };
  const fill = (answer) => {
    box.hidden = false;
    box.replaceChildren(...proposalEditor(business, templates, sent, answer, write));
  };
  return { box, write, fill };
}

function businessRow(business, templates, changed, selected, search) {
  const li = h('li');
  const external = { target: '_blank', rel: 'noopener noreferrer' };
  const agent = proposalPanel(business, templates, () => { business.contacted = 1; paint(); });
  const sent = () => { business.contacted = 1; paint(); };

  /** How to reach them and whether it was done, at the top of the window. */
  const contacts = () => {
    const b = business;
    return [
      h('div', { class: 'facts' },
        b.phone ? h('a', { href: `tel:${b.phone.replace(/[^+\d]/g, '')}` }, formatPhone(b.phone)) : null,
        b.website && /^https?:\/\//i.test(b.website) ? h('a', { href: b.website, ...external }, 'Site') : null,
        b.instagram ? h('a', { href: `https://instagram.com/${encodeURIComponent(b.instagram)}`, ...external }, `@${b.instagram}`) : null,
        b.email ? h('span', {}, b.email) : null),
      b.address ? h('div', { class: 'note' }, b.address) : null,
      h('label', { class: 'check' }, h('input', {
        type: 'checkbox', checked: !!b.contacted,
        onchange: async (event) => {
          const contacted = event.target.checked;
          try {
            await api(`/businesses/${b.id}/contacted`, 'POST', { contacted });
            b.contacted = contacted ? 1 : 0;
          } catch (e) { alert(e.message); }
          paint();
        },
      }), h('span', {}, 'já chamei')),
    ];
  };

  /** The student's own message, for who does not want the written one. */
  const standard = () => {
    const b = business;
    // With the connection feature off, the button keeps opening WhatsApp itself.
    const whatsapp = !b.whatsapp ? null : me.whatsapp
      ? h('button', { class: 'btn small line', type: 'button', onclick: () => confirmAndSend(b, templates, sent) }, 'WhatsApp')
      : h('a', { class: 'btn small line', href: waLink(b.whatsapp, templates.whatsapp, b.name, b.pitch), ...external }, 'WhatsApp');
    const mail = b.email ? h('a', { class: 'btn small line', href: mailLink(b.email, templates.subject, templates.body, b.name, b.pitch) }, 'E-mail') : null;
    return whatsapp || mail ? [h('h3', {}, 'Ou mande a sua mensagem padrão'), h('div', { class: 'bar' }, whatsapp, mail)]
      : [h('p', { class: 'note' }, 'Não achei WhatsApp nem e-mail dessa empresa. Dá para copiar o texto e usar em outro canal.')];
  };

  const analyse = () => openXray({
    h, api, skeleton, business, search, contacts, standard, seoReport,
    editor: (answer, rewrite) => proposalEditor(business, templates, sent, answer, rewrite),
    report: (measured) => reportTab({ h, business, search, ...measured }),
    done: (answer) => { if (answer && !agent.box.hidden) agent.fill({ ...answer, message: business.proposal ?? answer.message }); paint(); },
  });

  const paint = () => {
    const b = business;
    li.className = `${b.contacted ? 'done ' : ''}${b.heat ?? ''}`;
    const found = compare(b, search.businesses);
    // One line in the list; the rest is inside.
    // Having no site comes first; then where they are behind the neighbours, which says more than a missing tag.
    const main = !b.website ? b.problems[0] : found?.gaps.find((gap) => !gap.startsWith('Aparece')) ?? b.problems[0];
    li.replaceChildren(...[
      b.extra?.photo ? h('img', { class: 'thumb', src: b.extra.photo, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', onerror: (e) => e.target.remove() }) : null,
      h('div', { class: 'body' },
        selected && b.whatsapp ? h('label', { class: 'pick' }, h('input', {
          type: 'checkbox', checked: selected.has(b.id), 'aria-label': `Marcar ${b.name} para a fila`,
          onchange: (event) => { if (event.target.checked) selected.add(b.id); else selected.delete(b.id); changed(); },
        }), 'pôr na fila') : null,
        h('h3', {}, b.name),
        h('div', { class: 'facts versus' },
          // After a print the place that counts is Google's; before it, only the order on Maps is known.
          b.google ? h('strong', {}, b.google.rank ? `${b.google.rank}º no Google` : b.website ? `fora dos ${b.google.depth} primeiros` : 'sem site')
            : found ? h('strong', {}, `${found.position}º no Maps`) : null,
          b.rating ? h('span', { class: 'rating' }, `★ ${String(b.rating).replace('.', ',')} (${b.votes ?? 0})`) : h('span', {}, 'sem avaliações')),
        b.atTop ? h('p', { class: 'note' }, 'Já está no topo: fica de fora da fila do print.') : null,
        main ? h('ul', { class: 'problems', 'aria-label': 'Principal problema' }, h('li', {}, main)) : null,
        b.enrich_status === 'pending' ? h('div', { class: 'note reading' }, 'Espiando o site…', h('span', { class: 'bone line short' })) : null),
      h('div', { class: 'actions' },
        h('button', { class: 'btn small', type: 'button', onclick: analyse }, 'Analisar'),
        b.contacted ? h('span', { class: 'note' }, '✔ já chamei') : null,
        b.heat ? h('span', { class: `heat ${b.heat}` }, b.heat === 'quente' ? 'Quente' : 'Morno') : null),
      agent.box,
    ].filter(Boolean));
    changed();
  };
  return { li, paint, propose: agent.write };
}

async function resultView(current, id) {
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
  // One page at a time: only the companies in sight have their sites read.
  const SIZES = [10, 20, 50];
  let perPage = SIZES.includes(Number(localStorage.getItem('perPage'))) ? Number(localStorage.getItem('perPage')) : 10;
  let page = 0;
  let order = list.map((_, i) => i);
  const pager = h('nav', { class: 'pager', 'aria-label': 'Páginas' });
  const turn = (to) => {
    page = to;
    refresh();
    chips.scrollIntoView({ behavior: 'smooth' });
  };
  const paintQueueBar = () => {
    if (!selected) return;
    const count = selected.size;
    const callable = list.filter((b) => b.whatsapp && !b.contacted);
    queueBar.replaceChildren(
      h('button', { class: 'btn small', type: 'button', disabled: !count, onclick: confirmSend }, `Adicionar à fila (${count})`),
      h('button', { class: 'btn small line', type: 'button', disabled: !count, onclick: proposeAll }, `Criar propostas (${count})`),
      h('button', { class: 'btn small line', type: 'button', disabled: !callable.length, onclick: () => {
        for (const b of callable.filter(FILTERS[filter])) selected.add(b.id);
        rows.forEach((row) => row.paint());
      } }, 'Marcar todas'),
      count ? h('button', { class: 'link', type: 'button', onclick: () => { selected.clear(); rows.forEach((row) => row.paint()); } }, 'Limpar') : '');
  };
  // One at a time, and stops at the first refusal (limit reached, or nothing said about what they sell).
  const proposeAll = async (event) => {
    event.target.disabled = true;
    const chosen = list.flatMap((b, i) => (selected.has(b.id) && !b.proposal ? [i] : []));
    for (const [n, i] of chosen.entries()) {
      if (current !== view) return;
      event.target.textContent = `Escrevendo ${n + 1} de ${chosen.length}…`;
      if (!(await rows[i].propose())) break;
    }
    if (current === view) paintQueueBar();
  };
  // Nothing goes out before the student has read the message and the number of companies.
  const confirmSend = () => {
    const first = list.find((b) => selected.has(b.id));
    const error = alertBox();
    queueBar.replaceChildren(h('div', { class: 'confirm' },
      h('h2', {}, `Adicionar ${selected.size} à fila?`),
      h('p', { class: 'preview' }, first.proposal ?? fill(templates.whatsapp, first.name, first.pitch)),
      h('p', { class: 'note' }, `${list.filter((b) => selected.has(b.id) && b.proposal).length} com a proposta do agente; as outras com a sua mensagem padrão.`),
      h('p', { class: 'note' }, `Eu mando sozinho, uma por vez, a cada 10 a 12 minutos, das 8h às 21h, 20 por dia${selected.size > 20 ? `: leva uns ${Math.ceil(selected.size / 20)} dias` : ''}. Pode fechar a página. Mensagem demais ou para quem não quer pode banir o seu número.`),
      h('div', { class: 'bar' },
        h('button', { class: 'btn small', type: 'button', onclick: async (event) => {
          event.target.disabled = true;
          try {
            const messages = Object.fromEntries(list.filter((b) => selected.has(b.id) && b.proposal).map((b) => [b.id, b.proposal]));
            await api('/whatsapp/send', 'POST', { businessIds: [...selected], messages });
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
        class: 'chip', type: 'button', 'aria-pressed': String(filter === name), onclick: () => { filter = name; page = 0; refresh(); },
      }, `${name} (${list.filter(test).length})`)),
      h('button', { class: 'btn small', type: 'button', onclick: hottestFirst }, 'Mais quentes primeiro'),
      h('button', { class: 'btn small line', type: 'button', onclick: download }, 'Baixar planilha'));
    const have = (problem) => list.filter((b) => b.problems.includes(problem)).length;
    score.replaceChildren(...[['sem site', 'sem site'], ['poucas avaliações', 'com poucas avaliações'], ['ruim no celular', 'com site ruim no celular'], ['sem Pixel do Meta', 'sem Pixel do Meta']]
      .filter(([p]) => have(p)).map(([p, label]) => h('span', {}, h('b', {}, have(p)), label)));
    paintPage();
    // Do not replace the confirmation while it is open.
    if (!queueBar.querySelector('.confirm')) paintQueueBar();
  };
  // On request, not by itself: rows moving while the sites are still being read would be confusing.
  const WEIGHT = { quente: 2, morno: 1 };
  const hottestFirst = () => {
    order = list.map((b, i) => i).sort((a, b) => (WEIGHT[list[b].heat] ?? 0) - (WEIGHT[list[a].heat] ?? 0) || list[b].problems.length - list[a].problems.length);
    page = 0;
    refresh();
  };
  function paintPage() {
    const shown = pageOf(order.filter((i) => FILTERS[filter](list[i])), page, perPage);
    page = shown.page;
    // Only touched when the companies change, so typing in a proposal is not interrupted.
    const wanted = shown.items.map((i) => rows[i].li);
    if (wanted.length !== rowList.children.length || wanted.some((li, n) => rowList.children[n] !== li)) rowList.replaceChildren(...wanted);
    const size = h('select', { 'aria-label': 'Empresas por página', onchange: () => { perPage = Number(size.value); localStorage.setItem('perPage', size.value); turn(0); } },
      SIZES.map((n) => h('option', { value: n }, `${n} por página`)));
    size.value = String(perPage);
    const button = (label, to, off) => h('button', { class: 'btn small line', type: 'button', disabled: off, onclick: () => turn(to) }, label);
    pager.replaceChildren(
      button('Anterior', page - 1, page === 0),
      h('span', { class: 'note', role: 'status' }, `${shown.from} a ${shown.to}, página ${page + 1} de ${shown.pages}`),
      button('Próxima', page + 1, page >= shown.pages - 1),
      size);
    readSites(shown.items);
  }
  const download = () => {
    const url = URL.createObjectURL(new Blob([toCsv(list.filter(FILTERS[filter]))], { type: 'text/csv;charset=utf-8' }));
    h('a', { href: url, download: `saqueador-${search.segment}-${search.region}.csv`.replace(/[^\p{L}\p{N}.-]+/gu, '-') }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const waiting = [];
  let reading = 0;
  let asked = 0;
  let done = 0;
  const report = () => {
    const unread = list.filter((b) => b.enrich_status === 'pending').length;
    progress.replaceChildren(...[
      done < asked ? `Espiando os sites: ${done} de ${asked}.` : null,
      done >= asked && unread ? `Faltam ${unread} sites, lidos conforme você passa as páginas. ` : null,
      done >= asked && unread ? h('button', { class: 'link', type: 'button', onclick: () => readSites(order) }, 'Espiar todos agora') : null,
    ].filter(Boolean));
  };
  const queued = new Set();
  function readSites(indexes) {
    for (const i of indexes) {
      if (list[i].enrich_status !== 'pending' || queued.has(i)) continue;
      queued.add(i);
      waiting.push(i);
      asked++;
    }
    report();
    while (reading < 4 && waiting.length) worker();
  }
  async function worker() {
    reading++;
    while (waiting.length && current === view) {
      const i = waiting.shift();
      try {
        Object.assign(list[i], await api(`/businesses/${list[i].id}/enrich`, 'POST'));
      } catch {
        list[i].enrich_status = 'failed';
      }
      done++;
      if (current !== view) break;
      // Repaint only this row, so the page does not jump.
      rows[i].paint();
      report();
    }
    reading--;
  }
  rows.push(...list.map((b) => businessRow(b, templates, () => queueMicrotask(refresh), selected, search)));
  rows.forEach((row) => row.paint());
  show(sheet(
    h('h1', {}, list.length ? `Achei ${list.length} por aqui` : 'Não vi nada daqui'),
    h('p', { class: 'lead' }, list.length ? `${search.segment}, perto de ${search.place}.` : 'Tente outro nome para o ramo ou um lugar maior. Essa busca não foi descontada.'),
    list.length ? [printCard({ h, api, search, list, whatsapp: !!me.whatsapp, ready: ({ top, google }) => {
      const above = new Set(top);
      for (const b of list) Object.assign(b, { atTop: above.has(b.id), google: google && { rank: google.ranks[b.id], depth: google.depth } });
      rows.forEach((row) => row.paint());
    } }), score, progress, chips, rowList, pager, selected ? queueBar : null] : h('a', { class: 'btn', href: '#buscar' }, 'Nova busca'),
  ));

  refresh();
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
async function agentView(current) {
  const { offer } = await api('/offer');
  if (current !== view) return;
  const saved = h('p', { class: 'note', role: 'status' });
  const questions = h('div');
  // What was typed for each service is kept while the student looks at the others.
  const answers = offer ? { [offer.service]: offer } : {};

  const choose = (service) => {
    const mine = (answers[service.id] ??= { service: service.id, points: [] });
    const text = (name, label, props) => {
      const input = h(props.rows ? 'textarea' : 'input', { name, ...props });
      input.value = mine[name] ?? '';
      input.addEventListener('input', () => { mine[name] = input.value; });
      return h('label', {}, label, input);
    };
    const point = (value) => h('label', { class: 'check' }, h('input', {
      type: 'checkbox', checked: mine.points.includes(value),
      onchange: (event) => { mine.points = event.target.checked ? [...mine.points, value] : mine.points.filter((p) => p !== value); },
    }), h('span', {}, value));
    const block = form([
      service.id === 'outro' ? text('other', 'O que você vende?', { maxlength: 80, required: true, placeholder: 'Ex.: fotografia para restaurantes' }) : null,
      service.points.length ? h('fieldset', {}, h('legend', {}, 'O que você entrega? Marque o que for verdade'), service.points.map(point)) : null,
      text('difference', 'Qual é o seu diferencial?', { rows: 3, maxlength: 500, placeholder: service.example }),
      text('proof', 'Um resultado que você pode citar (opcional, só o que for verdade)', { maxlength: 300, placeholder: 'Ex.: já fiz o site de 3 dedetizadoras' }),
      text('next', 'O que você oferece para começar a conversa? (opcional)', { maxlength: 200, placeholder: 'Ex.: um diagnóstico grátis de 15 minutos' }),
    ].filter(Boolean), 'Salvar', async () => {
      await api('/offer', 'PUT', mine);
      saved.textContent = 'Salvo. Agora use "Criar proposta" numa empresa da busca.';
    });
    saved.textContent = '';
    questions.replaceChildren(h('section', { class: 'card' }, block, saved));
  };

  const options = h('div', { class: 'choices', role: 'radiogroup', 'aria-label': 'O que você vende' }, SELLS.map((service) => h('label', { class: 'choice' },
    h('input', { type: 'radio', name: 'service', value: service.id, checked: offer?.service === service.id, onchange: () => choose(service) }),
    h('span', {}, service.name))));
  if (offer) choose(SELLS.find((s) => s.id === offer.service));
  show(sheet(
    h('h1', {}, 'Agente'),
    h('p', { class: 'lead' }, 'Ele lê o site de cada empresa, escolhe um ponto fraco que você resolve e escreve a mensagem. Nada sai sem você aprovar.'),
    h('h2', {}, 'O que você vende?'),
    options,
    questions));
}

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

const ADMIN_TABS = [['buscas', 'Buscas'], ['tripulacao', 'Tripulação'], ['limites', 'Limites'], ['chaves', 'Chaves']];

async function adminView(current, id) {
  const tab = ADMIN_TABS.some(([name]) => name === id) ? id : 'buscas';
  const data = await api('/admin/summary');
  if (current !== view) return;
  const report = h('p', { class: 'note', role: 'status' });
  const money = (value) => `US$ ${value.toFixed(3).replace('.', ',')}`;
  const settings = form(h('div', { class: 'pair' },
    field('Buscas grátis, por aluno (no total)', { name: 'free_searches', type: 'number', min: 0, value: data.freeSearches, required: true }),
    field('Teto do mês (US$)', { name: 'monthly_cap_usd', type: 'number', min: 0, step: '0.5', value: data.monthlyCapUsd, required: true }),
    field('Buscas por dia, por aluno', { name: 'default_daily_limit', type: 'number', min: 0, value: data.defaultDailyLimit, required: true }),
    field('Propostas do agente por mês, por aluno', { name: 'monthly_proposals', type: 'number', min: 0, value: data.monthlyProposals, required: true })),
  'Salvar limites', async (v) => {
    await api('/admin/settings', 'PUT', { free_searches: Number(v.free_searches), monthly_cap_usd: Number(v.monthly_cap_usd), default_daily_limit: Number(v.default_daily_limit), monthly_proposals: Number(v.monthly_proposals) });
  });
  const SERVICES = [
    { id: 'ia', logo: 'anthropic.png', title: 'Anthropic', does: 'A IA que escreve as propostas, com o Claude.', get: 'https://console.anthropic.com/settings/keys', names: [['ANTHROPIC_API_KEY', 'Chave']] },
    { id: 'openai', logo: 'openai.png', title: 'OpenAI', does: 'A outra opção de IA para as propostas.', get: 'https://platform.openai.com/api-keys', names: [['OPENAI_API_KEY', 'Chave']] },
    { id: 'dataforseo', logo: 'dataforseo.png', title: 'DataForSEO', does: 'Encontra as empresas no Google Maps.', get: 'https://app.dataforseo.com/api-access', names: [['DATAFORSEO_LOGIN', 'Login'], ['DATAFORSEO_PASSWORD', 'Senha']] },
    { id: 'google', logo: 'google.png', title: 'Google Maps', does: 'Acha o bairro ou a cidade que foi digitada.', get: 'https://console.cloud.google.com/apis/credentials', names: [['GOOGLE_API_KEY', 'Chave']] },
    { id: null, logo: 'pagespeed.png', title: 'PageSpeed', does: 'Mede a velocidade do site na análise de SEO.', get: 'https://developers.google.com/speed/docs/insights/v5/get-started', names: [['PSI_API_KEY', 'Chave']] },
    { id: 'brevo', logo: 'brevo.png', title: 'Brevo', does: 'Manda o código para a tripulação entrar.', get: 'https://app.brevo.com/settings/keys/api', names: [['BREVO_API_KEY', 'Chave de API']] },
    { id: 'sendgrid', logo: 'sendgrid.png', title: 'SendGrid', does: 'Outra opção de envio; assume se o Brevo falhar.', get: 'https://app.sendgrid.com/settings/api_keys', names: [['SENDGRID_API_KEY', 'Chave de API']] },
    { id: null, logo: 'email.svg', title: 'Remetente', does: 'O e-mail que aparece como quem enviou. Precisa estar verificado no Brevo ou no SendGrid.', get: null, names: [['MAIL_FROM', 'E-mail do remetente']] },
  ];
  const keysBox = h('div', { class: 'grid keys' });
  async function paintKeys() {
    const { keys } = await api('/admin/keys');
    const state = Object.fromEntries(keys.map((k) => [k.name, k]));
    keysBox.replaceChildren(...SERVICES.map(({ id: service, logo, title, does, get, names }) => {
      const status = h('p', { class: 'note', role: 'status' });
      const fields = names.map(([name, label]) => field(label, {
        name, type: /KEY|PASSWORD/.test(name) ? 'password' : 'text', autocomplete: 'off', maxlength: 500,
        placeholder: state[name].saved ? `salvo no painel${state[name].hint ? `, termina em ${state[name].hint}` : ''}` : 'usando o da instalação, se houver',
      }));
      const block = form(fields, 'Salvar', async (values) => {
        const filled = Object.entries(values).filter(([, value]) => value.trim());
        for (const [name, value] of filled) await api('/admin/keys', 'PUT', { name, value });
        if (filled.length) await paintKeys();
      });
      // Empty fields are left as they are, so none of them is required.
      const inPanel = names.every(([name]) => state[name].saved);
      return h('details', { class: 'key' },
        h('summary', {},
          h('img', { src: `/img/logos/${logo}`, alt: '', width: 48, height: 48 }),
          h('strong', {}, title),
          h('span', { class: 'note' }, does),
          h('span', { class: `badge${inPanel ? ' on' : ''}` }, inPanel ? 'salvo no painel' : 'da instalação')),
        get ? h('p', {}, h('a', { href: get, target: '_blank', rel: 'noopener noreferrer' }, 'Onde pegar a chave')) : null,
        block,
        h('div', { class: 'bar' },
          service ? h('button', { class: 'btn small line', type: 'button', onclick: async () => {
            status.textContent = 'Testando…';
            try {
              await api('/admin/keys/test', 'POST', { service });
              status.textContent = ['brevo', 'sendgrid'].includes(service) ? 'Enviei um e-mail de teste para você, com o código 000000.' : 'Funcionando.';
            } catch (e) { status.textContent = e.message; }
          } }, 'Testar') : null,
          names.some(([name]) => state[name].saved) ? h('button', { class: 'link', type: 'button', onclick: async () => {
            for (const [name] of names) await api('/admin/keys', 'PUT', { name, value: '' });
            await paintKeys();
          } }, 'Voltar para o da instalação') : null),
        status);
    }));
  }
  if (tab === 'chaves') await paintKeys();
  const ai = h('select', { onchange: async () => { await api('/admin/settings', 'PUT', { ai_openai: Number(ai.value) }); } },
    h('option', { value: '0' }, 'Anthropic (Claude Haiku 5.5)'),
    h('option', { value: '1' }, 'OpenAI (GPT-6 Luna)'));
  ai.value = String(data.aiOpenai);

  // What the crew is looking for, all of them or one at a time.
  const stat = (value, label) => h('div', { class: 'stat' }, h('b', {}, value), h('span', {}, label));

  async function openSearch(search) {
    const box = h('div');
    const dialog = h('dialog', { class: 'popup gallery', 'aria-label': `${search.segment} em ${search.region}`, onclose: () => dialog.remove() }, box);
    document.body.append(dialog);
    const close = h('button', { class: 'btn small line', type: 'button', onclick: () => dialog.close() }, 'Fechar');
    if (layoutNow() === 'list') dialog.classList.add('as-list');
    box.replaceChildren(skeleton('cards', 8));
    dialog.showModal();
    try {
      const data = await api(`/admin/searches/${search.id}`);
      box.replaceChildren(
        h('h2', {}, `${search.segment} em ${search.region}`),
        h('p', { class: 'note' }, `${search.email}, ${companies(data.companies.length)}`),
        h('ul', { class: 'grid minis' }, data.companies.map((c) => h('li', { class: 'mini' },
          h('div', { class: 'shot' }, picture(c.photo, c.name)),
          h('strong', {}, c.name),
          h('span', { class: 'note' }, c.rating ? `★ ${String(c.rating).replace('.', ',')} (${c.votes ?? 0})` : 'sem avaliações'),
          c.website && /^https?:\/\//i.test(c.website) ? h('a', { href: c.website, target: '_blank', rel: 'noopener noreferrer' }, 'Site') : h('span', { class: 'note' }, 'sem site')))),
        close);
    } catch (e) {
      box.replaceChildren(h('p', { class: 'alert' }, e.message), close);
    }
  }

  const found = h('div');
  const who = h('select', { onchange: () => listSearches() },
    h('option', { value: '' }, 'Todos os alunos'),
    data.users.filter((u) => u.searches).map((u) => h('option', { value: u.email }, `${u.email} (${u.searches})`)));
  let shown = 24;
  let loaded = { searches: [], segments: [] };
  const query = h('input', { type: 'search', placeholder: 'Ramo, lugar ou e-mail', oninput: () => { shown = 24; paintSearches(); } });
  async function listSearches() {
    const answer = await api(`/admin/searches?email=${encodeURIComponent(who.value)}`);
    if (current !== view) return;
    loaded = answer;
    paintSearches();
  }
  function paintSearches() {
    const { segments } = loaded;
    const searches = loaded.searches.filter((s) => matches([s.segment, s.region, s.email], query.value));
    const card = (s) => h('li', {}, h('button', { class: 'tile', type: 'button', onclick: () => openSearch(s) },
      mosaic(s.photos, s.segment),
      h('h3', {}, s.segment),
      h('span', {}, s.region),
      h('span', { class: 'note' }, `${companies(s.results)}, ${new Date(s.at).toLocaleDateString('pt-BR')}`),
      who.value ? null : h('span', { class: 'note' }, s.email)));
    const grid = h('ul', { class: 'grid' }, searches.slice(0, shown).map(card));
    found.replaceChildren(...(loaded.searches.length ? [
      h('h3', {}, 'Ramos mais procurados'),
      h('div', { class: 'stats' }, segments.slice(0, 8).map((s) => stat(s.total, who.value ? s.segment : `${s.segment}, ${s.students} ${s.students === 1 ? 'aluno' : 'alunos'}`))),
      h('h3', {}, 'Buscas'),
      h('p', { class: 'note', role: 'status' }, query.value.trim() ? `${searches.length} de ${loaded.searches.length}` : ''),
      searches.length ? grid : h('p', { class: 'note' }, 'Nenhuma busca com isso.'),
      searches.length > shown ? h('button', { class: 'btn small line', type: 'button', onclick: () => { shown += 24; paintSearches(); } }, 'Ver mais') : null,
    ].filter(Boolean) : [h('p', { class: 'note' }, 'Ninguém buscou nada ainda.')]));
  }
  if (tab === 'buscas') await listSearches();
  if (current !== view) return;

  const crew = h('ul', { class: 'grid crew' }, data.users.map((u) => h('li', { class: `member${u.blocked ? ' blocked' : ''}` },
    initial(u.email),
    h('div', {}, h('strong', {}, u.email), h('div', { class: 'note' },
      `${u.searches} ${u.searches === 1 ? 'busca' : 'buscas'}${u.daily_limit !== null ? `, limite próprio de ${u.daily_limit}` : ''}${u.blocked ? ', bloqueado' : ''}${u.is_admin ? ', capitão' : ''}`)),
    u.is_admin ? null : h('button', {
      class: 'btn small line', type: 'button',
      onclick: async () => {
        await api(`/admin/users/${encodeURIComponent(u.email)}`, 'PATCH', { blocked: !u.blocked });
        route();
      },
    }, u.blocked ? 'Liberar' : 'Bloquear'))));

  const layoutChoice = () => layoutSwitch(() => page);
  const PANELS = {
    buscas: () => [
      h('div', { class: 'stats' },
        stat(data.users.length, 'na tripulação'),
        stat(data.users.filter((u) => u.searches).length, 'já buscaram'),
        stat(data.paidSearches, 'buscas pagas no mês'),
        stat(money(data.spentUsd), `gastos de ${money(data.monthlyCapUsd)}`)),
      layoutChoice(),
      h('div', { class: 'pair' }, h('label', {}, 'Pesquisar nas buscas', query), h('label', {}, 'Aluno', who)),
      found],
    tripulacao: () => [
      h('section', { class: 'card' }, h('h2', {}, 'Cadastrar tripulantes'),
        form(field('E-mails da compra, um por linha ou separados por vírgula', { name: 'emails', rows: 4, required: true }), 'Cadastrar', async ({ emails }) => {
          const result = await api('/admin/users', 'POST', { emails });
          report.textContent = `${result.added} novos, ${result.existing} já cadastrados.` + (result.invalid.length ? ` Não entendi: ${result.invalid.join(', ')}` : '');
        }),
        report),
      h('h2', {}, `Tripulação (${data.users.length})`),
      layoutChoice(),
      crew],
    limites: () => [h('section', { class: 'card' }, h('h2', {}, 'Limites'), settings)],
    chaves: () => [h('section', { class: 'card' }, h('h2', {}, 'Chaves'), h('label', {}, 'Qual IA escreve as propostas (se só uma tiver chave, é ela)', ai), keysBox)],
  };
  const page = sheet(
    h('h1', {}, 'Capitão'),
    h('nav', { class: 'tabs', 'aria-label': 'Capitão' }, ADMIN_TABS.map(([name, label]) =>
      h('a', { href: `#capitao/${name}`, 'aria-current': name === tab ? 'page' : null }, label))),
    ...PANELS[tab]().filter(Boolean));
  page.classList.add('wide');
  page.classList.toggle('as-list', layoutNow() === 'list');
  show(page);
}

let painted;
async function route() {
  const current = ++view;
  header();
  if (!me) return loginView();
  checkLight();
  // Old addresses still lead to the right place.
  const old = { '#mensagens': '#config/mensagens', '#whatsapp': '#config/whatsapp', '#respostas': '#conversas' }[location.hash];
  if (old) return void location.replace(old);
  const [, name, id] = location.hash.match(/^#([a-z]+)(?:\/([a-z0-9]+))?/) ?? [];
  // Only when changing page: repainting the same one after an action must not blink.
  if (location.hash !== painted) {
    painted = location.hash;
    const kind = ['resultado', 'fila', 'conversas'].includes(name) ? 'rows' : name === 'config' ? 'lines' : 'cards';
    show(sheet(h('span', { class: 'bone heading' }), skeleton(kind)));
  }
  try {
    if (name === 'resultado' && id) await resultView(current, id);
    else if (name === 'config' && id === 'whatsapp' && me.whatsapp) await whatsappView(current);
    else if (name === 'config' && id === 'chave') await keyView(current);
    else if (name === 'config' && id === 'agente') await agentView(current);
    else if (name === 'config' && id === 'horarios' && me.whatsapp) await hoursView(current);
    else if (name === 'config' && id !== 'mensagens' && me.whatsapp) await scriptView(current);
    else if (name === 'config') await messagesView(current);
    else if (name === 'conversas' && me.whatsapp) await chatView(current, id);
    else if (name === 'fila' && me.whatsapp) await queueView(current);
    else if (name === 'capitao' && me.isAdmin) await adminView(current, id);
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
