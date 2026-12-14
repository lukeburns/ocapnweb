// The library in a real browser: bundled with esbuild, loaded in headless
// Chromium, talking over WebSocket to an Endo peer in this process, using
// the test-only netlayer in fixtures/plain-websocket.js.
// Skipped when no browser is installed (npx playwright-core install chromium).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { ref } from '../src/index.js';
import { makePeer } from '../src/peer.js';
import { listen } from './fixtures/plain-websocket-server.js';
import { websocket } from '../src/netlayers/websocket.js';

const here = new URL('.', import.meta.url).pathname;

const launch = async () => {
  for (const options of [{}, { channel: 'chrome' }]) {
    try {
      // eslint-disable-next-line no-await-in-loop
      return await chromium.launch({ ...options, headless: true });
    } catch {
      // try the next way of finding a browser
    }
  }
  return undefined;
};

const bundle = async ({ lockdown }) => {
  const result = await build({
    stdin: {
      contents: `${lockdown ? `import '../../src/prelude.js'; import '@endo/init';` : ''} import './browser-page.js';`,
      resolveDir: `${here}fixtures`,
    },
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    alias: { 'node:crypto': `${here}../src/shims/node-crypto.js` },
    logLevel: 'silent',
  });
  return result.outputFiles[0].text;
};

const browser = await launch();
const options = { skip: browser ? false : 'no Chromium available' };
test.after(() => browser?.close());

for (const lockdown of [false, true]) {
  test(`browser${lockdown ? ' under SES lockdown' : ''}: redeem, pipeline, callbacks, exported capabilities`, options, async t => {
    const script = await bundle({ lockdown });
    const http = createServer((request, response) => {
      if (request.url.startsWith('/page.js')) {
        response.setHeader('content-type', 'text/javascript').end(script);
      } else {
        response.setHeader('content-type', 'text/html').end('<!doctype html><title>ocap page</title><script type="module" src="/page.js"></script>');
      }
    }).listen(0, '127.0.0.1');
    await once(http, 'listening');
    const peer = await makePeer(listen());
    t.after(() => { http.close(); peer.close(); });

    const notes = [];
    let registered;
    const uri = await peer.publish(ref({
      open: () => ref({ read: () => 42 }),
      describe: record => `${record.title} [${record.tags.join(',')}]`,
      each: async (items, fn) => { for (const item of items) await fn(item); },
      fail() { throw Error('server says no'); },
      register(capability) { registered = capability; },
      pokeRegistered: async () => `${await registered.title()}:${await registered.click()}`,
      note: text => void notes.push(text),
      notes: () => notes,
    }));

    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${http.address().port}/?uri=${encodeURIComponent(uri)}`);
    await page.waitForFunction(() => window.report, undefined, { timeout: 15000 });
    const report = await page.evaluate(() => window.report);
    await page.close();

    assert.deepEqual(errors, []);
    assert.deepEqual(report, {
      lockedDown: lockdown,
      pipelined: 42,
      record: 'from browser [a,b]',
      callbacks: [2, 4, 6],
      error: 'server says no',
      serverCalledBrowser: 'ocap page:1',
      clicks: 1,
      notes: ['bye'],
    });
  });
}

test("browser: 'ocapnweb/websocket' resolves to a dialing netlayer and reaches a Node websocket() peer", options, async t => {
  const result = await build({
    entryPoints: [`${here}fixtures/browser-websocket-page.js`],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser', // selects the "browser" export condition
    alias: { 'node:crypto': `${here}../src/shims/node-crypto.js` },
    logLevel: 'silent',
  });
  const script = result.outputFiles[0].text;
  assert.ok(!script.includes('WebSocketServer'), 'the Node netlayer is not in the browser bundle');
  const http = createServer((request, response) => {
    if (request.url.startsWith('/page.js')) {
      response.setHeader('content-type', 'text/javascript').end(script);
    } else {
      response.setHeader('content-type', 'text/html').end('<!doctype html><script type="module" src="/page.js"></script>');
    }
  }).listen(0, '127.0.0.1');
  await once(http, 'listening');
  const peer = await makePeer(websocket());
  t.after(() => { http.close(); peer.close(); });
  const uri = await peer.publish(ref({
    open: () => ref({ read: () => 42 }),
    call: callback => callback.run(),
  }));

  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${http.address().port}/?uri=${encodeURIComponent(uri)}`);
  await page.waitForFunction(() => window.report, undefined, { timeout: 15000 });
  const report = await page.evaluate(() => window.report);
  await page.close();
  assert.deepEqual(errors, []);
  assert.deepEqual(report, {
    listening: 'websocket() cannot listen in a browser; remove port',
    pipelined: 42,
    calledBack: 'from the page',
  });
});
