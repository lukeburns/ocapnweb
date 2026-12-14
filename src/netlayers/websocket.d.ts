import type { Netlayer } from '../peer.js';
/** Endo's WebSocket netlayer for Node.js: listens and dials. */
export function websocket(options?: { port?: number; host?: string; url?: string }): Netlayer;
