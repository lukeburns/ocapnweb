import type { Netlayer } from '../peer.js';
/** Endo's unauthenticated TCP netlayer, for tests only. */
export function tcpTesting(options?: {
  port?: number;
  host?: string;
  designator?: string;
  latencyMs?: number;
}): Netlayer;
