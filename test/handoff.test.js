// Third-party handoffs: Alice introduces Bob to a capability hosted by Carol.
// Three independent Endo OCapN clients in one process, on real sockets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ref } from '../src/index.js';
import { makePeer } from '../src/peer.js';
import { transports, counted, delay, gate, within } from './_util.js';

for (const [name, net] of Object.entries(transports)) {
  const setup = async t => {
    const aliceNet = counted(net());
    const alice = await makePeer(aliceNet.factory);
    const bob = await makePeer(net());
    const carol = await makePeer(net());
    t.after(() => [alice, bob, carol].forEach(p => p.close()));

    const pages = ['carol page'];
    const notebook = ref({
      reader: () => ref({ read: () => [...pages] }),
      slowReader: async () => { await delay(60); return ref({ read: () => [...pages] }); },
      write: text => void pages.push(text),
    });
    const shared = gate();
    const inbox = ref({ share: item => void shared.open(item) });
    return {
      alice, bob, carol, aliceNet, pages, shared,
      notebookUri: await carol.publish(notebook),
      inboxUri: await bob.publish(inbox),
    };
  };

  test(`${name}: a capability passed to a third party is reached directly`, async t => {
    const { alice, aliceNet, pages, shared, notebookUri, inboxUri } = await setup(t);
    const reader = await alice.ref(notebookUri).reader();
    await alice.ref(inboxUri).share({ title: 'Notebook', reader });

    const item = await shared.promise;
    assert.equal(item.title, 'Notebook');
    assert.deepEqual(await within(item.reader.read(), 3000, 'read through handoff'), ['carol page']);

    // Bob's later calls do not touch Alice at all.
    await delay(50);
    const framesAtAlice = aliceNet.stats.framesIn;
    pages.push('second page');
    assert.deepEqual(await item.reader.read(), ['carol page', 'second page']);
    assert.equal(aliceNet.stats.framesIn, framesAtAlice, 'no frames reached Alice');

    // And they keep working once Alice is gone.
    alice.close();
    await delay(50);
    pages.push('third page');
    assert.deepEqual(await within(item.reader.read(), 3000, 'read after Alice left'), ['carol page', 'second page', 'third page']);
  });

  test(`${name}: a promised capability can be handed off before it resolves`, async t => {
    const { alice, shared, notebookUri, inboxUri } = await setup(t);
    // One expression, no awaits in between: Alice asks Carol for a reader
    // and gives Bob the promise for it.
    const sent = alice.ref(inboxUri).share({ title: 'Promised', reader: alice.ref(notebookUri).slowReader() });
    const item = await shared.promise;
    // Bob calls through the promise before Carol has produced the reader.
    const early = item.reader.read();
    await sent;
    assert.deepEqual(await within(early, 3000, 'pipelined read through promised handoff'), ['carol page']);

    alice.close();
    await delay(50);
    const reader = await item.reader;
    assert.deepEqual(await within(reader.read(), 3000, 'read after Alice left'), ['carol page']);
  });

  test(`${name}: an unresolved answer from one peer can be passed to another`, async t => {
    const { alice, shared, notebookUri, inboxUri } = await setup(t);
    // Both sessions are established first, so slowReader() is sent to Carol
    // at once and its result is a remote promise when it is passed to Bob.
    const notebook = await alice.ref(notebookUri), inbox = await alice.ref(inboxUri);
    await inbox.share({ title: 'Answer', reader: notebook.slowReader() });
    const item = await shared.promise;
    assert.deepEqual(await within(item.reader.read(), 3000, 'read through passed answer'), ['carol page']);
    alice.close();
    await delay(50);
    assert.deepEqual(await within((await item.reader).read(), 3000, 'read after Alice left'), ['carol page']);
  });

  test(`${name}: handed-off capabilities keep their identity`, async t => {
    const { alice, bob, carol, notebookUri } = await setup(t);
    const token = ref({});
    const registryUri = await carol.publish(ref({ token: () => token, isToken: x => x === token }));
    const aliceRegistry = alice.ref(registryUri);
    const seen = gate();
    const inboxUri = await bob.publish(ref({ take: x => void seen.open(x) }));
    await alice.ref(inboxUri).take(await aliceRegistry.token());
    const handedOff = await seen.promise;
    // Bob separately redeems Carol's registry and compares.
    const bobRegistry = bob.ref(registryUri);
    assert.equal(await within(bobRegistry.isToken(handedOff), 3000), true, 'Carol recognizes her own object');
    assert.equal(await bobRegistry.token(), handedOff, 'Bob sees one ref for one capability');
    assert.ok(notebookUri);
  });
}
