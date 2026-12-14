// The dial-only WebSocket netlayer, run here on Node's global WebSocket.
// test/browser.test.js runs the same netlayer in a real browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ref } from '../src/index.js';
import { makePeer } from '../src/peer.js';
import { websocket } from '../src/netlayers/websocket.js';
import { websocketClient } from '../src/netlayers/websocket-client.js';
import { gate, within } from './_util.js';

const setup = async t => {
  const server = await makePeer(websocket());
  const client = await makePeer(websocketClient());
  t.after(() => { client.close(); server.close(); });
  return { server, client };
};

test('a dial-only peer redeems, pipelines and receives callbacks', async t => {
  const { server, client } = await setup(t);
  const uri = await server.publish(ref({
    open: () => ref({ read: () => 42 }),
    each: async (items, fn) => { for (const item of items) await fn(item); },
  }));
  const remote = client.ref(uri);
  assert.equal(await remote.open().read(), 42);
  const seen = [];
  await remote.each([1, 2], x => void seen.push(x));
  assert.deepEqual(seen, [1, 2]);
});

test('a dial-only peer refuses a server that cannot prove its designator', async t => {
  const { server, client } = await setup(t);
  const impostor = await makePeer(websocket());
  t.after(() => impostor.close());
  const uri = await server.publish(ref({ ping: () => 'pong' }));
  // Same designator and swissnum, but pointing at the impostor's socket.
  const impostorUrl = new URL(impostor.locations[0].replace('ocapn://', 'http://')).searchParams.get('url');
  const forged = uri.replace(/url=[^&]+/, `url=${encodeURIComponent(impostorUrl)}`);
  await assert.rejects(async () => within(client.ref(forged).ping(), 3000));
  assert.equal(await client.ref(uri).ping(), 'pong');
});

test('a dial-only peer can receive a handoff and can be the introducer', async t => {
  const { server: carol, client: alice } = await setup(t);
  const bob = await makePeer(websocket());
  t.after(() => bob.close());
  const received = gate();
  const reader = await alice.ref(await carol.publish(ref({ reader: () => ref({ read: () => 'page' }) }))).reader();
  await alice.ref(await bob.publish(ref({ take: x => void received.open(x) }))).take(reader);
  assert.equal(await within((await received.promise).read(), 3000), 'page');
});
