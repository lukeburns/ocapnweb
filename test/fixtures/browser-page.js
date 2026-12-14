// Runs inside the browser. Bundled by test/browser.test.js; the variant with
// lockdown prepends `import '@endo/init'`.
import { ref, sendOnly } from '../../src/index.js';
import { makePeer } from '../../src/peer.js';
import { websocketClient } from '../../src/netlayers/websocket-client.js';

const run = async () => {
  const uri = new URLSearchParams(location.search).get('uri');
  const peer = await makePeer(websocketClient());
  const service = peer.ref(uri);
  const report = { lockedDown: Object.isFrozen(Object.prototype) };

  report.pipelined = await service.open().read();
  report.record = await service.describe({ title: 'from browser', tags: ['a', 'b'] });
  const seen = [];
  await service.each([1, 2, 3], x => void seen.push(x * 2));
  report.callbacks = seen;
  report.error = await service.fail().catch(e => e.message);

  // Export a capability from the page and let the server call it back later.
  let clicks = 0;
  await service.register(ref({ click: () => ++clicks, title: () => document.title }));
  report.serverCalledBrowser = await service.pokeRegistered();
  report.clicks = clicks;

  sendOnly(service).note('bye');
  report.notes = await service.notes();
  peer.close();
  return report;
};

run().then(
  report => { window.report = report; },
  error => { window.report = { failed: String(error && error.stack || error) }; },
);
