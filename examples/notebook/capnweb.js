// The same notebook service and client, with Cap'n Web.
import { RpcTarget, newWebSocketRpcSession } from 'capnweb';
import { WebSocketServer } from 'ws';

// ---- server
class Reader extends RpcTarget {
  #pages;
  constructor(pages) { super(); this.#pages = pages; }
  read() { return [...this.#pages]; }
}
class Notebook extends RpcTarget {
  #pages = [];
  #listeners = [];
  write(text) {
    this.#pages.push(text);
    this.#listeners.forEach(listener => listener(text));
  }
  read() { return [...this.#pages]; }
  onPage(listener) { this.#listeners.push(listener.dup()); } // keep the stub past this call
  reader() { return new Reader(this.#pages); }
}
class Library extends RpcTarget {
  #notebooks = new Map();
  open(name) {
    if (!this.#notebooks.has(name)) this.#notebooks.set(name, new Notebook());
    return this.#notebooks.get(name);
  }
}
const library = new Library();
const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
wss.on('connection', socket => newWebSocketRpcSession(socket, library));
await new Promise(resolve => wss.once('listening', resolve));

// ---- client
const api = newWebSocketRpcSession(`ws://127.0.0.1:${wss.address().port}`);
const notebook = api.open('ideas');
notebook.onPage(text => console.log('new page:', text));
notebook.write('first');
notebook.write('second');
console.log('pages:', await notebook.read());

const reader = await notebook.reader();
console.log('reader sees:', await reader.read());
console.log('reader cannot write:', await reader.write('x').catch(e => e.message));

api[Symbol.dispose]();
wss.close();
