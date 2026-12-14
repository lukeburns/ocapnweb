// The same notebook service and client, written directly against Endo.
import '@endo/init';
import { E } from '@endo/eventual-send';
import { Far } from '@endo/pass-style';
import { makeClient, swissnumFromBytes } from '@endo/ocapn';
import { makeWebSocketNetLayer } from '@endo/ocapn/netlayer/ws';

const quiet = harden({ log() {}, info() {}, error() {} });
const makePeer = async () => {
  const client = makeClient({ logger: quiet });
  const netlayer = await client.registerNetlayer((handlers, logger) =>
    makeWebSocketNetLayer({ handlers, logger }),
  );
  return { client, location: netlayer.location };
};

// ---- server
const makeNotebook = () => {
  const pages = [];
  const listeners = [];
  return Far('Notebook', {
    write(text) {
      pages.push(text);
      listeners.forEach(listener => E.sendOnly(listener)(text));
    },
    read: () => harden([...pages]),
    onPage: listener => void listeners.push(listener),
    reader: () => Far('Reader', { read: () => harden([...pages]) }),
  });
};
const notebooks = new Map();
const library = Far('Library', {
  open(name) {
    if (!notebooks.has(name)) notebooks.set(name, makeNotebook());
    return notebooks.get(name);
  },
});
const server = await makePeer();
server.client.registerSturdyRef('library', library);

// ---- client
const client = await makePeer();
const sturdyRef = client.client.makeSturdyRef(
  server.location,
  swissnumFromBytes(new TextEncoder().encode('library')),
);
const remoteLibrary = client.client.enlivenSturdyRef(sturdyRef);
const notebook = E(remoteLibrary).open('ideas');
E(notebook).onPage(Far('listener', text => console.log('new page:', text)));
E(notebook).write('first');
E(notebook).write('second');
console.log('pages:', await E(notebook).read());

const reader = await E(notebook).reader();
console.log('reader sees:', await E(reader).read());
console.log('reader cannot write:', await E(reader).write('x').catch(e => e.message));

client.client.shutdown();
server.client.shutdown();
