// Alice introduces Bob to a reader on Carol's notebook, then leaves.
// Three independent peers; Bob ends up talking to Carol directly.
import { ref } from 'ocap-proxy';
import { makePeer } from 'ocap-proxy/peer';
import { websocket } from 'ocap-proxy/websocket';

const settle = () => new Promise(resolve => setTimeout(resolve, 100));

// ---- Carol hosts a notebook
const carol = await makePeer(websocket());
const pages = ['carol wrote this'];
const carolUri = await carol.publish(ref({
  reader: () => ref({ read: () => [...pages] }),
}));

// ---- Bob accepts shares
const bob = await makePeer(websocket());
let shared;
const bobUri = await bob.publish(ref({
  share(item) { shared = item; },
}));

// ---- Alice knows both, and introduces them
const alice = await makePeer(websocket());
await alice.ref(bobUri).share({
  title: 'Notebook',
  reader: alice.ref(carolUri).reader(),
});

console.log(`Bob reads "${shared.title}":`, await shared.reader.read());

alice.close();
await settle();
pages.push('written after Alice left');
console.log('Bob reads after Alice left:', await shared.reader.read().catch(e => `FAILED: ${e.message}`));

bob.close();
carol.close();
