// The same introduction, written directly against Endo.
import '@endo/init';
import { E } from '@endo/eventual-send';
import { Far } from '@endo/pass-style';
import { makeClient, swissnumFromBytes } from '@endo/ocapn';
import { makeWebSocketNetLayer } from '@endo/ocapn/netlayer/ws';

const settle = () => new Promise(resolve => setTimeout(resolve, 100));
const quiet = harden({ log() {}, info() {}, error() {} });
const makePeer = async () => {
  const client = makeClient({ logger: quiet });
  const netlayer = await client.registerNetlayer((handlers, logger) =>
    makeWebSocketNetLayer({ handlers, logger }),
  );
  const redeem = (location, name) =>
    client.enlivenSturdyRef(
      client.makeSturdyRef(location, swissnumFromBytes(new TextEncoder().encode(name))),
    );
  return { client, location: netlayer.location, redeem };
};

// ---- Carol hosts a notebook
const carol = await makePeer();
const pages = ['carol wrote this'];
carol.client.registerSturdyRef('notebook', Far('Notebook', {
  reader: () => Far('Reader', { read: () => harden([...pages]) }),
}));

// ---- Bob accepts shares
const bob = await makePeer();
let shared;
bob.client.registerSturdyRef('inbox', Far('Inbox', {
  share(item) { shared = item; },
}));

// ---- Alice knows both, and introduces them
const alice = await makePeer();
// The reader must be awaited: @endo/ocapn 1.1.1 cannot hand a third party a
// promise that is still pending (the recipient would wait forever).
const reader = await E(alice.redeem(carol.location, 'notebook')).reader();
await E(alice.redeem(bob.location, 'inbox')).share(harden({ title: 'Notebook', reader }));

console.log(`Bob reads "${shared.title}":`, await E(shared.reader).read());

alice.client.shutdown();
await settle();
pages.push('written after Alice left');
console.log('Bob reads after Alice left:', await E(shared.reader).read().catch(e => `FAILED: ${e.message}`));

bob.client.shutdown();
carol.client.shutdown();
