# ocap-proxy (experimental 0.1 alpha candidate)

A small JavaScript facade for eventual sends. This is not an OCapN implementation. The trusted host supplies Endo primitives and sturdyref registration/redemption hooks.

```js
import '@endo/init';
import { E } from '@endo/eventual-send';
import { Far, passStyleOf } from '@endo/marshal';
import { makeInterface } from 'ocap-proxy';
const {ref, publish, sendOnly} = makeInterface({
  E, Far, passStyleOf, harden: globalThis.harden,
  redeem: uri => myClient.redeem(uri), // application-supplied adapter
  publish: object => myRegistry.register(object)
});
const notebook = ref({read: () => 'hello'});
console.log(await notebook.read());
```

The adapter calls above are illustrative, not verified Endo OCapN APIs. Local calls do not require registry hooks. `ref` accepts a method-only record, callable, existing remotable, promise or `ocapn:` URI. `publish` requires a resolved remotable. `sendOnly` delegates to Endo rather than discarding a reply promise.

Records and arrays copy recursively; functions export implicitly (disable with `implicit:false`). Explicit object capabilities retain their method receiver. Embedded functions do not retain a record receiver. Accessors and cyclic copy data are rejected. `then` is reserved. Property reads are experimental and require backend support. Do not use as a security boundary: proxies and adapters are trusted, and arbitrary inputs are not hardened against malicious JS proxies. Cross-interface proxy transfer, exotic pass styles, symbol methods, and full promise marshalling are not validated. The public facade is not a claim of semantic equivalence to every Endo operation.

## Tests

`npm test` runs 17 local mock tests. They do not demonstrate network behavior. To try real Endo locally:

```sh
npm install --no-save @endo/init @endo/eventual-send @endo/marshal
npm run test:endo
```

GitHub Actions runs both suites. Real Endo tests were authored but could not run in the offline build environment. Before publishing: verify SES and real Endo tests, pin tested dependencies, implement a concrete OCapN adapter, exercise three-vat handoff and restart redemption, audit proxy and marshalling semantics, choose package name and license, and remove `private:true`. No npm publication or GitHub repository creation has been performed.
