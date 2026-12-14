// Endo's WebSocket netlayer for Node.js: listens for peers and dials them.
// The designator is an ed25519 public key that Endo generates afresh on every
// start, so URIs published over this netlayer do not survive a restart.
import '../prelude.js';
import { makeWebSocketNetLayer } from '@endo/ocapn/netlayer/ws';

/**
 * @param {object} [options]
 * @param {number} [options.port] Port to listen on. Random if omitted.
 * @param {string} [options.host]
 * @param {string} [options.url] Public URL peers should dial, if it differs
 *   from ws://host:port (for example behind a TLS-terminating proxy).
 */
export const websocket =
  ({ port = 0, host = '127.0.0.1', url } = {}) =>
  (handlers, logger) =>
    makeWebSocketNetLayer({
      handlers,
      logger,
      specifiedPort: port,
      specifiedHostname: host,
      specifiedUrl: url,
    });
