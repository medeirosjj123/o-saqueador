import { fillMessage, MESSAGE } from './print.js';

/** Room for the search box and the first five results on a phone page. */
const DEFAULT_HEIGHT = 2240;
/** As far down as the cut can go; the page is kept up to here. */
const MAX_HEIGHT = 3600;
/** The strip above the search box, where the picture service draws Google's logo broken. */
const SKIP_TOP = 105;
const MAX_LENGTH = 380_000;

const load = (src) => new Promise((resolve, reject) => {
  const image = new Image();
  image.onload = () => resolve(image);
  image.onerror = () => reject(new Error('Não consegui abrir o print.'));
  image.src = src;
});

/** Keeps the top of the page as a JPEG small enough to store and send. `skip` is the strip left out above. */
export function crop(image, height, skip = SKIP_TOP, limit = MAX_LENGTH) {
  const width = Math.min(780, image.width);
  const scale = width / image.width;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = Math.min(height - (SKIP_TOP - skip), Math.round(image.height * scale)) - skip;
  canvas.getContext('2d').drawImage(image, 0, -skip, width, Math.round(image.height * scale));
  let quality = 0.82;
  let out = canvas.toDataURL('image/jpeg', quality);
  while (out.length > limit && quality > 0.3) out = canvas.toDataURL('image/jpeg', (quality -= 0.08));
  return out;
}

/**
 * The first contact on a whole search: the Google print of the main word and the message that goes with it.
 * `ready` hands the list who is already at the top and each company's place on Google.
 */
export function printCard({ h, api, search, list, whatsapp, ready }) {
  const field = (label, control) => h('label', {}, label, control);
  const box = h('section', { class: 'print-card' });
  const status = h('p', { class: 'note', role: 'status' });
  let state;
  let full = null;

  const say = (text) => { status.textContent = text; };
  const run = async (button, working, action) => {
    button.disabled = true;
    say(working);
    try { await action(); } catch (e) { say(e.message); } finally { button.disabled = false; }
  };

  const written = () => localStorage.getItem('printMessage') || MESSAGE;
  const announce = () => ready({ top: state.onTop, google: state.google });

  function paint() {
    const keyword = h('input', { type: 'text', maxlength: 120 });
    keyword.value = state.keyword;
    const message = h('textarea', { rows: 7, maxlength: 900 });
    message.value = written();
    message.addEventListener('input', () => localStorage.setItem('printMessage', message.value));
    const picture = h('img', { class: 'print-shot', alt: 'Print do resultado no Google' });
    if (state.print) picture.src = state.print.image;

    const take = h('button', { class: 'btn small', type: 'button', onclick: () => run(take, 'Pesquisando no Google e tirando o print…', async () => {
      const taken = await api(`/searches/${search.id}/print`, 'POST', { keyword: keyword.value });
      const page = await load(taken.png);
      const tall = crop(page, MAX_HEIGHT, SKIP_TOP, 650_000);
      // The tall copy already has the top strip out, so later cuts do not skip it again.
      full = await load(tall);
      const image = crop(page, DEFAULT_HEIGHT);
      await api(`/searches/${search.id}/print`, 'PUT', { image, full: tall });
      state = { ...state, keyword: keyword.value.trim(), print: { image }, onTop: taken.onTop, google: taken.google };
      announce();
      paint();
      say('Print pronto. Confira se dá pra ler e se a empresa que você vai chamar não está nele.');
    }) }, state.print ? 'Tirar outro print' : 'Tirar o print');

    // The cut can be adjusted while the whole page is still in memory.
    const height = h('input', { type: 'range', min: 900, max: MAX_HEIGHT, step: 20 });
    // Opens where the saved picture was cut.
    height.value = DEFAULT_HEIGHT;
    picture.addEventListener('load', () => { height.value = picture.naturalHeight + SKIP_TOP; }, { once: true });
    height.addEventListener('input', () => { picture.src = crop(full, Number(height.value), 0); });
    height.addEventListener('change', async () => {
      try {
        await api(`/searches/${search.id}/print`, 'PUT', { image: picture.src });
        state.print = { image: picture.src };
      } catch (e) { say(e.message); }
    });

    const top = new Set(state.onTop);
    const callable = () => list.filter((b) => b.whatsapp && !b.contacted && !top.has(b.id) && (!onlyNoSite.checked || !b.website)).slice(0, 200);
    const onlyNoSite = h('input', { type: 'checkbox' });
    const queue = h('button', { class: 'btn small', type: 'button', onclick: () => {
      const chosen = callable();
      const count = chosen.length;
      if (!confirm(`Colocar ${count} empresas na fila? Cada uma recebe o print com a mensagem, aos poucos.`)) return;
      run(queue, 'Colocando na fila…', async () => {
        const done = await api(`/searches/${search.id}/print/queue`, 'POST', { ids: chosen.map((b) => b.id), message: message.value });
        say(`${done.queued} na fila.${done.repeated ? ` ${done.repeated} já tinham sido chamadas.` : ''}${done.over ? ` ${done.over} não couberam.` : ''}`);
      });
    } });
    const recount = () => {
      const count = callable().length;
      queue.textContent = `Pôr ${count} na fila com o print`;
      queue.disabled = !count;
    };
    onlyNoSite.addEventListener('change', recount);
    recount();

    const test = h('button', { class: 'btn small line', type: 'button', onclick: () => run(test, 'Mandando pro seu número…', async () => {
      await api(`/searches/${search.id}/print/test`, 'POST', { message: message.value });
      say('Mandei pro seu próprio WhatsApp. Abra a conversa com você mesmo.');
    }) }, 'Mandar teste pra mim');

    const copy = h('button', { class: 'btn small line', type: 'button', onclick: async () => {
      await navigator.clipboard.writeText(fillMessage(message.value, '{empresa}', state.keyword));
      say('Mensagem copiada. Troque {empresa} pelo nome.');
    } }, 'Copiar mensagem');

    box.replaceChildren(...[
      h('h2', {}, 'Chamar com o print do Google'),
      field('O que o cliente digita no Google', keyword),
      h('div', { class: 'bar' }, take),
      state.print ? h('div', { class: 'print-columns' },
        h('div', {}, h('div', { class: 'print-frame' }, picture), full ? field('Mais ou menos resultados (arraste)', height)
          : h('p', { class: 'note' }, 'Pra mostrar mais ou menos resultados, clique em "Tirar outro print".')),
        h('div', {},
          field('Mensagem', message),
          h('p', { class: 'note' }, `{empresa} e {busca} são preenchidos sozinhos. ${top.size ? `${top.size} empresas desta busca já estão no topo e ficam de fora.` : 'Nenhuma empresa desta busca está no topo.'}`),
          whatsapp ? h('label', { class: 'check' }, onlyNoSite, ' Só quem não tem site') : null,
          h('div', { class: 'bar' }, whatsapp ? [test, queue] : null, copy,
            h('a', { class: 'btn small line', href: state.print.image, download: 'print-google.jpg' }, 'Baixar o print')))) : null,
      status,
    ].filter(Boolean));
  }

  api(`/searches/${search.id}/print`).then(async (saved) => {
    state = saved;
    if (saved.print?.full) full = await load(saved.print.full).catch(() => null);
    announce();
    paint();
  }, () => box.remove());
  return box;
}
