// Node.js records async-hook bookkeeping as symbol-keyed own properties on
// promises whenever promise hooks are active (under `node --test`, and with
// some tracing tools). Endo refuses to pass a promise that has own properties
// unless the same keys exist on Promise.prototype, which is how its own
// '@endo/init/debug-async-hooks.js' vouches for them. This does the same,
// in miniature, when the realm has not been locked down yet. It does nothing
// in browsers or once Promise.prototype is frozen.
const hooks = globalThis.process?.getBuiltinModule?.('node:async_hooks');
if (hooks && Object.isExtensible(Promise.prototype)) {
  const fallback = new WeakMap();
  for (const symbol of Object.getOwnPropertySymbols(new hooks.AsyncResource('ocap-proxy'))) {
    if (
      /^(trigger_)?async_id_symbol$/.test(symbol.description) &&
      !Object.hasOwn(Promise.prototype, symbol)
    ) {
      Object.defineProperty(Promise.prototype, symbol, {
        configurable: true,
        enumerable: false,
        get() {
          return fallback.get(this)?.[symbol];
        },
        set(value) {
          // Frozen promises cannot take the property; remember it on the side.
          if (!Reflect.defineProperty(this, symbol, { value })) {
            fallback.set(this, { ...fallback.get(this), [symbol]: value });
          }
        },
      });
    }
  }
}
