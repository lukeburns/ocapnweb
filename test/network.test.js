// Two independent Endo OCapN clients in one process, talking over real
// sockets (TCP and WebSocket). Everything crosses the wire as Syrup.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ref, sendOnly, unwrap } from '../src/index.js';
import { makePeer } from '../src/peer.js';
import { E } from '@endo/eventual-send';
import { Far } from '@endo/pass-style';
import { transports, counted, makePeers, delay, gate, within } from './_util.js';

for (const [name, net] of Object.entries(transports)) {
  const connect = async (t, capability) => {
    const [client, server] = await makePeers(t, 2, net);
    return { remote: client.ref(await server.publish(capability)), client, server };
  };

  test(`${name}: calls, results and state`, async t => {
    const pages = [];
    const { remote } = await connect(t, ref({ write: text => void pages.push(text), read: () => [...pages] }));
    assert.equal(await remote.write('one'), undefined);
    await remote.write('two');
    assert.deepEqual(await remote.read(), ['one', 'two']);
  });

  test(`${name}: capabilities as results and arguments keep their identity`, async t => {
    const child = ref({ read: () => 'child' });
    const { remote } = await connect(t, ref({ child: () => child, same: (a, b) => a === b, is: c => c === child, echo: x => x }));
    const c1 = await remote.child(), c2 = await remote.child();
    assert.equal(c1, c2, 'one proxy per remote capability');
    assert.equal(await c1.read(), 'child');
    assert.equal(await remote.same(c1, c2), true);
    assert.equal(await remote.is(c1), true, 'a capability sent home arrives as the original ref');
    const mine = ref({ read: () => 'mine' });
    assert.equal(await remote.echo(mine), mine, 'our own capability comes back as itself');
    // `remote` is a ref to a promise (the redemption); awaiting it gives the
    // settled ref, which is the one with stable identity.
    const settled = await remote;
    assert.equal(await remote.echo(remote), settled);
    assert.equal(await remote.echo(settled), settled);
  });

  test(`${name}: callbacks and callable capabilities`, async t => {
    const { remote } = await connect(t, ref({
      map: async (items, fn) => Promise.all(items.map(item => fn(item))),
      adder: n => x => x + n,
      subscribe: listener => listener.onEvent('hello'),
    }));
    assert.deepEqual(await remote.map([1, 2, 3], x => x * 2), [2, 4, 6]);
    assert.equal(await remote.adder(2)(40), 42, 'returned function, pipelined call');
    const add5 = await remote.adder(5);
    assert.equal(await add5(1), 6);
    const events = [];
    await remote.subscribe({ onEvent: e => void events.push(e) });
    await remote.subscribe(ref({ onEvent: e => void events.push(e.toUpperCase()) }));
    assert.deepEqual(events, ['hello', 'HELLO'], 'a record of functions and a ref are called alike');
  });

  test(`${name}: records with embedded capabilities are copied recursively`, async t => {
    const reader = ref({ read: () => 'r' });
    const { remote } = await connect(t, ref({
      open: () => ({ title: 'Notebook', parts: [{ reader }, { n: 1n }], reader }),
      describe: async share => `${share.title}:${await share.items[0].reader.read()}`,
    }));
    const opened = await remote.open();
    assert.equal(opened.title, 'Notebook');
    assert.equal(opened.parts[0].reader, opened.reader);
    assert.equal(await opened.reader.read(), 'r');
    assert.equal(opened.parts[1].n, 1n);
    assert.ok(Object.isFrozen(opened.parts));
    assert.equal(await remote.describe({ title: 'T', items: [{ reader: ref({ read: () => 'local' }) }] }), 'T:local');
  });

  test(`${name}: errors and rejections propagate`, async t => {
    const { remote } = await connect(t, ref({
      fail() { throw RangeError('bad range'); },
      async failLater() { throw Error('later'); },
      broken: () => Promise.reject(Error('no cap')),
      date: () => new Date(0),
    }));
    // OCapN errors carry only a message: Endo's codec drops the error name.
    await assert.rejects(async () => remote.fail(), { message: 'bad range' });
    await assert.rejects(async () => remote.failLater(), /later/);
    await assert.rejects(async () => remote.broken().read(), /no cap/, 'pipelined onto a rejection');
    await assert.rejects(async () => remote.missing(), /no method "missing"/);
    await assert.rejects(async () => within(remote.date(), 2000), /Wrap it with ref/, 'unpassable result rejects instead of hanging');
    assert.throws(() => remote.fail(new Date(0)), /Wrap it with ref/, 'unpassable argument throws at the call site');
  });

  test(`${name}: send-only messages are delivered in order without replies`, async t => {
    const log = [];
    const { remote } = await connect(t, ref({ note: x => void log.push(x), fail() { throw Error('unseen'); }, log: () => log }));
    assert.equal(sendOnly(remote).note(1), undefined);
    assert.equal(sendOnly(remote).fail(), undefined);
    sendOnly(remote).note(2);
    assert.deepEqual(await remote.log(), [1, 2], 'send-only and ordinary sends share one ordered stream');
  });

  test(`${name}: promises are passed and resolved later`, async t => {
    const { remote } = await connect(t, ref({ plusOne: async p => (await p) + 1, readLater: p => p.read() }));
    const number = gate(), cap = gate();
    const sum = remote.plusOne(number.promise);
    const text = remote.readLater(cap.promise);
    await delay(20);
    number.open(41);
    cap.open(ref({ read: () => 'late' }));
    assert.equal(await sum, 42);
    assert.equal(await text, 'late');
  });

  test(`${name}: fields of promised records pipeline`, async t => {
    const { remote } = await connect(t, ref({ open: () => ({ reader: ref({ read: () => 5 }), items: [ref({ read: () => 6 })], title: 'T' }) }));
    assert.equal(await remote.open().reader.read(), 5);
    assert.equal(await remote.open().items[0].read(), 6);
    assert.equal(await remote.open().title, 'T');
    await assert.rejects(async () => remote.open().missing.read(), /missing/);
  });

  test(`${name}: Endo E() and Far interoperate with refs across the wire`, async t => {
    const { remote } = await connect(t, Far('native', { greet: name => `hi ${name}`, call: cb => E(cb).run() }));
    assert.equal(await remote.greet('x'), 'hi x');
    assert.equal(await E(unwrap(remote)).greet('y'), 'hi y');
    assert.equal(await remote.call(Far('cb', { run: () => 'ran' })), 'ran');
    assert.equal(await remote.call(ref({ run: () => 'ran too' })), 'ran too');
  });
}

