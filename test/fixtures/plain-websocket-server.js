// The listening side of the test-only netlayer in plain-websocket.js.
import { once } from 'node:events';
import { WebSocketServer } from 'ws';
import { makePlainNetlayer } from './plain-websocket.js';

/** A netlayer factory for a Node peer that listens on a random local port. */
export const listen = () => async handlers => {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await once(server, 'listening');
  const netlayer = makePlainNetlayer(handlers, `ws://127.0.0.1:${server.address().port}`, () => {
    server.clients.forEach(socket => socket.terminate());
    server.close();
  });
  server.on('connection', socket => {
    const connection = handlers.makeConnection(netlayer, false, {
      write: bytes => socket.send(bytes),
      end: () => socket.close(),
    });
    socket.on('message', data => handlers.handleMessageData(connection, new Uint8Array(data)));
    socket.on('close', () => handlers.handleConnectionClose(connection));
  });
  return netlayer;
};
