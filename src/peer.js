// A peer is the object that holds network authority: it can listen, dial,
// publish capabilities under sturdyref URIs and redeem URIs into refs.
// Nothing here is ambient: code that is not handed the peer cannot reach the
// network through this package.
import './prelude.js';
import { E } from '@endo/eventual-send';
import { passStyleOf } from '@endo/pass-style';
import { makeClient, swissnumFromBytes } from '@endo/ocapn';
import { ref, toPassable } from './index.js';
import { formatUri, parseUri } from './uri.js';

const quiet = Object.freeze({ log() {}, info() {}, error() {} });
const ascii = new TextEncoder();
const randomSwiss = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
};

/**
 * @param {Function | Function[]} netlayers One or more Endo netlayer
 *   factories, `(handlers, logger) => netlayer`, such as those returned by
 *   `ocap-proxy/websocket`.
 * @param {object} [options]
 * @param {{log: Function, info: Function, error: Function}} [options.logger]
 *   Receives Endo's diagnostics. Silent by default.
 */
export const makePeer = async (netlayers, { logger = quiet } = {}) => {
  // Endo keeps its sturdyref registry in this map; holding it lets us revoke.
  const swissnumTable = new Map();
  const client = makeClient({ swissnumTable, logger });
  const locations = [];
  for (const makeNetlayer of [netlayers].flat()) {
    // eslint-disable-next-line no-await-in-loop
    const netlayer = await client.registerNetlayer(makeNetlayer);
    locations.push(netlayer.location);
  }
  if (!locations.length) throw TypeError('makePeer requires a netlayer');
  const published = new WeakMap();

  /**
   * Publish a capability and return its sturdyref URI. Anyone who learns the
   * URI can reach the capability for as long as this peer is running and the
   * publication stands.
   *
   * @param {unknown} capability A ref, function, or promise for one.
   * @param {object} [options]
   * @param {string} [options.name] Swissnum to publish under. Supply a stable,
   *   unguessable secret to keep the same URI across restarts. Random if omitted.
   * @param {string} [options.transport] Which registered netlayer to name in
   *   the URI. Defaults to the first.
   * @returns {Promise<string>}
   */
  const publish = async (capability, { name, transport } = {}) => {
    const remotable = await E.resolve(toPassable(capability));
    if (passStyleOf(remotable) !== 'remotable') {
      throw TypeError('Only capabilities can be published; wrap objects with ref()');
    }
    const location = transport
      ? locations.find(l => l.transport === transport)
      : locations[0];
    if (!location) throw TypeError(`No netlayer for transport ${transport}`);
    let swiss = name ?? published.get(remotable);
    if (swiss === undefined) {
      swiss = randomSwiss();
      published.set(remotable, swiss);
    }
    if (swissnumTable.has(swiss) && swissnumTable.get(swiss) !== remotable) {
      throw Error(`Another capability is already published as ${swiss}`);
    }
    client.registerSturdyRef(swiss, remotable);
    return formatUri(location, ascii.encode(swiss));
  };

  /**
   * Withdraw a publication. Later attempts to redeem the URI fail. References
   * already redeemed keep working: to cut those off, publish a revocable
   * forwarder instead of the capability itself.
   *
   * @param {string} uri
   * @returns {boolean} whether the URI was published here
   */
  const unpublish = uri => {
    const { swissnum } = parseUri(uri);
    return swissnum !== undefined && swissnumTable.delete(new TextDecoder().decode(swissnum));
  };

  /**
   * A ref to anything `ref()` accepts, or to the capability behind a
   * sturdyref URI. Redeeming a URI returns immediately; messages sent to the
   * ref are pipelined behind the connection and the fetch.
   */
  const peerRef = x => {
    if (typeof x !== 'string') return ref(x);
    const { location, swissnum } = parseUri(x);
    if (!swissnum) throw TypeError(`Not a sturdyref URI (no /s/ part): ${x}`);
    const sturdy = client.makeSturdyRef(location, swissnumFromBytes(swissnum));
    return ref(client.enlivenSturdyRef(sturdy));
  };

  /** Close every connection and stop listening. */
  const close = () => client.shutdown();

  return Object.freeze({
    ref: peerRef,
    publish,
    unpublish,
    close,
    /** This peer's locator URIs, one per netlayer. */
    locations: Object.freeze(locations.map(l => formatUri(l))),
    /** The underlying `@endo/ocapn` client. */
    client,
    [Symbol.dispose]: close,
  });
};
