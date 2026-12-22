import type { Db } from '../db.ts';
import { addContactLabel } from './inbox.ts';

/** One block of the script: a message, and where each kind of answer (or silence) leads. */
export interface Node {
  id: string; x: number; y: number; text: string; label: string;
  answers: { words: string; next: string }[];
  other: string;
  silent: { days: number; next: string } | null;
}
/** The block `start` is the first message; its text lives in the student's WhatsApp template. */
export interface Board { nodes: Node[] }
export interface Flow { autoOn: boolean; followOn: boolean; board: Board }

export const MAX_FOLLOW_DAYS = 14;
const MAX_NODES = 12;
const MAX_ANSWERS = 6;
/** A company never gets more than this many automatic answers, so two robots cannot go on forever. */
const MAX_STEPS = 6;
const DAY = 24 * 3600_000;

const words = (value: string) => ` ${value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;
const mentions = (list: string, text: string) => {
  const said = words(text);
  return list.split(',').some((word) => words(word).trim() && said.includes(words(word)));
};

/** Someone asking not to be written to again. */
export function saysNo(message: string) {
  const plain = message.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();
  return /^(pare|parar|sair|remover|stop)\W*$/.test(plain)
    || /\b(nao quero|nao tenho interesse|sem interesse|nao me (mande|envie|chame)|pare de (me )?(mandar|enviar)|me (tira|remove) da)\b/.test(plain);
}

const text = (value: unknown, max = 1000) => (typeof value === 'string' ? value.trim().slice(0, max + 1) : '');
const number = (value: unknown) => (Number.isFinite(value) ? Math.max(0, Math.min(6000, Math.round(value as number))) : 0);
const block = (id: string, x: number, y: number, over: Partial<Node> = {}): Node => ({ id, x, y, text: '', label: '', answers: [], other: '', silent: null, ...over });

/** The list of paths and follow-ups used before the board, drawn as blocks. */
export function fromLists(body: Record<string, any>): Board {
  const root = block('start', 20, 20);
  const nodes = [root];
  const rules = Array.isArray(body.rules) ? body.rules.slice(0, MAX_ANSWERS + 1) : [];
  rules.forEach((rule: any, i: number) => {
    nodes.push(block(`r${i}`, 390, 20 + i * 440, { text: text(rule?.reply), label: text(rule?.label, 30) }));
    root.answers.push({ words: text(rule?.words, 200), next: `r${i}` });
  });
  if (text(body.autoReply)) {
    nodes.push(block('other', 390, 20 + rules.length * 440, { text: text(body.autoReply) }));
    root.other = 'other';
  }
  const days1 = Number(body.days1);
  const days2 = Number(body.days2);
  if (text(body.follow1) || body.followOn === true) {
    const below = nodes.length - 1;
    const second = block('f2', 760, 30 + below * 440, { text: text(body.follow2) });
    const first = block('f1', 390, 30 + below * 440, { text: text(body.follow1), silent: { days: days2 > MAX_FOLLOW_DAYS ? 99 : days2 - days1, next: 'f2' } });
    root.silent = { days: days1, next: 'f1' };
    nodes.push(first, second);
  }
  return { nodes };
}

export function parseFlow(body: Record<string, any>): Flow {
  const raw = body.board?.nodes;
  const board = Array.isArray(raw)
    ? {
        nodes: raw.slice(0, MAX_NODES + 1).map((n: any) => block(text(n?.id, 12), number(n?.x), number(n?.y), {
          text: n?.id === 'start' ? '' : text(n?.text),
          label: text(n?.label, 30),
          answers: (Array.isArray(n?.answers) ? n.answers.slice(0, MAX_ANSWERS + 1) : []).map((a: any) => ({ words: text(a?.words, 200), next: text(a?.next, 12) })),
          other: text(n?.other, 12),
          silent: n?.silent ? { days: Number(n.silent.days), next: text(n.silent.next, 12) } : null,
        })),
      }
    : fromLists(body);
  return { autoOn: body.autoOn === true, followOn: body.followOn === true, board };
}

/** The problem in words the student understands, if there is one. */
export function boardProblem({ nodes }: Board): string | undefined {
  if (nodes.length > MAX_NODES) return `No máximo ${MAX_NODES} blocos.`;
  const ids = new Set(nodes.map((n) => n.id));
  if (!ids.has('start') || ids.size !== nodes.length || nodes.some((n) => !/^[a-z0-9]{1,12}$/.test(n.id))) return 'O quadro está incompleto. Recarregue a página.';
  const leads = (next: string) => next === '' || (next !== 'start' && ids.has(next));
  for (const node of nodes) {
    if (node.id !== 'start' && !node.text && !node.label) return 'Há um bloco sem mensagem. Escreva nele ou apague.';
    if (node.text.length > 1000) return 'As mensagens podem ter até 1000 letras.';
    if (node.answers.length > MAX_ANSWERS) return `No máximo ${MAX_ANSWERS} respostas por bloco.`;
    if (node.answers.some((a) => !a.words || a.words.length > 200)) return 'Escreva as palavras de cada resposta, ou apague a linha.';
    if (![...node.answers.map((a) => a.next), node.other, node.silent?.next ?? ''].every(leads)) return 'Há uma linha que não chega a nenhum bloco.';
    const days = node.silent?.days;
    if (node.silent && (!Number.isInteger(days) || days! < 1 || days! > MAX_FOLLOW_DAYS)) return `Os dias sem resposta vão de 1 a ${MAX_FOLLOW_DAYS}.`;
  }
}

const DEFAULT: Flow = parseFlow({
  rules: [{ words: 'sim, quero, quanto, preço, valor', reply: 'Que bom! Posso te explicar numa ligação de 10 minutos. Qual o melhor horário para você?', label: 'Interessado' }],
  follow1: 'Oi! Passando para saber se você viu a minha mensagem sobre a {empresa}.',
  days1: 2,
  follow2: 'Prometo que é a última: se quiser conversar sobre a {empresa}, é só me responder.',
  days2: 5,
});

export async function readFlow(db: Db, email: string): Promise<Flow> {
  const row = await db.get<Record<string, any>>('SELECT * FROM wa_flow WHERE email = ?', email);
  if (!row) return DEFAULT;
  const board = row.board ? JSON.parse(row.board) : fromLists({
    rules: JSON.parse(row.rules ?? '[]'), autoReply: row.auto_reply, followOn: !!row.follow_on,
    follow1: row.follow1, days1: row.days1, follow2: row.follow2, days2: row.days2,
  });
  return { autoOn: !!row.auto_on, followOn: !!row.follow_on, board };
}

/** Returns the problem, or saves. */
export async function saveFlow(db: Db, email: string, body: Record<string, unknown>, now: number): Promise<string | undefined> {
  const flow = parseFlow(body);
  const problem = boardProblem(flow.board);
  if (problem) return problem;
  if (flow.autoOn && !flow.board.nodes.some((n) => n.other || n.answers.length)) return 'Ligue uma resposta a um bloco ou desligue "Responder sozinho".';
  const before = await db.get<{ follow_on: number; follow_since: number }>('SELECT follow_on, follow_since FROM wa_flow WHERE email = ?', email);
  // Only people contacted from now on: turning it on must not write to the whole past.
  const since = before?.follow_on ? before.follow_since : now;
  await db.run(`INSERT OR REPLACE INTO wa_flow(email, follow_on, follow_since, follow1, days1, follow2, days2, auto_on, auto_reply, board)
    VALUES (?, ?, ?, '', 0, '', 0, ?, '', ?)`, email, flow.followOn ? 1 : 0, since, flow.autoOn ? 1 : 0, JSON.stringify(flow.board));
}

/** Where a company is in the script. */
export interface Place { at: string; seen: string[] }
export interface Decision extends Place { kind: 'no' | 'move' | 'silent'; node?: Node }

/** What an answer does. The real conversation and the simulator both ask here. */
export function decide({ autoOn, board }: Flow, message: string, { at, seen }: Place): Decision {
  const stay: Decision = { kind: 'silent', at, seen };
  if (saysNo(message)) return { kind: 'no', at, seen };
  const here = board.nodes.find((n) => n.id === at);
  if (!autoOn || !here || seen.length > MAX_STEPS) return stay;
  const next = here.answers.find((a) => a.next && mentions(a.words, message))?.next || here.other;
  // Each block is sent once to each company, so a loop on the board cannot repeat messages.
  const node = board.nodes.find((n) => n.id === next);
  return node && !seen.includes(node.id) ? { kind: 'move', node, at: node.id, seen: [...seen, node.id] } : stay;
}

export interface Script extends Place { closed: number; waiting: number; since: number }
export interface Company { email: string; number: string; business_id: number; name: string; sender: string }

export async function scriptOf(db: Db, email: string, number: string): Promise<Script | undefined> {
  const row = await db.get<{ at: string; seen: string; closed: number; waiting: number; since: number }>(
    'SELECT at, seen, closed, waiting, since FROM wa_script WHERE email = ? AND number = ?', email, number);
  return row && { ...row, seen: JSON.parse(row.seen) };
}

/** A message of the block `node` just left: from here on, its answers and its silence count. */
export async function arrive(db: Db, company: Company, node: string, now: number) {
  const { email, number } = company;
  const before = await scriptOf(db, email, number);
  const seen = [...new Set([...(before?.seen ?? ['start']), node])];
  await db.run(`INSERT OR REPLACE INTO wa_script(email, number, business_id, name, sender, at, seen, closed, waiting, since) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
    email, number, company.business_id, company.name, company.sender, node, JSON.stringify(seen), before?.closed ?? 0, now);
}

