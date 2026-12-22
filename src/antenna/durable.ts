import { DurableObject } from 'cloudflare:workers';
import { d1Db, type D1 } from '../db-d1.ts';
import { cloudWhatsapp } from '../whatsapp/cloud.ts';
import { createHub } from './hub.ts';

/** Where the antenna's wire ends in the cloud: one object, so every request reaches the same socket. */
export class Antenna extends DurableObject {
  hub = createHub();
  service;

  constructor(ctx: any, env: any) {
    super(ctx, env);
    this.service = cloudWhatsapp({ db: d1Db((env as { DB: D1 }).DB), now: Date.now, call: this.hub.call, background: (work) => this.ctx.waitUntil(work) });
    // Pings are answered without waking the object.
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    const [open] = this.ctx.getWebSockets();
    if (open) this.wire(open);
  }

  private wire(socket: any) {
    this.hub.attach((raw) => socket.send(raw));
  }

  /** The antenna connecting. The Worker has already checked its secret. */
  async fetch(): Promise<Response> {
    for (const old of this.ctx.getWebSockets()) old.close(1000, 'replaced');
    const [client, server] = Object.values(new WebSocketPair());
    this.hub.detach();
    this.ctx.acceptWebSocket(server);
    this.wire(server);
    return new Response(null, { status: 101, webSocket: client } as ResponseInit);
  }

  webSocketMessage(_socket: unknown, raw: string) {
    const event = this.hub.receive(raw);
    // Not awaited: handling it asks the antenna things, whose answers arrive here too.
    if (event) this.ctx.waitUntil(this.service.event(event));
  }

  webSocketClose(socket: any) {
    if (this.ctx.getWebSockets().every((other: any) => other === socket)) this.hub.detach();
  }

  async ask(cmd: string, args: Record<string, unknown>) {
    return this.hub.call(cmd, args);
  }
}
