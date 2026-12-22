import type { Db } from '../db.ts';

export const DEFAULT_LABELS = ['Interessado', 'Negociando', 'Fechou', 'Sem interesse'];

/** 'queue' and 'auto' are the robot, 'manual' is the student, 'them' is the company. */
export type Origin = 'queue' | 'auto' | 'manual' | 'them';

export async function saveMessage(db: Db, email: string, number: string, id: string, origin: Origin, body: string, at: number) {
  // The echo of a message can arrive before the send returns, so the robot's own record replaces it.
  const conflict = origin === 'queue' || origin === 'auto' ? 'REPLACE' : 'IGNORE';
  return db.run(`INSERT OR ${conflict} INTO wa_messages(email, number, msg_id, from_me, origin, text, at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    email, number, id, origin === 'them' ? 0 : 1, origin, body.slice(0, 4000), at);
}

/** The company behind a number, only if this account wrote to it. */
export function contacted(db: Db, email: string, number: string) {
  return db.get<{ business_id: number; name: string; number: string; jid: string | null }>(
    "SELECT business_id, name, number, jid FROM wa_queue WHERE email = ? AND number = ? AND status IN ('sending', 'sent') ORDER BY sent_at DESC LIMIT 1", email, number);
}

/** Fills the conversations with what was sent and received before they were recorded. */
export async function backfill(db: Db) {
  await db.run(`WITH old (email, number, msg_id, from_me, origin, text, at) AS (
      SELECT email, number, 'q' || id, 1, 'queue', text, sent_at FROM wa_queue WHERE status = 'sent'
      UNION ALL SELECT email, number, msg_id, 0, 'them', text, at FROM wa_replies
    )
    INSERT OR IGNORE INTO wa_messages(email, number, msg_id, from_me, origin, text, at)
    SELECT * FROM old WHERE NOT EXISTS (SELECT 1 FROM wa_messages m WHERE m.email = old.email AND m.number = old.number)`);
}

export async function labelsOf(db: Db, email: string) {
  const own = await db.all<{ name: string }>('SELECT name FROM wa_labels WHERE email = ? ORDER BY rowid', email);
  return [...DEFAULT_LABELS.map((name) => ({ name, own: false })), ...own.map(({ name }) => ({ name, own: true }))];
}

export async function addLabel(db: Db, email: string, name: string) {
  if (!name || DEFAULT_LABELS.includes(name) || (await labelsOf(db, email)).length >= 30) return;
  await db.run('INSERT OR IGNORE INTO wa_labels(email, name) VALUES (?, ?)', email, name);
}

export async function removeLabel(db: Db, email: string, name: string) {
  await db.run('DELETE FROM wa_labels WHERE email = ? AND name = ?', email, name);
}

export async function conversations(db: Db, email: string) {
  const rows = await db.all<any>(
    `SELECT q.number, q.name, m.text AS last, m.at AS lastAt, m.from_me AS lastFromMe, c.labels,
       (SELECT COUNT(*) FROM wa_messages u WHERE u.email = q.email AND u.number = q.number AND u.from_me = 0 AND u.at > COALESCE(c.seen_at, 0)) AS unread,
       EXISTS (SELECT 1 FROM wa_messages u WHERE u.email = q.email AND u.number = q.number AND u.from_me = 0) AS answered,
       EXISTS (SELECT 1 FROM wa_replies r WHERE r.email = q.email AND r.number = q.number AND r.opted_out = 1) AS optedOut
     FROM (SELECT email, number, name FROM wa_queue WHERE email = ? AND status = 'sent' GROUP BY number) q
     JOIN wa_messages m ON m.id = (SELECT id FROM wa_messages x WHERE x.email = q.email AND x.number = q.number ORDER BY at DESC, id DESC LIMIT 1)
     LEFT JOIN wa_contacts c ON c.email = q.email AND c.number = q.number
     ORDER BY answered DESC, m.at DESC LIMIT 500`, email);
  const known = new Set((await labelsOf(db, email)).map((l) => l.name));
  return rows.map((r) => ({
    ...r, lastFromMe: !!r.lastFromMe, answered: !!r.answered, optedOut: !!r.optedOut,
    labels: (JSON.parse(r.labels ?? '[]') as string[]).filter((l) => known.has(l)),
  }));
}

export async function thread(db: Db, email: string, number: string, now: number) {
  const company = await contacted(db, email, number);
  if (!company) return null;
  const business = await db.get<any>('SELECT website, instagram, email, address FROM businesses WHERE id = ?', company.business_id);
  await db.run('INSERT INTO wa_contacts(email, number, seen_at) VALUES (?, ?, ?) ON CONFLICT(email, number) DO UPDATE SET seen_at = excluded.seen_at', email, number, now);
  const saved = (await db.get<{ note: string; labels: string }>('SELECT note, labels FROM wa_contacts WHERE email = ? AND number = ?', email, number))!;
  const known = new Set((await labelsOf(db, email)).map((l) => l.name));
  const messages = await db.all<{ fromMe: number; origin: Origin; text: string; at: number }>(
    'SELECT from_me AS fromMe, origin, text, at FROM wa_messages WHERE email = ? AND number = ? ORDER BY at DESC, id DESC LIMIT 200', email, number);
  return {
    contact: {
      number, name: company.name, ...business, note: saved.note,
      labels: (JSON.parse(saved.labels) as string[]).filter((l) => known.has(l)),
    },
    messages: messages.reverse().map((m) => ({ ...m, fromMe: !!m.fromMe })),
  };
}

export async function addContactLabel(db: Db, email: string, number: string, label: string) {
  await db.run('INSERT OR IGNORE INTO wa_contacts(email, number) VALUES (?, ?)', email, number);
  const row = (await db.get<{ labels: string }>('SELECT labels FROM wa_contacts WHERE email = ? AND number = ?', email, number))!;
  await saveContact(db, email, number, { labels: [...(JSON.parse(row.labels) as string[]), label] });
}

export const writtenByHand = async (db: Db, email: string, number: string) =>
  !!(await db.get("SELECT 1 FROM wa_messages WHERE email = ? AND number = ? AND origin = 'manual' LIMIT 1", email, number));

export async function saveContact(db: Db, email: string, number: string, body: Record<string, unknown>) {
  if (!(await contacted(db, email, number))) return false;
  await db.run('INSERT OR IGNORE INTO wa_contacts(email, number) VALUES (?, ?)', email, number);
  if (typeof body.note === 'string') await db.run('UPDATE wa_contacts SET note = ? WHERE email = ? AND number = ?', body.note.slice(0, 2000), email, number);
  if (Array.isArray(body.labels)) {
    const known = (await labelsOf(db, email)).map((l) => l.name);
    await db.run('UPDATE wa_contacts SET labels = ? WHERE email = ? AND number = ?',
      JSON.stringify(known.filter((l) => (body.labels as unknown[]).includes(l))), email, number);
  }
  return true;
}