test('pipelined calls are sent before earlier results exist', async t => {
  const server = counted(transports.tcp());
  const serverPeer = await makePeer(server.factory);
  const [client] = await makePeers(t, 1);
  t.after(() => serverPeer.close());
  const opened = gate();
  const calls = [];
  const uri = await serverPeer.publish(ref({
    open: () => { calls.push('open'); return opened.promise; },
  }));
  const root = client.ref(uri);
  await root; // make sure the session exists before counting frames
  const before = server.stats.framesIn;
  const answer = root.open().child().read();
  await delay(100);
  // The server has run open() but its result is still pending, so child() and
  // read() cannot have been sent in response to it. They are already here.
  assert.deepEqual(calls, ['open']);
  assert.ok(server.stats.framesIn - before >= 3, `expected 3 pipelined deliveries, saw ${server.stats.framesIn - before} frames`);
  const settled = server.stats.framesIn;
  opened.open(ref({ child: () => ref({ read: () => 'deep' }) }));
  assert.equal(await answer, 'deep');
  assert.equal(server.stats.framesIn, settled, 'no further requests were needed after open() resolved');
});

test('a pipelined chain costs one round trip', async t => {
  const [client, server] = await makePeers(t, 2, transports.tcp, { latencyMs: 40 });
  const root = client.ref(await server.publish(ref({ a: () => ref({ b: () => ref({ c: () => ref({ d: () => 'done' }) }) }) })));
  await root.a();
  let start = Date.now();
  assert.equal(await root.a().b().c().d(), 'done');
  const pipelined = Date.now() - start;
  start = Date.now();
  const a = await root.a(), b = await a.b(), c = await b.c();
  assert.equal(await c.d(), 'done');
  const sequential = Date.now() - start;
  // One round trip against four. The bound is loose because this measures
  // wall-clock time; the frame-counting test above is the actual proof.
  assert.ok(pipelined < sequential * 0.75, `pipelined ${pipelined}ms vs sequential ${sequential}ms`);
});

test('redeeming is lazy: calls pipeline behind connection setup', async t => {
  const [client, server] = await makePeers(t, 2);
  const uri = await server.publish(ref({ open: () => ref({ read: () => 1 }) }));
  assert.equal(await client.ref(uri).open().read(), 1);
});

test('messages to a closed peer reject; later redemption fails', async t => {
  const [client, server] = await makePeers(t, 2);
  const uri = await server.publish(ref({ ping: () => 'pong' }));
  const remote = client.ref(uri);
  assert.equal(await remote.ping(), 'pong');
  server.close();
  await delay(50);
  await assert.rejects(async () => within(remote.ping(), 2000));
  await assert.rejects(async () => within(client.ref(uri).ping(), 2000));
});

test('a function held in a promised record is called through ref(r.field)', async t => {
  const [client, server] = await makePeers(t, 2);
  let count = 0;
  const remote = client.ref(await server.publish(ref({
    counter: () => ({ inc: () => ++count }),
    object: () => ref({ inc: () => ++count }),
  })));
  // A record is data. `.inc()` on its promise sends a method to a record.
  await assert.rejects(async () => remote.counter().inc(), /copyRecord/);
  assert.equal(await ref(remote.counter().inc)(), 1, 'pipelined get, then call');
  const record = await remote.counter();
  assert.equal(await record.inc(), 2, 'once the record has arrived its fields are plain refs');
  assert.equal(await remote.object().inc(), 3, 'an object is returned with ref()');
});

test('a pending answer can be an argument to a later call in one expression', async t => {
  const [client, server] = await makePeers(t, 2, transports.tcp, { latencyMs: 30 });
  const remote = await client.ref(await server.publish(ref({
    user: () => ({ id: 7 }),
    friends: async id => [`friend of ${await id}`],
    session: () => ref({ whoami: () => 'me' }),
    greet: async session => `hello ${await session.whoami()}`,
  })));
  assert.deepEqual(await remote.friends(remote.user().id), ['friend of 7']);
  assert.equal(await remote.greet(remote.session()), 'hello me');
});

test('passing a rejected promise does not raise an unhandled rejection in the sender', async t => {
  const [client, server] = await makePeers(t, 2);
  const remote = await client.ref(await server.publish(ref({ settle: p => p.then(() => 'ok', e => `rejected: ${e.message}`) })));
  const unhandled = [];
  const listener = reason => unhandled.push(reason);
  process.on('unhandledRejection', listener);
  t.after(() => process.off('unhandledRejection', listener));
  assert.equal(await remote.settle(Promise.reject(Error('already'))), 'rejected: already');
  const later = gate();
  const failing = later.promise.then(() => { throw Error('later'); });
  const answer = remote.settle(failing);
  later.open();
  assert.equal(await answer, 'rejected: later');
  await delay(50);
  assert.deepEqual(unhandled, []);
});
