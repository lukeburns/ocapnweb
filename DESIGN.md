# Design notes

What was decided, why, and what is still open. Written against
`@endo/ocapn` 1.1.1 (Endo commit 507e876 was read alongside it).

## Decisions

### The proxy sends; Endo delivers

A ref is a `Proxy` whose traps call `HandledPromise.applyMethod`,
`applyFunction`, `get` and their send-only forms: the operations Endo's `E`
is sugar for. There is no forwarding object, queue or session logic here.
Pipelining, message order, handoffs and garbage collection are whatever Endo
does.

`E` itself is not used for sending because its proxy target is a function,
and once hardened, `E(x).name(...)` and `E(x).length(...)` fail a proxy
invariant. Calling `HandledPromise` directly avoids that and one proxy per
call.

### Network authority is an object

The first sketch had module-level `ref(uri)` and `publish(cap)`. A module
function that can dial any address is ambient authority, so those two live on
a peer made by `makePeer(netlayer)`. The module-level `ref` refuses strings.
`peer.ref` accepts everything `ref` does, so the three-operation interface
is still available by destructuring a peer.

### One marshalling rule

Functions and refs go by reference. Plain objects and arrays (prototype
`Object.prototype`, `null` or an array) are copied. Errors and values that
are already Endo passables go through unchanged. Everything else throws.

Considered and rejected:

- *Class instances as capabilities automatically* (Cap'n Web's `RpcTarget`
  rule). It needs a marker base class or a guess. `ref(instance)` is explicit
  and works for any object.
- *A plain object whose values are all functions becomes an object
  capability.* It reads well in the common case and changes meaning when
  someone adds a data field.
- *Falling back from "call method m" to "get field m, then call it"* when the
  target turns out to be a record. It would have to recognise a remote error
  after the fact and send again. `ref(r.field)` states the second meaning
  instead.

Copies are made eagerly and the caller's objects are never frozen. Accessors
are refused rather than read, so passing an object cannot run its getters.

### `ref(object)` exports methods, fixed at that moment

Own and inherited function-valued properties with string names, except
`constructor` and `then`. Other properties are private state; methods are
called with the original object as `this`. The set is read once, so adding a
method to the object later does not widen what holders can do.

Functions inside copied records are called with `this` undefined.

### `then`, `catch`, `finally` are reserved

A settled ref has no `then`, so it survives `await` and `async` returns. A
promise ref implements all three locally. None is ever sent. The escape hatch
is `E(unwrap(ref))`.

A property read on a ref (`r.name`) sends nothing. It is a member that can be
called (method send), read further or awaited (OCapN `op:get` / `op:index`,
valid on promised records and arrays), or passed to `ref()`.

### Settled refs have stable identity

One capability is one settled ref in a vat, however it arrives: as a result,
as an argument, from two calls to the same method, or by handoff from a third
party. Consumers may rely on `===` and may key a `WeakMap` on a settled ref.
One consumer does both: it tells "same offer" from "replaced offer"
by comparing the results of two calls.

This rests on Endo giving one presence per imported object and on a
`WeakMap` from presence to proxy here. It holds for as long as the holder
keeps the ref. A ref that was dropped and collected, then received again, is
a new value that nothing can compare with the old one. Promise refs do not
have this property: each call returns a new one.

