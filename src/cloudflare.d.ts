declare module 'cloudflare:workers' {
  export const env: Record<string, unknown>;
  export function waitUntil(promise: Promise<unknown>): void;
}
declare module 'cloudflare:sockets' {
  export function connect(address: { hostname: string; port: number }, options: { secureTransport: 'on'; allowHalfOpen: boolean }): {
    readable: ReadableStream<Uint8Array>;
    writable: WritableStream<Uint8Array>;
    close(): Promise<void>;
  };
}
declare module 'cloudflare:workers' {
  export class DurableObject {
    protected ctx: any;
    constructor(ctx: any, env: any);
  }
}
declare class WebSocketPair { 0: any; 1: any }
declare class WebSocketRequestResponsePair { constructor(request: string, response: string) }
