// Refs: the whole of the proxy and marshalling layer.
//
// This module holds no network authority. It turns Endo references (presences
// and promises) into chainable proxies, and turns ordinary JavaScript objects
// and functions into Endo remotables. Every message is sent with the
// HandledPromise operations that Endo's `E` is sugar for, so pipelining,
// ordering and handoffs are Endo's, not emulated here. (Calling them directly
// rather than through `E` also keeps methods named `name` and `length`
// callable, which E's own proxy cannot express once hardened.)
import './prelude.js';
import { HandledPromise } from '@endo/eventual-send';
import { Far, passStyleOf } from '@endo/pass-style';
import harden from '@endo/harden';

/** proxy -> () => the Endo presence or promise it stands for */
const targets = new WeakMap();
/** Endo presence or promise -> its one proxy */
const proxies = new WeakMap();
/** local object or function -> the remotable that exports it */
const exported = new WeakMap();
/** local promise -> the promise for its encoded settlement */
const encodedPromises = new WeakMap();

/** member proxies: `r.name`, a method of r or a field of the record r promises */
const memberProxies = new WeakSet();

const RESERVED = new Set(['then', 'catch', 'finally']);
const isObject = x => Object(x) === x;
const isPromise = x => x instanceof Promise;
const styleOf = x => {
  try {
    return passStyleOf(x);
  } catch {
    return undefined;
  }
};
const describe = x =>
  typeof x === 'function'
    ? `function ${x.name || '(anonymous)'}`
    : Object.prototype.toString.call(x);

/** True if `x` is a ref made by this module. */
export const isRef = x => isObject(x) && targets.has(x);

// ---------------------------------------------------------------- outbound

const encodePromise = p => {
  let q = encodedPromises.get(p);
  if (!q) {
    q = HandledPromise.resolve(p).then(toPassable);
    // The recipient is the one who handles a rejection. Endo subscribes a
    // few turns from now; until then this promise must not look unhandled.
    q.catch(() => {});
    encodedPromises.set(p, q);
  }
  return q;
};

const encode = (x, path) => {
  if (!isObject(x)) return x;
  if (targets.has(x)) {
    const target = targets.get(x)();
    // A promise is passed as a local promise that follows it, never as the
    // Endo promise itself. If that promise is an unresolved answer from one
    // peer and the recipient is another, @endo/ocapn 1.1.1 tries to hand it
    // off as a gift, the host refuses ("Gift must be remotable") and the
    // recipient waits forever. A follower is handed off only once it has
    // resolved to an object, which works. See DESIGN.md and
    // https://github.com/endojs/endo/issues/3398
    return isPromise(target) ? encodePromise(target) : target;
  }
  if (typeof x === 'function') return exportCapability(x);
  if (isPromise(x)) return encodePromise(x);
  const proto = Object.getPrototypeOf(x);
  const isArray = Array.isArray(x);
  if (isArray || proto === Object.prototype || proto === null) {
    if (path.has(x)) throw TypeError('Cannot pass cyclic data');
    path.add(x);
    try {
      const copy = isArray ? [] : {};
      const descs = Object.getOwnPropertyDescriptors(x);
      if (isArray) delete descs.length;
      const keys = Reflect.ownKeys(descs);
      if (isArray && keys.some((key, i) => key !== String(i))) {
        throw TypeError('Cannot pass a sparse array or an array with extra properties');
      }
      for (const key of keys) {
        const desc = descs[key];
        if (typeof key !== 'string' || !('value' in desc) || !desc.enumerable) {
          throw TypeError(
            `Cannot pass property ${String(key)}: only enumerable string-keyed data properties are copied`,
          );
        }
        Object.defineProperty(copy, key, {
          value: encode(desc.value, path),
          enumerable: true,
          writable: true,
          configurable: true,
        });
      }
      return copy;
    } finally {
      path.delete(x);
    }
  }
  // Errors, and values some other Endo code already made passable (Far
  // objects, tagged values, byte arrays) pass through untouched. Everything
  // else is refused without being frozen or otherwise modified.
  if (x instanceof Error || styleOf(x) !== undefined) return x;
  if (ArrayBuffer.isView(x) || /^\[object (Shared)?ArrayBuffer\]$/.test(describe(x))) {
    throw TypeError(`Cannot pass ${describe(x)}: binary data is not supported yet`);
  }
  throw TypeError(
    `Cannot pass ${describe(x)} by copy. Wrap it with ref() to pass it by reference.`,
  );
};

/**
 * Convert a JavaScript value to an Endo passable, or throw. Never returns a
 * value Endo would fail to serialize, because Endo reports that failure only
 * in the sender's log and leaves the remote caller waiting forever.
 */
const toPassable = x => {
  const passable = harden(encode(x, new Set()));
  try {
    passStyleOf(passable);
  } catch (cause) {
    throw TypeError(`Cannot pass ${describe(x)}: ${cause.message}`, { cause });
  }
  return passable;
};

const toPassableResult = x =>
  isObject(x) && !targets.has(x) && typeof x.then === 'function' && !isPromise(x)
    ? encodePromise(Promise.resolve(x))
    : toPassable(x);

const methodsOf = object => {
  const methods = {};
  for (
    let o = object;
    o !== null && o !== Object.prototype && o !== Function.prototype;
    o = Object.getPrototypeOf(o)
  ) {
    const descs = Object.getOwnPropertyDescriptors(o);
    for (const key of Object.keys(descs)) {
      const fn = descs[key].value;
      if (
        typeof fn !== 'function' ||
        key === 'constructor' ||
        key === 'then' ||
        Object.hasOwn(methods, key)
      ) {
        continue;
      }
      methods[key] = (...args) =>
        toPassableResult(Reflect.apply(fn, object, args.map(fromPassable)));
    }
  }
  return methods;
};

