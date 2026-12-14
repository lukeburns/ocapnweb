// Semantics of refs within one vat. No network: every call still goes through
// Endo's E() and pass-style rules, but nothing is serialized.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ref, sendOnly, unwrap, isRef } from '../src/index.js';
import { E } from '@endo/eventual-send';
import { Far } from '@endo/pass-style';
import harden from '@endo/harden';

const echo = ref({ echo: x => x });

test('methods are called asynchronously and return promises for results', async () => {
  let n = 0;
  const counter = ref({ inc: () => ++n });
  const p = counter.inc();
  assert.equal(n, 0, 'not called synchronously');
  assert.equal(await p, 1);
});

test('pipelined chains resolve', async () => {
  const root = ref({ open: () => ref({ child: () => ref({ read: () => 9 }) }) });
  assert.equal(await root.open().child().read(), 9);
});

test('ref(object) keeps its receiver and private state', async () => {
  const counter = ref({ n: 2, inc() { return ++this.n; } });
  assert.equal(await counter.inc(), 3);
  await assert.rejects(async () => counter.n(), /no method "n"/);
});

test('ref(instance) exports inherited methods but not fields', async () => {
  class Base { hello() { return `hello ${this.name}`; } }
  class Named extends Base { #secret = 's'; constructor() { super(); this.name = 'n'; } secretLength() { return this.#secret.length; } }
  const r = ref(new Named());
  assert.equal(await r.hello(), 'hello n');
  assert.equal(await r.secretLength(), 1);
  await assert.rejects(async () => r.name(), /no method/);
});

test('methods are fixed when the ref is made', async () => {
  const target = { a: () => 1 };
  const r = ref(target);
  target.b = () => 2;
  await assert.rejects(async () => r.b(), /no method/);
});

test('ref is idempotent and identity survives a round trip', async () => {
  const target = { read: () => 1 };
  const r = ref(target);
  assert.equal(ref(target), r);
  assert.equal(ref(r), r);
  assert.equal(await echo.echo(r), r);
  assert.equal((await echo.echo({ items: [r] })).items[0], r);
  assert.equal(ref(unwrap(r)), r);
  assert.ok(isRef(r));
  assert.ok(!isRef(target));
});

test('awaiting a settled ref yields itself; refs are not thenable', async () => {
  const r = ref({ read: () => 1 });
  assert.equal(r.then, undefined);
  assert.equal(await r, r);
  assert.equal(await ref(Promise.resolve(r)), r);
  assert.equal(await (async () => r)(), r);
});

test('then, catch and finally are never sent as messages', async () => {
  const seen = [];
  const far = Far('spy', { read: () => 1, catch: () => seen.push('catch'), finally: () => seen.push('finally') });
  const r = ref(far);
  assert.equal(r.catch, undefined);
  assert.equal(r.finally, undefined);
  const p = ref(Promise.resolve(far));
  await p.catch(() => {});
  await p.finally(() => {});
  assert.deepEqual(seen, []);
  // A thenable is a promise, not a capability with a `then` method.
  assert.equal(await ref({ then: resolve => resolve(far) }).read(), 1);
  // The escape hatch reaches reserved names through Endo directly.
  await E(unwrap(r)).catch();
  assert.deepEqual(seen, ['catch']);
});

test('functions are callable capabilities with stable identity', async () => {
  const double = x => x * 2;
  assert.equal(await ref(double)(4), 8);
  const a = await echo.echo(double), b = await echo.echo({ f: double });
  assert.equal(a, b.f);
  assert.equal(a, ref(double));
  assert.equal(await a(5), 10);
});

test('callbacks receive refs and may return them', async () => {
  const service = ref({ withCounter: cb => cb(ref({ get: () => 7 })) });
  assert.equal(await service.withCounter(counter => counter.get()), 7);
  assert.equal(await service.withCounter(counter => counter).get(), 7);
});

test('embedded functions are called without a receiver', async () => {
  const record = await echo.echo({ name: 'x', who() { return this; } });
  assert.equal(record.name, 'x');
  assert.equal(await record.who(), undefined);
});

test('records and arrays are copied recursively and arrive frozen', async () => {
  const original = { title: 'T', tags: ['a', 'b'], nested: { n: 1n, u: undefined, z: null } };
  const copy = await echo.echo(original);
  assert.deepEqual(copy, original);
  assert.notEqual(copy, original);
  assert.ok(Object.isFrozen(copy) && Object.isFrozen(copy.tags));
  assert.ok(!Object.isFrozen(original) && !Object.isFrozen(original.tags), 'caller data is not frozen');
});

test('fields of promised records pipeline', async () => {
  const service = ref({ open: () => ({ reader: ref({ read: () => 5 }), items: [ref({ read: () => 6 })], title: 'T' }) });
  assert.equal(await service.open().reader.read(), 5);
  assert.equal(await service.open().items[0].read(), 6);
  assert.equal(await service.open().title, 'T');
  assert.equal(await echo.echo(service.open().reader).read(), 5);
});

test('unpassable data is refused without being modified', async () => {
  const cyclic = {}; cyclic.self = cyclic;
  let touched = false;
  const cases = [
    [cyclic, /cyclic/],
    [{ get secret() { touched = true; return 1; } }, /data properties/],
    [[1, , 3], /sparse/],
    [Object.assign([1], { extra: 1 }), /extra properties/],
    [new Date(0), /Wrap it with ref/],
    [new Map(), /Wrap it with ref/],
    [new (class Thing {})(), /Wrap it with ref/],
    [{ [Symbol('k')]: 1 }, /data properties/],
    [Symbol('unregistered'), /Cannot pass/],
  ];
  for (const [value, pattern] of cases) {
    assert.throws(() => echo.echo(value), pattern);
    assert.ok(typeof value === 'symbol' || !Object.isFrozen(value));
  }
  assert.equal(touched, false);
});

test('a method that returns unpassable data rejects instead of hanging', async () => {
  const bad = ref({ date: () => new Date(0), later: async () => new Map() });
  await assert.rejects(async () => bad.date(), /Wrap it with ref/);
  await assert.rejects(async () => bad.later(), /Wrap it with ref/);
});

test('__proto__ is copied as data', async () => {
  const copy = await echo.echo(JSON.parse('{"__proto__": {"polluted": true}}'));
  assert.equal(Object.getPrototypeOf(copy), Object.prototype);
  assert.equal({}.polluted, undefined);
});

test('thrown errors and rejections propagate', async () => {
  const service = ref({
    fail() { throw TypeError('sync'); },
    async failLater() { throw Error('async'); },
    child: () => Promise.reject(Error('no child')),
  });
  await assert.rejects(async () => service.fail(), { name: 'TypeError', message: 'sync' });
  await assert.rejects(async () => service.failLater(), /async/);
  await assert.rejects(async () => service.child().read(), /no child/);
  await assert.rejects(async () => ref(Promise.reject(Error('offline'))).read(), /offline/);
  assert.equal(await service.failLater().catch(e => e.message), 'async');
});

test('promises are passed as promises', async () => {
  let resolve;
  const later = new Promise(r => { resolve = r; });
  const service = ref({ plusOne: async p => (await p) + 1, pass: p => p });
  const sum = service.plusOne(later);
  resolve(1);
  assert.equal(await sum, 2);
  assert.equal(await service.pass(Promise.resolve(ref({ read: () => 3 }))).read(), 3);
});

test('sendOnly sends without a reply', async () => {
  const log = [];
  const sink = ref({ note: x => void log.push(x), fail() { throw Error('unseen'); } });
  assert.equal(sendOnly(sink).note('a'), undefined);
  assert.equal(sendOnly(sink).fail(), undefined);
  assert.equal(sendOnly(x => void log.push(x))('b'), undefined);
  await sink.note('c');
  assert.deepEqual(log, ['a', 'b', 'c']);
});

test('refs are inert under inspection and coercion', () => {
  const r = ref({ read: () => 1 });
  assert.equal(String(r), '[object Ref]');
  assert.equal(`${r.read}`, '[object Ref]');
  assert.equal(Object.prototype.toString.call(r), '[object Ref]');
  assert.deepEqual(Object.keys(r), []);
  assert.equal('read' in r, false);
  assert.throws(() => { 'use strict'; r.x = 1; }, TypeError);
  assert.equal(r[Symbol.iterator], undefined);
  assert.equal(r.read, r.read);
});

test('methods named like function properties are callable', async () => {
  const r = ref({ name: () => 'n', length: () => 3, apply: () => 'a', bind: () => 'b' });
  assert.deepEqual([await r.name(), await r.length(), await r.apply(), await r.bind()], ['n', 3, 'a', 'b']);
});

test('refs can be hardened and passed inside hardened data', async () => {
  const r = ref({ read: () => 1 });
  assert.equal(harden(r), r);
  assert.equal(await r.read(), 1);
  assert.equal((await echo.echo(harden({ r }))).r, r);
});

test('ref() refuses values that are not capabilities', () => {
  assert.throws(() => ref('ocapn://x.y/s/abc'), /peer\.ref/);
  assert.throws(() => ref(3), /Cannot make a ref/);
  assert.throws(() => ref(null), /Cannot make a ref/);
});

test('Endo remotables interoperate in both directions', async () => {
  const far = Far('counter', { get: () => 4 });
  assert.equal(await ref(far).get(), 4);
  assert.equal(await E(unwrap(ref({ get: () => 5 }))).get(), 5);
  assert.equal(unwrap(await echo.echo(far)), far);
});
