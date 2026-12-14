// Endo's unencrypted, unauthenticated TCP netlayer. For tests and local
// experiments only: the designator is whatever each side claims.
import '../prelude.js';
import { makeTcpNetLayer } from '@endo/ocapn/netlayer/tcp-testing';

/**
 * @param {object} [options]
 * @param {number} [options.port] Port to listen on. Random if omitted.
 * @param {string} [options.host]
 * @param {string} [options.designator] This peer's name. Keep it and the port
 *   stable for sturdyrefs that survive restarts.
 * @param {number} [options.latencyMs] Artificial delay on every write.
 */
export const tcpTesting =
  ({ port = 0, host = '127.0.0.1', designator, latencyMs = 0 } = {}) =>
  (handlers, logger) =>
    makeTcpNetLayer({
      handlers,
      logger,
      specifiedPort: port,
      specifiedHostname: host,
      specifiedDesignator:
        designator ?? Array.from(crypto.getRandomValues(new Uint8Array(8)), b => b.toString(16).padStart(2, '0')).join(''),
      writeLatencyMs: latencyMs,
    });
