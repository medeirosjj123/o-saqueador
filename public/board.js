// The script as blocks on a board: drag a block by its title, pull a line from a dot to another block.
// Positions are set through element.style, which the content security policy allows.

const SVG = 'http://www.w3.org/2000/svg';
const WIDTH = 290;
const MAX_NODES = 12;

export function createBoard({ h, labels, onChange = () => {} }) {
  const lines = document.createElementNS(SVG, 'svg');
  lines.setAttribute('class', 'wires');
  const stage = h('div', { class: 'stage' });
  stage.append(lines);
  // A transform does not change what can be scrolled, so a box around the stage takes the zoomed size.
  const sizer = h('div', { class: 'sizer' }, stage);
  const view = h('div', { class: 'canvas', role: 'group', 'aria-label': 'Quadro do roteiro' }, sizer);
  let scale = 1;
  const level = h('button', { class: 'level', type: 'button', title: 'Voltar para 100%', onclick: () => zoom(1) }, '100%');
  const control = (label, text, onclick) => h('button', { type: 'button', 'aria-label': label, title: label, onclick }, text);
  const frame = h('div', { class: 'canvas-frame' }, view,
    h('div', { class: 'zoom' },
      control('Diminuir', '−', () => zoom(scale - 0.15)), level, control('Aumentar', '+', () => zoom(scale + 0.15)),
      control('Ver tudo', 'ver tudo', fit)));

  let nodes = [];
  /** The dot waiting for a block, after a click on it. */
  let picked = null;

  const byId = (id) => nodes.find((n) => n.id === id);

  function draw() {
    let right = 0;
    let bottom = 0;
    for (const n of nodes) {
      right = Math.max(right, n.x + WIDTH);
      bottom = Math.max(bottom, n.y + n.box.offsetHeight);
    }
    // Always at least as large as the window onto it, so there is room to drop blocks when zoomed out.
    const width = Math.max(right + 320, view.clientWidth / scale);
    const height = Math.max(bottom + 240, view.clientHeight / scale);
    stage.style.width = `${width}px`;
    stage.style.height = `${height}px`;
    sizer.style.width = `${width * scale}px`;
    sizer.style.height = `${height * scale}px`;
    lines.replaceChildren();
    for (const n of nodes) {
      for (const port of n.ports()) {
        const target = byId(port.get());
        port.dot.classList.toggle('on', !!target);
        if (target) wire(at(port.dot), { x: target.x, y: target.y + 22 });
      }
    }
  }

  /** Zooms keeping the point under `x, y` (or the middle) where it is. */
  function zoom(value, x = view.clientWidth / 2, y = view.clientHeight / 2) {
    const next = Math.min(1.5, Math.max(0.35, value));
    const held = { x: (view.scrollLeft + x) / scale, y: (view.scrollTop + y) / scale };
    scale = next;
    stage.style.transform = `scale(${scale})`;
    level.textContent = `${Math.round(scale * 100)}%`;
    draw();
    view.scrollLeft = held.x * scale - x;
    view.scrollTop = held.y * scale - y;
  }

  /** The whole script on screen. */
  function fit() {
    const right = Math.max(...nodes.map((n) => n.x + WIDTH)) + 30;
    const bottom = Math.max(...nodes.map((n) => n.y + n.box.offsetHeight)) + 30;
    zoom(Math.min(1, view.clientWidth / right, view.clientHeight / bottom));
    view.scrollTo(0, 0);
  }

  // Pinching a trackpad arrives as a wheel turn with Ctrl.
  view.addEventListener('wheel', (e) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const r = view.getBoundingClientRect();
    zoom(scale * Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top);
  }, { passive: false });

  /** Where a pointer is, in board coordinates. */
  function point(e) {
    const s = stage.getBoundingClientRect();
    return { x: (e.clientX - s.left) / scale, y: (e.clientY - s.top) / scale };
  }

  /** Centre of an element, in board coordinates. */
  function at(el) {
    const a = el.getBoundingClientRect();
    const s = stage.getBoundingClientRect();
    return { x: (a.left - s.left + a.width / 2) / scale, y: (a.top - s.top + a.height / 2) / scale };
  }

  function wire(from, to, loose = false) {
    const bend = Math.max(50, Math.abs(to.x - from.x) / 2);
    const path = document.createElementNS(SVG, 'path');
    path.setAttribute('d', `M ${from.x} ${from.y} C ${from.x + bend} ${from.y}, ${to.x - bend} ${to.y}, ${to.x} ${to.y}`);
    if (loose) path.setAttribute('class', 'loose');
    lines.append(path);
  }

  function connect(port, id) {
    // The first message is where everything starts, so no line goes back into it.
    port.set(id === 'start' || id === port.owner ? '' : id);
    picked?.dot.classList.remove('picked');
    picked = null;
    draw();
    onChange();
  }

  function dot(owner, get, set, label) {
    const port = { owner, get, set, dot: h('button', { class: 'port', type: 'button', 'aria-label': `Ligar: ${label}`, title: 'Arraste até um bloco' }) };
    port.dot.addEventListener('pointerdown', (start) => {
      start.preventDefault();
      let moved = false;
      const move = (e) => {
        moved ||= Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY) > 6;
        if (!moved) return;
        draw();
        wire(at(port.dot), point(e), true);
      };
      const up = (e) => {
        removeEventListener('pointermove', move);
        removeEventListener('pointerup', up);
        if (!moved) return click(port);
        const under = document.elementFromPoint(e.clientX, e.clientY);
        const box = under?.closest('.node');
        if (box) return connect(port, box.dataset.id);
        // Dropped on empty space: a new block is born there, already connected.
        if (view.contains(under)) {
          const p = point(e);
          const node = add({ x: p.x, y: p.y - 22 });
          return connect(port, node?.id ?? '');
        }
        draw();
      };
      addEventListener('pointermove', move);
      addEventListener('pointerup', up);
    });
    // Keyboard: Enter on a dot, then Enter on a block title.
    port.dot.addEventListener('click', (e) => e.detail === 0 && click(port));
    return port;
  }

  /** A click picks the dot; a click on a connected dot takes the line off. */
  function click(port) {
    if (port.get()) return connect(port, '');
    picked?.dot.classList.remove('picked');
    picked = picked === port ? null : port;
    picked?.dot.classList.add('picked');
  }

  function build(data) {
    const start = data.id === 'start';
    const node = { id: data.id, x: data.x, y: data.y, other: data.other ?? '', answers: [], silent: { days: data.silent?.days ?? 2, next: data.silent?.next ?? '' } };
    const message = h('textarea', { rows: 4, maxlength: 1000, 'aria-label': start ? 'Primeira mensagem' : 'Mensagem do bloco', placeholder: 'Escreva a mensagem', oninput: onChange });
    message.value = data.text ?? '';
    const label = h('select', { onchange: onChange }, h('option', { value: '' }, 'nenhuma'), labels.map((l) => h('option', { value: l, selected: l === data.label }, l)));

    const answers = h('div', { class: 'answers' });
    const addAnswer = h('button', { class: 'link', type: 'button', onclick: () => { answer({ words: '', next: '' }); draw(); onChange(); } }, '+ se disser…');
    function answer({ words, next }) {
      const input = h('input', { maxlength: 200, value: words, placeholder: 'sim, quero', 'aria-label': 'Se a resposta tiver estas palavras', oninput: onChange });
      const row = { input, next };
      row.port = dot(node.id, () => row.next, (id) => (row.next = id), 'quando disser essas palavras');
      row.box = h('div', { class: 'out' }, h('span', {}, 'se disser'), input,
        h('button', { class: 'drop', type: 'button', 'aria-label': 'Apagar esta resposta', onclick: () => {
          node.answers.splice(node.answers.indexOf(row), 1);
          row.box.remove();
          addAnswer.hidden = false;
          draw();
          onChange();
        } }, '×'), row.port.dot);
      node.answers.push(row);
      answers.append(row.box);
      addAnswer.hidden = node.answers.length >= 6;
    }

    const other = dot(node.id, () => node.other, (id) => (node.other = id), 'qualquer outra resposta');
    const days = h('input', { type: 'number', min: 1, max: 14, value: node.silent.days, class: 'short', 'aria-label': 'Dias sem resposta', oninput: onChange });
    const silent = dot(node.id, () => node.silent.next, (id) => (node.silent.next = id), 'sem resposta');

    const title = h('button', { class: 'title', type: 'button', onclick: (e) => e.detail === 0 && picked && connect(picked, node.id) }, start ? 'Primeira mensagem' : 'Mensagem');
    const head = h('header', {}, title, start ? null : h('button', { class: 'drop', type: 'button', 'aria-label': 'Apagar este bloco', onclick: () => remove(node) }, '×'));
    node.box = h('section', { class: start ? 'node first' : 'node', 'data-id': node.id },
      head,
      message,
      start ? null : h('label', { class: 'tag-pick' }, 'marca a etiqueta', label),
      answers, addAnswer,
      h('div', { class: 'out' }, h('span', {}, 'outra resposta'), other.dot),
      h('div', { class: 'out mute' }, h('span', {}, 'sem resposta em'), days, h('span', {}, 'dias'), silent.dot));
    node.ports = () => [...node.answers.map((a) => a.port), other, silent];
    node.read = () => ({
      id: node.id, x: Math.round(node.x), y: Math.round(node.y), text: message.value, label: start ? '' : label.value,
      answers: node.answers.map((a) => ({ words: a.input.value, next: a.next })),
      other: node.other,
      silent: node.silent.next ? { days: Number(days.value), next: node.silent.next } : null,
    });
    node.message = message;

    head.addEventListener('pointerdown', (down) => {
      if (down.target.closest('.drop')) return;
      if (picked) return connect(picked, node.id);
      down.preventDefault();
      const from = { x: node.x - down.clientX / scale, y: node.y - down.clientY / scale };
      const move = (e) => {
        node.x = Math.max(0, from.x + e.clientX / scale);
        node.y = Math.max(0, from.y + e.clientY / scale);
        place(node);
        draw();
      };
      const up = () => {
        removeEventListener('pointermove', move);
        removeEventListener('pointerup', up);
        onChange();
      };
      addEventListener('pointermove', move);
      addEventListener('pointerup', up);
    });

    nodes.push(node);
    stage.append(node.box);
    (data.answers ?? []).forEach(answer);
    place(node);
    return node;
  }

  function place(node) {
    node.box.style.left = `${node.x}px`;
    node.box.style.top = `${node.y}px`;
  }

  function add(where) {
    if (nodes.length >= MAX_NODES) return null;
    let n = 1;
    while (byId(`n${n}`)) n++;
    const node = build({ id: `n${n}`, text: '', x: Math.max(0, where?.x ?? view.scrollLeft / scale + 40), y: Math.max(0, where?.y ?? view.scrollTop / scale + 40) });
    draw();
    onChange();
    return node;
  }

  function remove(node) {
    nodes.splice(nodes.indexOf(node), 1);
    node.box.remove();
    for (const n of nodes) for (const port of n.ports()) if (port.get() === node.id) port.set('');
    draw();
    onChange();
  }

  return {
    el: frame,
    add,
    /** `firstMessage` comes from the student's WhatsApp template. */
    load(board, firstMessage) {
      for (const n of nodes) n.box.remove();
      nodes = [];
      picked = null;
      for (const data of board.nodes) build(data.id === 'start' ? { ...data, text: firstMessage } : data);
      draw();
    },
    read: () => ({ nodes: nodes.map((n) => n.read()) }),
    firstMessage: () => byId('start').message.value,
    /** Lights up the block the simulator is on. */
    highlight(id) {
      for (const n of nodes) n.box.classList.toggle('active', n.id === id);
    },
    /** To be called once the board is on screen, when blocks have a height. */
    draw,
  };
}
