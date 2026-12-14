// The same introduction with Cap'n Web. Cap'n Web sessions are two-party:
// when Alice passes Carol's reader to Bob, Bob gets a stub that forwards
// through Alice, so it stops working when Alice disconnects.
import { RpcTarget, newWebSocketRpcSession } from 'capnweb';
import { WebSocketServer } from 'ws';

const settle = () => new Promise(resolve => setTimeout(resolve, 100));
const serve = async target => {
  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  wss.on('connection', socket => newWebSocketRpcSession(socket, target));
  await new Promise(resolve => wss.once('listening', resolve));
  return { url: `ws://127.0.0.1:${wss.address().port}`, close: () => wss.close() };
};

// ---- Carol hosts a notebook
const pages = ['carol wrote this'];
class Reader extends RpcTarget {
  read() { return [...pages]; }
}
class Notebook extends RpcTarget {
  reader() { return new Reader(); }
}
const carol = await serve(new Notebook());

// ---- Bob accepts shares
let shared;
class Inbox extends RpcTarget {
  share(item) { shared = { title: item.title, reader: item.reader.dup() }; }
}
const bob = await serve(new Inbox());

// ---- Alice knows both, and introduces them
const aliceToCarol = newWebSocketRpcSession(carol.url);
const aliceToBob = newWebSocketRpcSession(bob.url);
await aliceToBob.share({ title: 'Notebook', reader: aliceToCarol.reader() });

console.log(`Bob reads "${shared.title}":`, await shared.reader.read());

aliceToCarol[Symbol.dispose]();
aliceToBob[Symbol.dispose]();
await settle();
pages.push('written after Alice left');
console.log('Bob reads after Alice left:', await shared.reader.read().catch(e => `FAILED: ${e.message}`));

bob.close();
carol.close();
