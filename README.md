# ocapnweb

Object capabilities as ordinary JavaScript: a thin interface to
[Endo](https://github.com/endojs/endo)'s implementation of
[OCapN](https://ocapn.org).

```js
const { ref } = await makePeer(websocket());

const alice = ref(aliceUri);
const bob = ref(bobUri);

await bob.share({
  title: 'Notebook',
  reader: alice.notebook().reader(),
});
```

Nothing is awaited until the last line. `alice.notebook().reader()` is a
promise for a capability; Bob receives it, and once it resolves Bob talks to
Alice's reader directly, even if the peer that introduced them goes away.

ocapnweb is not a protocol and not an OCapN implementation. Every message is
sent by `@endo/eventual-send` and carried by `@endo/ocapn`. This package adds
the surface: chainable references, and conversion between ordinary JavaScript
values and Endo's passable values.

**Status: 0.1, experimental, not security-reviewed.** `@endo/ocapn` describes
itself as a tentative implementation of a specification that is still moving,
and this package pins it to 1.1.1. Read
[What is not supported](#what-is-not-supported) before relying on it.

## Install

```sh
npm install ocapnweb
```

Node.js 24 or later, or a browser with a bundler (see [Browsers](#browsers)).

## A capability

```js
import { ref } from 'ocapnweb';

const pages = [];
const notebook = ref({
  write(text) { pages.push(text); },
  read() { return [...pages]; },
});

await notebook.write('hello');
console.log(await notebook.read()); // ['hello']
```

`ref(object)` makes a capability from an object's methods. Calls on a ref are
always asynchronous and return promises, whether the object is in this
process or on another machine.

## A network

`ref` and `sendOnly` cannot reach the network. A **peer** can: it listens,
dials, publishes capabilities and redeems URIs. Code that is not given the
peer has no way to get to the network through this package.

```js
import { makePeer } from 'ocapnweb/peer';
import { websocket } from 'ocapnweb/websocket';

const peer = await makePeer(websocket({ port: 8080 }));
const uri = await peer.publish(notebook);
// ocapn://<public key>.websocket/s/<secret>?url=ws%3A%2F%2F127.0.0.1%3A8080
```

Somewhere else:

```js
const peer = await makePeer(websocket());
const notebook = peer.ref(uri);
await notebook.write('from far away');
```

`peer.ref(uri)` returns at once. Calls made on it are sent as soon as the
connection is up, without waiting for earlier results:

```js
// One round trip, three calls.
const text = await peer.ref(uri).open('ideas').reader().read();
```

`peer.ref` also accepts everything `ref` does, so `const { ref, publish } =
peer` gives you the two network operations as plain functions.

## What crosses the wire

| You pass | The other side receives |
| --- | --- |
| a ref, or a promise for one | a ref to the same capability |
| a function | a callable ref |
| a plain object or array | a frozen copy, converted recursively |
| a string, number, bigint, boolean, `undefined`, `null`, registered symbol | the same value |
| an `Error` | an `Error` with the same message |
| a promise | a promise ref, settled when yours is |
| anything else (class instance, `Date`, `Map`, typed array, …) | nothing: the call throws `TypeError` before sending |

The rule for objects is: **functions and refs are passed by reference, plain
data is copied, and everything else must be wrapped in `ref()` or converted
by you.** A plain object is never turned into a capability implicitly, and an
object's methods are fixed when `ref()` is called, so an exported object
cannot gain authority later.

```js
await service.subscribe(event => console.log(event));        // callback
await service.share({ title: 'T', reader: ref({ read }) });  // record holding a capability
```

Results follow the same table. A method that returns something unpassable
rejects for the caller with the same `TypeError`.

## Refs

**Pipelining.** A call returns a promise that is also a ref. Call methods on
it, or read fields from it, before it settles:

```js
const reader = service.open('ideas').reader();   // nothing awaited
const title = await service.describe().title;    // field of a promised record
const first = await service.list().items[0].read();
```

**Identity.** One capability is one ref. A capability that goes out and comes
back, or arrives by two different routes, is `===` to itself. A ref to a
promise is a different value from the ref it settles to, just as a promise is
different from its result: `await` it to get the settled ref.

**Awaiting.** Settled refs are not thenable, so `await ref` returns the ref
and refs can be returned from `async` functions. Promise refs have `then`,
`catch` and `finally`. Those three names are never sent as messages.

**Records are data.** If a method returns `{ inc: () => ++n }`, the caller
gets a record containing a function ref, not an object with a method. After
`const c = await service.counter()`, `c.inc()` works. Without the `await`,
`service.counter().inc()` sends the method `inc` to a record and rejects.
Either return `ref({ inc })`, or say that you mean the field:
`ref(service.counter().inc)()`.

**Send-only.** `sendOnly(cap).method(args)` sends a message and asks for no
reply. It returns `undefined`; results and failures are not reported.

**Calls you do not await.** A call is a promise. If you drop it and it
rejects, the runtime reports an unhandled rejection, as it would for any
promise; Node exits by default. Await it, add `.catch`, or use `sendOnly`.
Promises in the middle of a pipeline (`a.b()` in `await a.b().c()`) need no
handling.

**Endo interop.** `unwrap(aRef)` gives the Endo presence or promise, for use
with `E()`. `ref(presenceOrFar)` goes the other way. Use `E(unwrap(r))` to
call a method named `then`, `catch` or `finally`.

## Attenuation and revocation

These are patterns, not features:

```js
// Attenuate: a new object that forwards only what you choose.
const readOnly = ref({ read: () => notebook.read() });

// Revoke: a forwarder you can switch off.
let live = true;
const revocable = ref({
  read: () => {
    if (!live) throw Error('revoked');
    return notebook.read();
  },
});
```

`peer.unpublish(uri)` stops new redemptions of a URI. It does not cut off
references that were already redeemed; publish a revocable forwarder for that.

## Persistence

A URI is valid while its peer is running and the publication stands. To keep
a URI across restarts, the peer needs the same network identity and must
publish the same capability under the same name each time it starts:

```js
await peer.publish(notebook, { name: secretKeptOnDisk });
```

`name` is the URI's secret: generate it randomly and store it. Storing the
object's state is up to you. See [What is not supported](#what-is-not-supported)
for which netlayers keep their identity.

## Hardened JavaScript

The package works with or without SES lockdown. On import it loads `ses` and
Endo's eventual-send shim, which Endo's modules need, but does not call
`lockdown()`. To run locked down, put this first in your entry module:

```js
import '@endo/init';
```

Under lockdown, a ref can be given to code in a `Compartment` as its only
authority. Without lockdown there is no confinement: any code in the realm
can alter shared prototypes.

If you mix this package with direct Endo imports and do not use
`@endo/init`, import `ocapnweb` first.

## Browsers

The package runs in browsers; the browser test loads it in headless Chromium
with and without lockdown. Two things are needed.

**The same import.** `ocapnweb/websocket` has a browser build, which
bundlers select automatically:

```js
import { makePeer } from 'ocapnweb/peer';
import { websocket } from 'ocapnweb/websocket';

const peer = await makePeer(websocket());
const service = peer.ref(uri); // a URI published by a Node `websocket()` peer
```

A browser cannot listen, so there `websocket()` only dials, and throws if
given `port`, `host` or `url`. The dialing code is the separate package
[`ocapnweb-websocket-client`](https://github.com/lukeburns/ocapnweb-websocket-client),
installed as a dependency. A page can export capabilities (callbacks,
objects) over connections it opened.

Any function of the shape Endo's `client.registerNetlayer` accepts can be
passed to `makePeer` instead, so WebRTC or other transports plug in the same
way.

**A bundler alias.** `@endo/ocapn` imports `randomBytes` from `node:crypto`;
alias that module to the shim provided:

```sh
esbuild app.js --bundle --format=esm --alias:node:crypto=ocapnweb/shims/node-crypto
```

Bundlers that pre-bundle dependencies into separate chunks (Vite's dependency
optimizer) must be told to leave `ses` and the `@endo/*` packages alone, so
that they evaluate in order.

## Compared with Cap'n Web and plain Endo

The [examples](examples/) directory has two programs, each written three
ways, all run by the test suite.

A call chain with a callback, in each:

```js
// ocapnweb
const notebook = peer.ref(uri).open('ideas');
notebook.onPage(text => console.log(text));
notebook.write('first');
console.log(await notebook.read());

// Endo
const notebook = E(client.enlivenSturdyRef(sturdyRef)).open('ideas');
E(notebook).onPage(Far('listener', text => console.log(text)));
E(notebook).write('first');
console.log(await E(notebook).read());

// Cap'n Web
const notebook = newWebSocketRpcSession(url).open('ideas');
notebook.onPage(text => console.log(text));
notebook.write('first');
console.log(await notebook.read());
```

| | ocapnweb | Endo | Cap'n Web |
| --- | --- | --- | --- |
| Call syntax | `a.b().c()` | `E(E(a).b()).c()` | `a.b().c()` |
| Exporting an object | `ref({...})` | `Far('Name', {...})` | `class extends RpcTarget` |
| Passing a callback | a function | `Far('cb', fn)` | a function |
| Passing data | plain values | `harden(...)` first | plain values |
| Parties | any number, direct handoff | any number, direct handoff | two per session; a third party is reached through the introducer |
| References that outlive a connection | sturdyref URIs | sturdyrefs | none |
| Keeping a reference received as an argument | just keep it | just keep it | `dup()` it, and dispose it later |
| Passing a pending promise to a third party | works | recipient hangs (Endo 1.1.1) | forwarded through the introducer |
| Pipelined `map()` over a remote array | no | no | yes |
| Tested under SES lockdown | yes | yes | no |

In `examples/introduction`, Alice introduces Bob to Carol's notebook and
disconnects. With ocapnweb and Endo, Bob keeps reading. With Cap'n Web,
Bob's reference fails, because it was a path through Alice.

## What is not supported

Read these first:

- **No security review.** The tests show that confined code cannot exceed the
  ref it is given. Nobody has attacked the proxy or marshalling code on
  purpose.
- **No confinement without lockdown**, which is the default. Use
  `@endo/init` if you run code you do not trust.
- **No persistent URIs on an authenticated transport.** The WebSocket
  netlayer authenticates peers but changes identity on every start. The TCP
  netlayer keeps its identity but has no authentication or encryption. Until
  one of those changes, URIs that survive a restart are for tests only.
- **`ws://` is not encrypted.** The WebSocket netlayer proves who the peer is
  and nothing more. Put TLS in front (`wss://`, via the `url` option); that
  setup is not tested here.
- **A URI is the capability.** Anyone who reads one from a log, a browser
  history or a query string can use it.

Limits of this package:

- A browser peer cannot be dialed. A capability hosted in a page can be
  handed to a third party only if that party already has a connection with
  the page. Pages were tested as introducer and as recipient, not as host.
- Published capabilities are held until `unpublish`. Whether Endo releases
  other exported objects when holders drop them was not checked; watch memory
  in long-running peers.
- Methods named `then`, `catch` and `finally` cannot be called through a ref.
  Use `E(unwrap(ref))`.
- Symbol-named methods are not exported.
- No notification when a connection drops; pending and later calls reject.
- No reconnection. After a peer restarts, redeem its URI again.
- A promised capability handed to a third party depends on the sender until
  it resolves. If Alice gives Bob `carol.reader()` and disconnects before the
  reader has resolved and reached Bob, Bob's promise rejects with "Session
  disconnected". Once Bob holds the settled ref (`await item.reader`), Alice
  can leave. Passing an already-settled ref has no such window.
- A promise passed as an argument settles by way of the sender, never by a
  shortcut inside the receiver. This costs one round trip in the case where
  the promise was an answer from the receiver itself, and is what makes
  passing pending promises to third parties work at all. See
  [DESIGN.md](DESIGN.md#promises-are-followed-not-forwarded) and
  [endojs/endo#3398](https://github.com/endojs/endo/issues/3398).

Limits of `@endo/ocapn` 1.1.1 that show through:

- Errors arrive with their message only. Name, stack and cause are dropped.
- Binary data is not passable in the configurations tested here.
- Endo's Node WebSocket netlayer makes a new key pair on every start, so its
  URIs do not survive a restart. The test-only TCP netlayer keeps a fixed
  name and port and does; it has no authentication or encryption.
- Methods inherited from `Object.prototype` (`toString`, `valueOf`, …) can be
  called on any exported object by any holder.
- Under `node --test` and other users of Node's promise hooks, Endo refuses
  to pass promises unless a shim is installed. This package installs one when
  it is imported before lockdown. On Node 22, `AsyncLocalStorage` causes the
  same failure and is not shimmed; hence Node 24.
- Not checked here: interoperation with other OCapN implementations (Goblins),
  behavior under load, Windows, and browsers other than Chromium. Tests run
  on macOS and on Linux in CI.

## Tests

```sh
npm test               # without lockdown
npm run test:lockdown  # the same tests, plus confinement tests, under SES lockdown
npm run test:types
```

There are no mocks. Tests use real `@endo/ocapn` clients over real TCP and
WebSocket connections, in one process, across several processes, and in
headless Chromium (`npx playwright-core install chromium`; skipped if absent).

## License

[0BSD](LICENSE): use it for anything, no conditions, no attribution needed.

The packages this one depends on keep their own licenses: Endo, SES and
`ocapnweb-websocket-client` are Apache-2.0, `ws` and the `@noble` libraries
are MIT.

Security reports: see [SECURITY.md](SECURITY.md).
