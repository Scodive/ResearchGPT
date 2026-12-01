import { test } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { startLocalServer } from '../skills/researchgpt/scripts/lib/local-server.mjs';

test('local workbench isolates origin, runs once, retries in place and serves only finished exports', async t => {
  const out = await fs.mkdtemp(path.join(os.tmpdir(), 'researchgpt-ui-test-'));
  let release, received;
  const gate = new Promise(resolve => { release = resolve; });
  let calls = 0;
  const { server, url } = await startLocalServer({ out, port: 0, run: async (dir, options) => {
    received = options;
    if (++calls === 1) { await gate; throw Error('failed: ' + options.api.apiKey); }
    await fs.writeFile(path.join(dir, 'paper.html'), 'finished');
  } });
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await fs.rm(out, {recursive:true,force:true}); });
  const payload = { idea:'a research question', language:'english', provider:'deepseek', apiKey:'private-test-value' };
  const post = (data, origin = url) => fetch(url + '/api/jobs', {
    method:'POST', headers:{ Origin:origin, 'X-ResearchGPT-Client':'workspace', 'Content-Type':'application/json' }, body:JSON.stringify(data)
  });
  async function state() { return (await fetch(url + '/api/current')).json(); }
  const page = await (await fetch(url)).text();
  assert.match(page, /data-local="true"/);
  assert.match(page, /src="local.js"/);
  assert.equal((await post(payload, 'https://foreign.invalid')).status, 403);
  assert.equal((await post({...payload, provider:'arbitrary-provider'})).status, 400);
  assert.equal(await state(), null);
  const first = await post(payload);
  assert.equal(first.status, 202);
  const { id } = await first.json();
  assert.equal((await post(payload)).status, 409);
  assert.equal(received.api.provider, 'deepseek');
  assert.equal(received.api.apiKey, payload.apiKey);
  assert.equal((await fetch(url + '/runs/' + id + '/paper.html')).status, 404);
  release();
  for (let i=0; i<50 && (await state()).status==='running'; i++) await delay(10);
  assert.equal((await state()).status, 'failed');
  assert.doesNotMatch(JSON.stringify(await state()), /private-test-value/);
  const retry = await post({...payload, idea:'', retry:id});
  assert.equal(retry.status, 202);
  assert.equal((await retry.json()).id, id);
  for (let i=0; i<50 && (await state()).status==='running'; i++) await delay(10);
  assert.equal(await (await fetch(url + '/runs/' + id + '/paper.html')).text(), 'finished');
  assert.equal((await fetch(url + '/runs/' + id + '/brief.json')).status, 404);
  assert.equal((await fetch(url + '/example/paper.html')).status, 200);
  const samplePdf = await fetch(url + '/example/paper.pdf');
  assert.equal(samplePdf.headers.get('content-type'), 'application/pdf');
  assert.equal(Buffer.from(await samplePdf.arrayBuffer()).subarray(0, 5).toString(), '%PDF-');
  assert.deepEqual((await fs.readdir(out)).sort(), ['.workbench-current.json', id]);
  const reopened = await startLocalServer({ out, port: 0 });
  try {
    const previous = await (await fetch(reopened.url + '/api/current')).json();
    assert.equal(previous.id, id);
    // The injected adapter wrote a file but never finalized project state. Reopening trusts its checkpoint.
    assert.equal(previous.status, 'failed');
  } finally {
    reopened.server.closeAllConnections();
    await new Promise(resolve => reopened.server.close(resolve));
  }
});
