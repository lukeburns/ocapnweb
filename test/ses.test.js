// Hardened JavaScript: these run only under lockdown
// (node --import ./test/_lockdown.js --test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ref, isRef } from '../src/index.js';
import { makePeers } from './_util.js';

const lockedDown = Object.isFrozen(Object.prototype);
const options = { skip: lockedDown ? false : 'requires SES lockdown' };

test('the realm is locked down and refs still work', options, async () => {
  assert.ok(Object.isFrozen(Array.prototype) && Object.isFrozen(Promise.prototype));
  assert.equal(await ref({ read: () => 1 }).read(), 1);
});

test('a confined guest can use exactly the capability it is given', options, async t => {
  const [client, server] = await makePeers(t, 2);
  const pages = ['p1'];
  const notebook = ref({ write: text => void pages.push(text), read: () => [...pages] });
  const reader = client.ref(await server.publish(ref({ read: () => notebook.read() })));

  const guest = new Compartment({ globals: harden({ reader }), __options__: true });
  const result = await guest.evaluate(`(async () => {
    const report = {};
    report.pages = await reader.read();
    report.write = await reader.write('pwned').then(() => 'allowed', e => e.message);
    report.globals = [typeof process, typeof require, typeof fetch, typeof WebSocket];
    // Reflection on the ref reveals nothing and reaches no host function.
    report.keys = Reflect.ownKeys(reader);
    report.ctor = String(reader.constructor);
    report.proto = Object.getPrototypeOf(reader) === Function.prototype;
    try { reader.read = () => 'spoofed'; report.assign = 'allowed'; } catch (e) { report.assign = 'refused'; }
    try { Function.prototype.call = () => 'poisoned'; report.poison = 'allowed'; } catch (e) { report.poison = 'refused'; }
    return report;
  })()`);

  assert.deepEqual(result.pages, ['p1']);
  assert.match(result.write, /no method "write"/);
  assert.deepEqual(result.globals, ['undefined', 'undefined', 'undefined', 'undefined']);
  assert.deepEqual(result.keys, []);
  assert.equal(result.ctor, '[object Ref]');
  assert.equal(result.proto, true);
  assert.equal(result.assign, 'refused');
  assert.equal(result.poison, 'refused');
  assert.deepEqual(pages, ['p1']);
});

test('a guest can create and return capabilities without importing anything', options, async () => {
  // The guest gets ref() as an endowment; ref holds no authority.
  const guest = new Compartment({ globals: harden({ ref }), __options__: true });
  const counter = guest.evaluate(`
    let n = 0;
    ref({ inc: () => ++n });
  `);
  assert.ok(isRef(counter));
  assert.equal(await counter.inc(), 1);
  assert.equal(await counter.inc(), 2);
  assert.throws(() => guest.evaluate(`ref('ocapn://a.b/s/AAAA')`), /no network authority/);
});

test('hostile data from a guest is refused without running its code in our turn', options, async () => {
  const echo = ref({ echo: x => x });
  const guest = new Compartment({ __options__: true });
  const trap = guest.evaluate(`({ get secret() { globalThis.ran = true; return 1; } })`);
  assert.throws(() => echo.echo(trap), /data properties/);
  assert.equal(guest.globalThis.ran, undefined);
});
