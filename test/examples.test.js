// Every example runs, and the three versions of each print the same thing
// except where the README says they differ.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = async path => {
  const file = new URL(`../examples/${path}`, import.meta.url).pathname;
  const { stdout } = await promisify(execFile)(process.execPath, [file], { timeout: 30000 });
  return stdout.trim().split('\n');
};

const notebook = [
  'new page: first',
  'new page: second',
  "pages: [ 'first', 'second' ]",
  "reader sees: [ 'first', 'second' ]",
];
for (const flavor of ['ocap-proxy', 'endo', 'capnweb']) {
  test(`examples/notebook/${flavor}.js`, async () => {
    const lines = await run(`notebook/${flavor}.js`);
    assert.deepEqual(lines.slice(0, 4), notebook);
    assert.match(lines[4], /^reader cannot write: .*write/);
  });
}

const firstRead = `Bob reads "Notebook": [ 'carol wrote this' ]`;
for (const flavor of ['ocap-proxy', 'endo']) {
  test(`examples/introduction/${flavor}.js: Bob still reaches Carol after Alice leaves`, async () => {
    assert.deepEqual(await run(`introduction/${flavor}.js`), [
      firstRead,
      "Bob reads after Alice left: [ 'carol wrote this', 'written after Alice left' ]",
    ]);
  });
}
test("examples/introduction/capnweb.js: Bob's reference dies with Alice's session", async () => {
  const lines = await run('introduction/capnweb.js');
  assert.equal(lines[0], firstRead);
  assert.match(lines[1], /^Bob reads after Alice left: FAILED/);
});
