// Attenuation and revocation are ordinary object-capability patterns built
// from ref(); these tests check they hold across the wire and across handoffs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ref } from '../src/index.js';
import { makePeers, gate, within, delay } from './_util.js';

/** A forwarder to `methods` that stops working when revoke() is called. */
const revocable = methods => {
  let live = true;
  const guarded = Object.fromEntries(
    Object.entries(methods).map(([name, method]) => [
      name,
      (...args) => {
        if (!live) throw Error('revoked');
        return method(...args);
      },
    ]),
  );
  return { cap: ref(guarded), revoke: () => { live = false; } };
};

test('an attenuated facet grants only what it names', async t => {
  const [client, server] = await makePeers(t, 2);
  const pages = [];
  const notebook = ref({ write: text => void pages.push(text), read: () => [...pages] });
  const readOnly = ref({ read: () => notebook.read() });
  const reader = client.ref(await server.publish(readOnly));
  await notebook.write('p1');
  assert.deepEqual(await reader.read(), ['p1']);
  await assert.rejects(async () => reader.write('nope'), /no method "write"/);
  assert.deepEqual(pages, ['p1']);
});

test('a remote capability can be attenuated and re-shared by its holder', async t => {
  const [alice, bob, carol] = await makePeers(t, 3);
  const pages = ['x'];
  const notebook = alice.ref(await carol.publish(ref({ write: text => void pages.push(text), read: () => [...pages] })));
  // Alice forwards only read(); Bob reaches Carol through Alice's facet.
  const facetUri = await alice.publish(ref({ read: () => notebook.read() }));
  const facet = bob.ref(facetUri);
  assert.deepEqual(await facet.read(), ['x']);
  await assert.rejects(async () => facet.write('y'), /no method "write"/);
});

test('revoking a forwarder cuts off every holder, including third parties', async t => {
  const [alice, bob, carol] = await makePeers(t, 3);
  const { cap, revoke } = revocable({ read: () => 'secret' });
  const received = gate();
  const bobInbox = alice.ref(await bob.publish(ref({ take: x => void received.open(x) })));
  // Alice redeems Carol's capability and hands it to Bob.
  const fromCarol = await alice.ref(await carol.publish(cap));
  await bobInbox.take(fromCarol);
  const atBob = await received.promise;
  assert.equal(await within(atBob.read(), 3000), 'secret');
  assert.equal(await fromCarol.read(), 'secret');

  revoke();
  await assert.rejects(async () => atBob.read(), /revoked/);
  await assert.rejects(async () => fromCarol.read(), /revoked/);
});

test('unpublish stops new redemptions but not live references', async t => {
  const [client, server, other] = await makePeers(t, 3);
  const uri = await server.publish(ref({ ping: () => 'pong' }));
  const live = await client.ref(uri);
  assert.equal(server.unpublish(uri), true);
  assert.equal(server.unpublish(uri), false);
  assert.equal(await live.ping(), 'pong', 'an existing reference is unaffected');
  await assert.rejects(async () => within(other.ref(uri).ping(), 3000), /Unknown swissnum|swissnum/i);
});

test('publish is idempotent, guessable only by its swissnum, and refuses data', async t => {
  const [client, server] = await makePeers(t, 2);
  const cap = ref({ ping: () => 'pong' });
  const uri = await server.publish(cap);
  assert.equal(await server.publish(cap), uri);
  assert.match(uri, /^ocapn:\/\/[^/]+\.tcp-testing-only\/s\/[A-Za-z0-9_-]{40,}\?/);
  const wrong = uri.replace(/\/s\/.{4}/, '/s/AAAA');
  await assert.rejects(async () => within(client.ref(wrong).ping(), 3000));
  await assert.rejects(server.publish({ title: 'data' }), /Only capabilities/);
  await assert.rejects(server.publish(42), /Only capabilities/);
  assert.equal(await client.ref(await server.publish(x => x + 1))(1), 2, 'functions publish as callable capabilities');
  const named = await server.publish(cap, { name: 'stable-name' });
  await assert.rejects(server.publish(ref({}), { name: 'stable-name' }), /already published/);
  assert.equal(await client.ref(named).ping(), 'pong');
  assert.throws(() => client.ref(server.locations[0]), /Not a sturdyref URI/);
  assert.throws(() => client.ref('http://example.com'), /Not an OCapN URI/);
  await delay(0);
});

test('exported objects do not gain authority after export', async t => {
  const [client, server] = await makePeers(t, 2);
  const account = { balance: 10, deposit(n) { this.balance += n; return this.balance; } };
  const remote = client.ref(await server.publish(ref(account)));
  account.withdrawAll = function withdrawAll() { const all = this.balance; this.balance = 0; return all; };
  assert.equal(await remote.deposit(5), 15);
  await assert.rejects(async () => remote.withdrawAll(), /no method/);
  await assert.rejects(async () => remote.balance(), /no method/);
  assert.equal(account.balance, 15);
});
