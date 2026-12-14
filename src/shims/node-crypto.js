// Browser stand-in for the one thing @endo/ocapn takes from `node:crypto`.
// Alias `node:crypto` to this file in your bundler, for example:
//   esbuild --alias:node:crypto=ocap-proxy/shims/node-crypto
export const randomBytes = length => crypto.getRandomValues(new Uint8Array(length));
export default { randomBytes };
