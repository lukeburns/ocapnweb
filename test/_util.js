import { makePeer } from '../src/peer.js';
import { tcpTesting } from '../src/netlayers/tcp-testing.js';
import { websocket } from '../src/netlayers/websocket.js';

export const transports = { tcp: tcpTesting, websocket };

/** Wrap a netlayer factory so the test can count frames arriving at the peer. */
export const counted = makeNetlayer => {
  const stats = { framesIn: 0 };
  const factory = (handlers, logger) =>
    makeNetlayer(
      {
        ...handlers,
        handleMessageData: (connection, data) => {
          stats.framesIn += 1;
          return handlers.handleMessageData(connection, data);
        },
      },
      logger,
    );
  return { factory, stats };
};

/** Make peers that are closed when the test ends. */
export const makePeers = async (t, count, net = tcpTesting, options) => {
  const peers = [];
  for (let i = 0; i < count; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    peers.push(await makePeer(net(options)));
  }
  t.after(() => peers.forEach(p => p.close()));
  return peers;
};

export const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

export const gate = () => {
  let open;
  const promise = new Promise(resolve => { open = resolve; });
  return { promise, open };
};

export const within = (promise, ms, label = 'operation') =>
  Promise.race([
    promise,
    delay(ms).then(() => { throw Error(`${label} timed out after ${ms}ms`); }),
  ]);
