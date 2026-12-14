// Runs inside the browser: the public `ocapnweb/websocket` entry, which a
// browser bundle resolves to the dial-only netlayer.
import { ref } from 'ocapnweb';
import { makePeer } from 'ocapnweb/peer';
import { websocket } from 'ocapnweb/websocket';

const run = async () => {
  const uri = new URLSearchParams(location.search).get('uri');
  const report = {};
  try {
    websocket({ port: 8080 });
  } catch (error) {
    report.listening = error.message;
  }
  const peer = await makePeer(websocket());
  const service = peer.ref(uri);
  report.pipelined = await service.open().read();
  report.calledBack = await service.call(ref({ run: () => 'from the page' }));
  peer.close();
  return report;
};

run().then(
  report => { window.report = report; },
  error => { window.report = { failed: String((error && error.stack) || error) }; },
);
