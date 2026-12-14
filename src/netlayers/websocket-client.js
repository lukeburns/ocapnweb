// SPDX-License-Identifier: Apache-2.0
// Derived from src/netlayers/websocket.js in @endo/ocapn 1.1.1,
// Copyright Endo Contributors, licensed under the Apache License 2.0
// (see LICENSE-APACHE). Changed: reduced to the dialing half, ported from the
// `ws` package to the standard WebSocket, handshake records encoded by hand.
// The rest of this package is 0BSD; this file is not.
//
// A dial-only WebSocket netlayer for browsers (and any runtime with a global
// WebSocket). It speaks the outgoing half of the handshake used by Endo's
// Node netlayer (`ocapnweb/websocket`, transport "websocket"), so a page
// can redeem URIs published by such peers. Nobody can dial this peer:
// capabilities it exports are reachable only over connections it opened.
//
// @endo/ocapn does not export its Syrup codec, so the two handshake records
// are encoded and decoded by hand here:
//   <init:peer-auth payload>
//   <desc:sig-envelope <init:peer-auth payload> [sig-val [eddsa [r bytes] [s bytes]]]>
/* global WebSocket */
import { ed25519 } from '@noble/curves/ed25519';

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';
const utf8 = new TextEncoder();

const base32Encode = bytes => {
  let bits = '';
  for (const byte of bytes) bits += byte.toString(2).padStart(8, '0');
  let out = '';
  for (let i = 0; i < bits.length; i += 5) {
    out += ALPHABET[parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)];
  }
  return out;
};

const base32Decode = text => {
  let bits = '';
  for (const char of text.toLowerCase().replace(/[=-]/g, '')) {
    const index = ALPHABET.indexOf(char);
    if (index < 0) throw Error(`Invalid base32 character: ${char}`);
    bits += index.toString(2).padStart(5, '0');
  }
  const bytes = new Uint8Array(Math.floor(bits.length / 8));
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = parseInt(bits.slice(i * 8, i * 8 + 8), 2);
  }
  return bytes;
};

const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
};

const encodeInitPeerAuth = payload =>
  concat(utf8.encode(`<14'init:peer-auth${payload.length}:`), payload, utf8.encode('>'));

/** Read one Syrup value: nested arrays for records and lists, bytes for atoms. */
const readSyrup = (bytes, cursor) => {
  const byte = bytes[cursor.i];
  if (byte === 0x3c || byte === 0x5b) {
    const end = byte === 0x3c ? 0x3e : 0x5d;
    const items = [];
    cursor.i += 1;
    while (bytes[cursor.i] !== end) {
      if (cursor.i >= bytes.length) throw Error('Truncated handshake');
      items.push(readSyrup(bytes, cursor));
    }
    cursor.i += 1;
    return items;
  }
  let length = 0;
  while (bytes[cursor.i] >= 0x30 && bytes[cursor.i] <= 0x39) {
    length = length * 10 + (bytes[cursor.i] - 0x30);
    cursor.i += 1;
  }
  // ' selector, : bytestring, " string
  if (![0x27, 0x3a, 0x22].includes(bytes[cursor.i])) throw Error('Unexpected handshake byte');
  const start = cursor.i + 1;
  cursor.i = start + length;
  if (cursor.i > bytes.length) throw Error('Truncated handshake');
  return bytes.subarray(start, cursor.i);
};

const signatureOf = envelopeBytes => {
  const envelope = readSyrup(envelopeBytes, { i: 0 });
  const r = envelope?.[2]?.[1]?.[1]?.[1];
  const s = envelope?.[2]?.[1]?.[2]?.[1];
  if (!(r instanceof Uint8Array && s instanceof Uint8Array && r.length === 32 && s.length === 32)) {
    throw Error('Malformed handshake signature');
  }
  return concat(r, s);
};

// Must match @endo/ocapn's internal locationToLocationId.
const locationId = ({ designator, transport, hints }) => {
  const keys = hints ? Object.keys(hints).sort() : [];
  const query = keys.map(k => `${encodeURIComponent(k)}=${encodeURIComponent(String(hints[k]))}`);
  return `ocapn://${designator}.${transport}${query.length ? `?${query.join('&')}` : ''}`;
};

/** A netlayer factory for `makePeer`. */
export const websocketClient = () => (handlers, logger) => {
  // Peers we dial verify the session key, not this designator; it only has
  // to be unique. The url hint is a placeholder because we cannot be dialed.
  const location = {
    type: 'ocapn-peer',
    transport: 'websocket',
    designator: base32Encode(ed25519.getPublicKey(ed25519.utils.randomPrivateKey())),
    hints: { url: 'ws://client.invalid/' },
  };
  const connections = new Map();
  const sockets = new Set();
  let netlayer;

  const connect = remote => {
    const url = remote.hints && remote.hints.url;
    if (remote.transport !== 'websocket' || typeof url !== 'string' || !url) {
      throw Error('A websocket location needs transport "websocket" and a url hint');
    }
    const id = locationId(remote);
    const existing = connections.get(id);
    if (existing && !existing.isDestroyed) return existing;
    const remoteKey = base32Decode(remote.designator);
    if (remoteKey.length !== 32) throw Error('A websocket designator is a 32-byte public key');

    const socket = new WebSocket(url);
    socket.binaryType = 'arraybuffer';
    sockets.add(socket);
    let authenticated = false;
    let pending = [];
    let challenge;
    const connection = handlers.makeConnection(netlayer, true, {
      write: bytes => (authenticated ? socket.send(bytes) : pending.push(bytes)),
      end: () => socket.close(),
    });
    socket.addEventListener('open', () => {
      challenge = encodeInitPeerAuth(crypto.getRandomValues(new Uint8Array(32)));
      socket.send(challenge);
    });
    socket.addEventListener('message', event => {
      const bytes = new Uint8Array(event.data);
      if (authenticated) {
        if (!connection.isDestroyed) handlers.handleMessageData(connection, bytes);
        return;
      }
      try {
        if (!ed25519.verify(signatureOf(bytes), challenge, remoteKey)) {
          throw Error('The peer did not prove it holds the key in its designator');
        }
        authenticated = true;
        pending.forEach(queued => socket.send(queued));
        pending = [];
      } catch (error) {
        logger.error('websocket-client: authentication failed', error);
        connection.end();
      }
    });
    socket.addEventListener('error', () => connection.end());
    socket.addEventListener('close', () => {
      sockets.delete(socket);
      connections.delete(id);
      handlers.handleConnectionClose(connection);
    });
    connections.set(id, connection);
    return connection;
  };

  netlayer = {
    location,
    locationId: locationId(location),
    connect,
    shutdown: () => {
      sockets.forEach(socket => socket.close());
      sockets.clear();
      connections.clear();
    },
  };
  return netlayer;
};
