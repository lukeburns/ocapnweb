// Vats in separate OS processes, connected by real sockets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { makePeers, transports, within, delay } from './_util.js';

const fixture = new URL('./fixtures/vat.js', import.meta.url).pathname;

/** Start a vat process and wait for its ready line. */
const startVat = async (t, role, options = {}) => {
  const child = spawn(process.execPath, [...process.execArgv, fixture, role, JSON.stringify(options)], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const exited = once(child, 'exit');
  t.after(() => child.kill('SIGKILL'));
  const lines = createInterface({ input: child.stdout });
  const [line] = await within(once(lines, 'line'), 10000, `${role} startup`);
  return {
    ...JSON.parse(line),
    kill: async () => { child.kill('SIGKILL'); await exited; },
  };
};

const freePort = async () => {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  server.close();
  await once(server, 'close');
  return port;
};

for (const transport of Object.keys(transports)) {
  test(`${transport}: handoff across three processes survives the introducer being killed`, async t => {
    const carol = await startVat(t, 'carol', { transport });
    const bob = await startVat(t, 'bob', { transport });
    const alice = await startVat(t, 'alice', { transport, carolUri: carol.uri, bobUri: bob.uri });
    assert.equal(alice.shared, true);

    // This test process is a fourth vat: it drives Bob and writes to Carol.
    const [me] = await makePeers(t, 1, transports[transport]);
    const inbox = me.ref(bob.uri), notebook = me.ref(carol.uri);
    assert.equal(await inbox.title(), 'Notebook');
    await notebook.write('before');
    assert.deepEqual(await within(inbox.readShared(), 5000, 'Bob reading from Carol'), ['before']);

    await alice.kill();
    await delay(100);
    await notebook.write('after');
    assert.deepEqual(await within(inbox.readShared(), 5000, 'Bob reading after Alice died'), ['before', 'after']);
  });
}

test('a sturdyref URI works across sessions and across restarts of its host', async t => {
  const file = join(mkdtempSync(join(tmpdir(), 'ocap-proxy-')), 'pages.json');
  const options = { file, name: 'notebook-7f3a9c1e', net: { port: await freePort(), designator: 'carol' } };

  let carol = await startVat(t, 'carol', options);
  const uri = carol.uri;
  const [first, second] = await makePeers(t, 2);
  await first.ref(uri).write('one');
  assert.deepEqual(await second.ref(uri).read(), ['one'], 'a second session redeems the same URI');

  await carol.kill();
  await assert.rejects(async () => within(first.ref(uri).read(), 3000), 'the URI is dead while its host is down');

  carol = await startVat(t, 'carol', options);
  assert.equal(carol.uri, uri, 'the restarted host publishes the same URI');
  assert.deepEqual(await within(first.ref(uri).read(), 5000, 'redeem after restart'), ['one'], 'the peer that saw the old session reconnects');
  const [third] = await makePeers(t, 1);
  await third.ref(uri).write('two');
  assert.deepEqual(await first.ref(uri).read(), ['one', 'two']);
});
