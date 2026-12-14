// `ocapnweb/websocket` in a browser bundle: the same name, dialing only.
// Bundlers pick this file through the "browser" export condition.
import '../prelude.js';
import { websocketClient } from 'ocapnweb-websocket-client';

/**
 * A browser cannot listen, so the listening options of the Node version are
 * refused here rather than ignored.
 */
export const websocket = (options = {}) => {
  const listening = Object.keys(options).filter(key => options[key] !== undefined);
  if (listening.length) {
    throw TypeError(
      `websocket() cannot listen in a browser; remove ${listening.join(', ')}`,
    );
  }
  return websocketClient();
};
