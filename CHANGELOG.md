# Changelog

## 0.1.0 (unreleased)

First release. Replaces the mock-tested alpha prototype.

- `ref`, `sendOnly`, `unwrap`, `isRef` in `ocapnweb`.
- `makePeer` in `ocapnweb/peer`: `ref(uri)`, `publish`, `unpublish`, `close`.
- Netlayers: `ocapnweb/websocket` (listens and dials in Node, dials in
  browsers by way of `ocapnweb-websocket-client`), `ocapnweb/tcp-testing`.
- `ocapnweb/shims/node-crypto` for browser bundles.
- `formatUri`, `parseUri` in `ocapnweb/uri`.
- TypeScript declarations.
- Built on `@endo/ocapn` 1.1.1, pinned.
- Licensed 0BSD.
