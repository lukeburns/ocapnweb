// A notebook service and its client, with ocap-proxy.
import { ref, sendOnly } from 'ocap-proxy';
import { makePeer } from 'ocap-proxy/peer';
import { websocket } from 'ocap-proxy/websocket';

// ---- server
const makeNotebook = () => {
  const pages = [];
  const listeners = [];
  return ref({
    write(text) {
      pages.push(text);
      listeners.forEach(listener => sendOnly(listener)(text));
    },
    read: () => [...pages],
    onPage: listener => void listeners.push(listener),
    reader: () => ref({ read: () => [...pages] }),
  });
};
const notebooks = new Map();
const library = ref({
  open(name) {
    if (!notebooks.has(name)) notebooks.set(name, makeNotebook());
    return notebooks.get(name);
  },
});
const server = await makePeer(websocket());
const uri = await server.publish(library);

// ---- client
const client = await makePeer(websocket());
const notebook = client.ref(uri).open('ideas'); // no await: nothing has been sent yet
notebook.onPage(text => console.log('new page:', text));
notebook.write('first');
notebook.write('second');
console.log('pages:', await notebook.read()); // one round trip for all five calls

const reader = await notebook.reader();
console.log('reader sees:', await reader.read());
console.log('reader cannot write:', await reader.write('x').catch(e => e.message));

client.close();
server.close();
