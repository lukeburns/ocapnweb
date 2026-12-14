// A test-only netlayer: OCapN frames as WebSocket binary messages and
// nothing else. No transport-level authentication (the OCapN session
// handshake still runs on top). It exists so the browser test needs no
// netlayer from outside this repository; real pages should use
// `ocapnweb-websocket-client` against a `websocket()` peer.
//
// `dial()` uses the standard WebSocket and runs in browsers. `listen()` is in
// plain-websocket-server.js because it needs the `ws` package.
/* global WebSocket */
import { formatUri } from '../../src/uri.js';

export const TRANSPORT = 'ws-test';

const randomName = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(8)), b => b.toString(16).padStart(2, '0')).join('');

/**
 * @param {object} handlers Endo's netlayer handlers
 * @param {string} [url] where this peer can be dialed, if anywhere
 * @param {() => void} [stop] extra cleanup on shutdown
 */
export const makePlainNetlayer = (handlers, url = 'ws://unreachable.invalid/', stop = () => {}) => {
  const location = { type: 'ocapn-peer', transport: TRANSPORT, designator: randomName(), hints: { url } };
  const open = new Set();
  const netlayer = {
    location,
    // Endo keys sessions by the locator URI without a swissnum.
    locationId: formatUri(location),
    connect(remote) {
      const socket = new WebSocket(remote.hints.url);
      socket.binaryType = 'arraybuffer';
      open.add(socket);
      const queue = [];
      const connection = handlers.makeConnection(netlayer, true, {
        write: bytes => (socket.readyState === WebSocket.OPEN ? socket.send(bytes) : queue.push(bytes)),
        end: () => socket.close(),
      });
      socket.addEventListener('open', () => queue.splice(0).forEach(bytes => socket.send(bytes)));
      socket.addEventListener('message', event =>
        handlers.handleMessageData(connection, new Uint8Array(event.data)),
      );
      socket.addEventListener('close', () => {
        open.delete(socket);
        handlers.handleConnectionClose(connection);
      });
      return connection;
    },
    shutdown() {
      open.forEach(socket => socket.close());
      stop();
    },
  };
  return netlayer;
};

/** A netlayer factory for a peer that can only dial. */
export const dial = () => handlers => makePlainNetlayer(handlers);
