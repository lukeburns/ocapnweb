// A vat in its own OS process. Usage: node vat.js <role> <json options>
// Prints one JSON line when ready; the parent test reads it.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { ref } from '../../src/index.js';
import { makePeer } from '../../src/peer.js';
import { tcpTesting } from '../../src/netlayers/tcp-testing.js';
import { websocket } from '../../src/netlayers/websocket.js';

const [role, json = '{}'] = process.argv.slice(2);
const options = JSON.parse(json);
const net = { tcp: tcpTesting, websocket }[options.transport ?? 'tcp'];
const logger = process.env.OCAP_DEBUG
  ? { log() {}, info() {}, error: (...args) => console.error(`[${role}]`, ...args) }
  : undefined;
const peer = await makePeer(net(options.net), { logger });
const ready = info => console.log(JSON.stringify(info));

const roles = {
  // Hosts a notebook. With `file`, pages persist across restarts; with
  // `name`, so does the URI.
  async carol() {
    const { file, name } = options;
    const pages = file && existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
    const save = () => file && writeFileSync(file, JSON.stringify(pages));
    const notebook = ref({
      write(text) { pages.push(text); save(); },
      read: () => [...pages],
      reader: () => ref({ read: () => [...pages] }),
    });
    ready({ uri: await peer.publish(notebook, { name }), pid: process.pid });
  },
  // Receives shares and lets anyone holding its inbox read the latest one.
  async bob() {
    let latest;
    const inbox = ref({
      share(item) { latest = item; },
      title: () => latest.title,
      readShared: () => latest.reader.read(),
    });
    ready({ uri: await peer.publish(inbox), pid: process.pid });
  },
  // Introduces Bob to a reader on Carol's notebook, then idles until killed.
  async alice() {
    const { carolUri, bobUri } = options;
    await peer.ref(bobUri).share({ title: 'Notebook', reader: peer.ref(carolUri).reader() });
    ready({ shared: true, pid: process.pid });
  },
};
await roles[role]();
