// The antenna on the server: connects out to the cloud (no open port) and keeps the WhatsApp sockets.
import { openSqlite } from '../db-sqlite.ts';
import { baileysConnector } from '../whatsapp/baileys.ts';
import { createStation } from './station.ts';

const { CLOUD_URL, ANTENNA_SECRET, WA_SECRET, DB_PATH } = process.env;
if (!CLOUD_URL || !ANTENNA_SECRET || !WA_SECRET) throw new Error('Faltam CLOUD_URL, ANTENNA_SECRET ou WA_SECRET.');
const db = openSqlite(DB_PATH || 'data/antena.db');

let socket: WebSocket | undefined;
let heard = 0;
let delay = 1000;
/** Events that happened while the cloud was unreachable. */
const waiting: string[] = [];

const tell = (raw: string) => (socket?.readyState === WebSocket.OPEN ? socket.send(raw) : void (waiting.length < 1000 && waiting.push(raw)));
const station = createStation(baileysConnector(db, WA_SECRET), (event) => tell(JSON.stringify(event)));

function connect() {
  const url = CLOUD_URL!.replace(/^http/, 'ws') + '/api/antenna';
  const current = new WebSocket(url, { headers: { authorization: `Bearer ${ANTENNA_SECRET}` } } as never);
  socket = current;
  heard = Date.now();
  current.addEventListener('open', () => {
    console.log('antena ligada na nuvem');
    delay = 1000;
    for (const raw of waiting.splice(0)) current.send(raw);
  });
  current.addEventListener('message', async ({ data }) => {
    heard = Date.now();
    if (data === 'pong') return;
    const { id, ...command } = JSON.parse(String(data));
    const answer = await station.handle(command).then((result) => ({ ok: true, result }), (error) => ({ ok: false, error: error.message }));
    tell(JSON.stringify({ id, ...answer }));
  });
  const lost = () => {
    if (socket !== current) return;
    socket = undefined;
    console.log(`sem a nuvem, tento de novo em ${delay / 1000}s`);
    setTimeout(connect, delay);
    delay = Math.min(30_000, delay * 2);
  };
  current.addEventListener('close', lost);
  current.addEventListener('error', () => { current.close(); lost(); });
}

connect();
setInterval(() => {
  if (socket?.readyState !== WebSocket.OPEN) return;
  if (Date.now() - heard > 90_000) return socket.close();
  socket.send('ping');
}, 30_000);

// Every paired account stays connected, to hear answers and send the queue.
for (const { email } of await db.all<{ email: string }>("SELECT email FROM wa_auth WHERE key = 'creds'")) {
  await station.handle({ cmd: 'state', email }).catch((e) => console.error('whatsapp resume:', e.message));
  await new Promise((r) => setTimeout(r, 2000));
}