const exportCapability = x => {
  let remotable = exported.get(x);
  if (!remotable) {
    if (typeof x === 'function') {
      remotable = Far(x.name || 'function', (...args) =>
        toPassableResult(Reflect.apply(x, undefined, args.map(fromPassable))),
      );
    } else {
      const tag = x[Symbol.toStringTag] || x.constructor?.name || 'Object';
      remotable = Far(String(tag), methodsOf(x));
    }
    exported.set(x, remotable);
  }
  return remotable;
};

// ----------------------------------------------------------------- inbound

const fromPassable = x => {
  switch (styleOf(x)) {
    case 'remotable':
    case 'promise':
      return wrap(x);
    case 'copyArray':
      return Object.freeze(x.map(fromPassable));
    case 'copyRecord':
      return Object.freeze(
        Object.fromEntries(Object.entries(x).map(([k, v]) => [k, fromPassable(v)])),
      );
    default:
      return x;
  }
};

const inert = {
  has: () => false,
  ownKeys: () => [],
  getOwnPropertyDescriptor: () => undefined,
  set: () => false,
  defineProperty: () => false,
  deleteProperty: () => false,
};
const describeRef = () => '[object Ref]';
// A callable proxy target with no own properties, so the traps above stay
// truthful even after someone freezes or hardens the proxy.
const blank = () => {
  const f = () => {};
  delete f.name;
  delete f.length;
  return f;
};

const wrap = target => {
  const cached = proxies.get(target);
  if (cached) return cached;
  const pending = isPromise(target);
  let settlement;
  const promiseMethod = key => {
    settlement ||= HandledPromise.resolve(target).then(fromPassable);
    return settlement[key].bind(settlement);
  };
  const members = new Map();
  const member = key => {
    let m = members.get(key);
    if (m) return m;
    let field;
    // A field of a promised record or array: OCapN op:get / op:index.
    const getField = () => (field ||= HandledPromise.get(target, key));
    m = new Proxy(blank(), {
      ...inert,
      apply: (_t, _this, args) =>
        wrap(HandledPromise.applyMethod(target, key, args.map(toPassable))),
      get: (_t, k) => {
        if (k === Symbol.toPrimitive) return describeRef;
        if (typeof k !== 'string') return undefined;
        if (!pending && RESERVED.has(k)) return undefined;
        return Reflect.get(wrap(getField()), k);
      },
    });
    targets.set(m, getField);
    memberProxies.add(m);
    members.set(key, m);
    return m;
  };
  const proxy = new Proxy(blank(), {
    ...inert,
    apply: (_t, _this, args) =>
      wrap(HandledPromise.applyFunction(target, args.map(toPassable))),
    get: (_t, key) => {
      if (key === Symbol.toStringTag) return 'Ref';
      if (key === Symbol.toPrimitive) return describeRef;
      if (typeof key !== 'string') return undefined;
      if (RESERVED.has(key)) return pending ? promiseMethod(key) : undefined;
      return member(key);
    },
  });
  targets.set(proxy, () => target);
  proxies.set(target, proxy);
  return proxy;
};

// ------------------------------------------------------------------ public

/**
 * Make a ref: a capability you can call like an ordinary object.
 *
 * - `ref(object)` exports the object's methods (own and inherited) as a
 *   capability. Non-function properties stay private.
 * - `ref(fn)` exports a callable capability.
 * - `ref(promise)` is a ref to whatever the promise resolves to; messages
 *   sent to it are queued or pipelined.
 * - `ref(endoRemotable)` adopts a `Far` object or remote presence.
 * - `ref(aRef)` returns it unchanged.
 * - `ref(r.field)` is a ref to that field of the record `r` promises, so
 *   `ref(r.field)(...)` calls a function held in a record without waiting
 *   for the record, where `r.field(...)` would send the method `field` to `r`.
 */
export const ref = x => {
  if (isObject(x)) {
    // `r.name` alone is ambiguous; ref(r.name) settles it as the field.
    if (memberProxies.has(x)) return wrap(targets.get(x)());
    if (targets.has(x)) return x;
    if (isPromise(x) || typeof x.then === 'function') {
      return wrap(encodePromise(isPromise(x) ? x : Promise.resolve(x)));
    }
    if (styleOf(x) === 'remotable') return wrap(x);
    return wrap(exportCapability(x));
  }
  if (typeof x === 'string') {
    throw TypeError(
      'ref() holds no network authority and cannot redeem a URI; use peer.ref(uri)',
    );
  }
  throw TypeError(`Cannot make a ref from ${describe(x)}`);
};

/**
 * Send messages without asking for a reply: `sendOnly(cap).method(...args)`
 * or `sendOnly(fn)(...args)`. Returns undefined; delivery failures and
 * results are not reported.
 */
export const sendOnly = x => {
  const target = unwrap(ref(x));
  return new Proxy(blank(), {
    ...inert,
    apply: (_t, _this, args) =>
      HandledPromise.applyFunctionSendOnly(target, args.map(toPassable)),
    get: (_t, key) =>
      typeof key !== 'string' || key === 'then'
        ? undefined
        : (...args) =>
            HandledPromise.applyMethodSendOnly(target, key, args.map(toPassable)),
  });
};

/**
 * The Endo presence or promise behind a ref, for use with `E()` and other
 * Endo APIs. `ref(unwrap(r)) === r`.
 */
export const unwrap = r => {
  if (!isRef(r)) throw TypeError(`Expected a ref, got ${describe(r)}`);
  return targets.get(r)();
};

export { toPassable, fromPassable };