Tested in `test/network.test.js` ("capabilities as results and arguments keep
their identity") and `test/handoff.test.js` ("handed-off capabilities keep
their identity").

### Promises are followed, not forwarded

When a promise ref is an argument, the recipient is given a new local promise
that settles when the original does, not Endo's promise itself.

Reason: if the original is an unresolved answer from peer X and the recipient
is peer Y, `@endo/ocapn` 1.1.1 treats it as a third-party handoff, X's
`deposit-gift` rejects it ("Gift must be remotable"), the error is only
logged at the sender, and Y's promise never settles. Whether this happens
depends on connection timing. `test/handoff.test.js` ("an unresolved answer
from one peer can be passed to another") fails without the follower.
Reported as [endojs/endo#3398](https://github.com/endojs/endo/issues/3398).

The follower is hosted by the sender. If the sender's session ends before
the promise resolves and the resolution reaches the recipient, the
recipient's promise is broken ("Session disconnected"); after that point the
recipient holds a direct reference and the sender is no longer involved.

Cost: when the recipient is X itself, X could have used its own answer
directly; instead the value travels to the sender and back. Calls are still
all sent at once. The package cannot tell the two cases apart without Endo's
internal grant tracker.

### Unpassable results reject

With plain Endo, a method that returns a `Date` leaves the remote caller
waiting forever: serialization fails at the exporter and nothing is sent.
Every argument and result is checked with `passStyleOf` before Endo sees it,
and a failure becomes a `TypeError` at the call site or a rejection.

### No lockdown on import

Endo's modules need SES globals when they load. The package installs them
and leaves `lockdown()` to the application, because freezing the realm is not
a library's choice and breaks some other libraries. Tests run both ways.

### Netlayers are Endo's factories

`makePeer` takes functions of the shape `client.registerNetlayer` takes. The
`websocket` and `tcp-testing` exports only rename options.

In a browser bundle, `ocapnweb/websocket` resolves (through the `browser`
export condition) to a wrapper around `ocapnweb-websocket-client`, a
dial-only port of Endo's netlayer. That code carries Endo's Apache-2.0
license, so it is a dependency in its own package and this one stays 0BSD
throughout. One name for both environments was chosen over a second import
because the caller's intent is the same; the browser version refuses
listening options instead of ignoring them. This repository's other browser
tests use a test-only netlayer of its own (`test/fixtures/plain-websocket.js`).

### URIs follow the OCapN Locators draft

`ocapn://<designator>.<transport>/s/<base64url swissnum>?<hints>`. Endo's
client has no URI parser or formatter in its public interface, so `uri.js`
supplies one. Not checked against another implementation.

## Open questions

1. **Third-party promises.** Can the follower go? It can if Endo accepts
   promises as gifts ([endojs/endo#3398](https://github.com/endojs/endo/issues/3398)).
   Same-peer promise arguments would then cost nothing extra, and the sender
   could leave before the promise resolves; neither has been tested here.
   The fix is needed on the peer that hosts the capability, so dropping the
   follower would break handoffs from peers still on an older Endo.
2. **Stable identity.** A WebSocket peer cannot keep its key across restarts
   with Endo's netlayer. Options: an upstream option to supply the key pair,
   or a listening netlayer in this package.
3. **Binary data.** `Uint8Array` and `ArrayBuffer` are refused. Endo has a
   byte-array pass style tied to immutable ArrayBuffers; what a caller should
   write is undecided.
4. **Errors.** Only the message crosses. Should the facade carry `name` in
   the message, or wait for the specification?
5. **Disconnection.** There is no event. Is rejection of calls enough, or
   does a peer need `onDisconnect(ref, fn)`?
6. **`Object.prototype` methods on exported objects.** Endo dispatches
   `toString`, `valueOf` and the rest on any remotable. Harmless so far as
   was found, but not what the exporter wrote.
7. **A third delivery mode.** A consumer asked for unordered, lossy sends
   with data-only arguments, over a datagram channel. OCapN has no such
   operation.
8. **Dependence on Endo internals.** The peer owns the swissnum table that
   `makeClient` accepts, and the test netlayer assumes Endo's location id is
   the locator URI that `formatUri` produces. Both are reasons for the exact
   version pin.
9. **Typed arguments.** The declarations accept a promise wherever a value is
   expected, which is right at run time but lets some mistakes through.

## What the tests cover

All against real `@endo/ocapn` clients; no mocks.

| Area | Where |
| --- | --- |
| Marshalling, identity, reserved names, errors, send-only, in one vat | `test/local.test.js` |
| The same across TCP and WebSocket; pipelining shown by counting frames while a result is withheld | `test/network.test.js` |
| Handoffs among three peers, promised capabilities, introducer closed | `test/handoff.test.js` |
| Three OS processes with the introducer killed; a URI across sessions and a host restart | `test/process.test.js` |
| Attenuation, revocation, unpublish, no authority gained after export | `test/authority.test.js` |
| Confinement in a `Compartment` (lockdown run only) | `test/ses.test.js` |
| Headless Chromium, with and without lockdown, over a test-only netlayer | `test/browser.test.js` |
| The examples, including Cap'n Web's | `test/examples.test.js` |