/** Puts in the queue the silence messages whose day has come, ahead of the first messages. */
export async function queueFollowUps(db: Db, now: number) {
  const rows = await db.all<Company & { at: string; seen: string; since: number }>(
    `SELECT s.email, s.number, s.business_id, s.name, s.sender, s.at, s.seen, s.since
     FROM wa_script s JOIN wa_flow f ON f.email = s.email
     WHERE f.follow_on = 1 AND s.waiting = 1 AND s.closed = 0 AND s.since >= f.follow_since
       -- Once the student writes by hand, the conversation is theirs.
       AND NOT EXISTS (SELECT 1 FROM wa_messages m WHERE m.email = s.email AND m.number = s.number AND m.origin = 'manual')
     ORDER BY s.since DESC`);
  const flows = new Map<string, Flow>();
  for (const row of rows) {
    if (!flows.has(row.email)) flows.set(row.email, await readFlow(db, row.email));
    const { nodes } = flows.get(row.email)!.board;
    const silent = nodes.find((n) => n.id === row.at)?.silent;
    const node = nodes.find((n) => n.id === silent?.next);
    if (!silent || !node || (JSON.parse(row.seen) as string[]).includes(node.id) || row.since > now - silent.days * DAY) continue;
    if (node.label) await addContactLabel(db, row.email, row.number, node.label);
    if (!node.text) {
      await arrive(db, row, node.id, now);
      continue;
    }
    await db.run('UPDATE wa_script SET waiting = 0 WHERE email = ? AND number = ?', row.email, row.number);
    await db.run(`INSERT INTO wa_queue(id, email, business_id, name, number, text, status, sender, kind, node)
      VALUES ((SELECT MIN(MIN(id), 1) - 1 FROM wa_queue), ?, ?, ?, ?, ?, 'pending', ?, 1, ?)`,
      row.email, row.business_id, row.name, row.number, node.text.replaceAll('{empresa}', () => row.name), row.sender, node.id);
  }
}
