import type { Deps, Route } from '../app.ts';
import { requireUser } from '../auth.ts';
import { fail, json, readJson, text } from '../http.ts';
import { vault } from '../vault.ts';

/** The student's Serper key, if saved. Never leaves the server. */
export async function keyOf(deps: Deps, email: string): Promise<string | undefined> {
  if (!deps.secretKey) return;
  const row = await deps.db.get<{ serper: Uint8Array }>('SELECT serper FROM api_keys WHERE email = ?', email);
  return row && vault(deps.secretKey).open(row.serper);
}

export const keyRoutes: Route = async (context) => {
  const { req, url, deps } = context;
  if (url.pathname !== '/api/search-key') return null;
  const user = await requireUser(context);
  if (user instanceof Response) return user;
  if (req.method === 'GET') {
    const row = await deps.db.get<{ hint: string }>('SELECT hint FROM api_keys WHERE email = ?', user.email);
    return json(row ? { saved: true, hint: row.hint } : { saved: false });
  }
  if (req.method === 'DELETE') {
    await deps.db.run('DELETE FROM api_keys WHERE email = ?', user.email);
    return json({ ok: true });
  }
  if (req.method !== 'PUT') return null;
  if (!deps.secretKey) return fail(503, 'Este Saqueador ainda não guarda chaves. Avise o capitão.');
  const key = text((await readJson(req)).key, 200);
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(key)) return fail(400, 'Isso não parece uma chave do Serper. Copie a chave inteira, sem espaços.');
  await deps.db.run('INSERT OR REPLACE INTO api_keys(email, serper, hint) VALUES (?, ?, ?)', user.email, vault(deps.secretKey).seal(key), key.slice(-4));
  return json({ ok: true });
};
