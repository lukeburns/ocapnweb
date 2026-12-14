import type { Netlayer } from '../peer.js';
/**
 * A WebSocket netlayer. In Node.js it is Endo's, which listens and dials. In
 * a browser bundle it dials only, and throws if given listening options.
 */
export function websocket(options?: { port?: number; host?: string; url?: string }): Netlayer;
