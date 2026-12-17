// Full browser run: a stand-in Claude API, an in-browser folder, connect, chat, approve, undo, disconnect.
import http from 'node:http';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';

const SHOTS = process.env.SHOTS || 'test-results';
const seen = [];

const sse = (res, blocks, stop) => {
  const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  send('message_start', { message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } });
  blocks.forEach((block, index) => {
    if (block.type === 'text') {
      send('content_block_start', { index, content_block: { type: 'text', text: '' } });
      send('content_block_delta', { index, delta: { type: 'text_delta', text: block.text } });
    } else {
      send('content_block_start', { index, content_block: { type: 'tool_use', id: block.id, name: block.name, input: {} } });
      send('content_block_delta', { index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(block.input) } });
    }
    send('content_block_stop', { index });
  });
  send('message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 5 } });
  send('message_stop', {});
  res.end();
};

const fake = http.createServer((req, res) => {
  const json = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  const sentKey = req.headers['x-api-key'] || String(req.headers.authorization || '').replace(/^Bearer /, '');
  if (sentKey !== 'sk-ant-test-key-1234567890abcdef') return json(401, { type: 'error', error: { type: 'authentication_error', message: 'bad key' } });
  if (req.url.startsWith('/v1/models')) return json(200, { data: [], has_more: false });
  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', () => {
    const body = JSON.parse(raw);
    seen.push(body);
    const last = body.messages.at(-1).content;
    const result = last.find((c) => c.type === 'tool_result');
    if (!result) return sse(res, [{ type: 'text', text: 'Let me read it.' }, { type: 'tool_use', id: 't1', name: 'read_file', input: { path: 'src/cart.js' } }], 'tool_use');
    if (result.tool_use_id === 't1') {
      return sse(res, [{ type: 'tool_use', id: 't2', name: 'propose_changes', input: { summary: 'The total subtracts prices instead of adding them.', changes: [{ path: 'src/cart.js', action: 'modify', reason: 'Add the prices', edits: [{ find: 'sum - item.price', replace: 'sum + item.price' }] }] } }], 'tool_use');
    }
    return sse(res, [{ type: 'text', text: 'I prepared a **one line fix**. Please review it.' }], 'end_turn');
  });
});

await new Promise((r) => fake.listen(4555, r));
const nextBin = fileURLToPath(new URL('../node_modules/next/dist/bin/next', import.meta.url));
const server = spawn(process.execPath, [nextBin, 'start', '-p', '4556'], { env: { ...process.env, ANTHROPIC_BASE_URL: 'http://localhost:4555' }, stdio: 'pipe' });
let serverLog = '';
server.stdout.on('data', (d) => { serverLog += d; });
server.stderr.on('data', (d) => { serverLog += d; });

const BASE = 'http://localhost:4556';
let browser;
try {
  for (let i = 0; i < 60; i += 1) {
    if (await fetch(BASE).then((r) => r.ok).catch(() => false)) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  // The API refuses requests that do not come from the site itself.
  assert.equal((await fetch(`${BASE}/api/session`, { method: 'POST', body: '{}' })).status, 403);
  assert.equal((await fetch(`${BASE}/api/chat`, { method: 'POST', body: '{}', headers: { 'x-taskfixer': '1', origin: 'https://evil.example' } })).status, 403);
  assert.equal((await fetch(`${BASE}/api/chat`, { method: 'POST', body: '{}', headers: { 'x-taskfixer': '1' } })).status, 401);

  browser = await chromium.launch({ executablePath: process.env.TASKFIXER_CHROMIUM || undefined });
  const page = await browser.newPage({ viewport: { width: 1366, height: 800 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && !/status of (400|401)/.test(m.text()) && errors.push(m.text()));
  await page.addInitScript(() => {
    // Stand-in for the native folder window, which automated browsers cannot click.
    window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('demo-shop', { create: true });
  });
  await page.goto(BASE);
  await page.evaluate(async () => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('demo-shop', { create: true });
    const write = async (dir, name, text) => { const w = await (await dir.getFileHandle(name, { create: true })).createWritable(); await w.write(text); await w.close(); };
    const src = await root.getDirectoryHandle('src', { create: true });
    await write(root, 'package.json', '{\n  "name": "demo-shop",\n  "dependencies": { "react": "^19" }\n}\n');
    await write(root, '.env', 'SECRET_TOKEN=do-not-send-me\n');
    await write(src, 'cart.js', "import { money } from './format';\r\nexport const total = (items) =>\r\n  items.reduce((sum, item) => sum - item.price, 0);\r\n");
  });
  const disk = () => page.evaluate(async () => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('demo-shop');
    return (await (await (await root.getDirectoryHandle('src')).getFileHandle('cart.js')).getFile()).text();
  });
  const original = await disk();
  await page.getByRole('button', { name: 'Chat', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Overview', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Backups', exact: true }).waitFor();
  assert.ok(await page.getByRole('textbox', { name: 'Message' }).isDisabled(), 'chat is locked until a project folder is selected');
  await page.screenshot({ path: `${SHOTS}/1-workspace.png` });

  await page.locator('header').getByRole('button', { name: 'Choose folder' }).click();
  await page.getByRole('button', { name: 'src' }).click();
  await page.getByRole('button', { name: 'cart.js' }).click();
  await page.getByText('items.reduce').waitFor();
  await page.screenshot({ path: `${SHOTS}/2-file.png` });
  await page.getByRole('button', { name: 'Overview' }).click();
  await page.getByText('Broken import', { exact: true }).waitFor();
  await page.screenshot({ path: `${SHOTS}/3-overview.png` });

  await page.getByRole('button', { name: 'Chat', exact: true }).click();
  assert.ok(await page.getByRole('textbox', { name: 'Message' }).isDisabled(), 'chat is locked until connected');
  await page.screenshot({ path: `${SHOTS}/4-locked.png` });

  await page.locator('header').getByRole('button', { name: 'Connect Claude' }).click();
  await page.getByLabel('API key').fill('sk-ant-wrong-key-1234567890abcdef');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await page.getByText('did not accept this API key').waitFor();
  await page.screenshot({ path: `${SHOTS}/5-connect.png` });
  await page.getByLabel('API key').fill('sk-ant-test-key-1234567890abcdef');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await page.getByText('Claude connected').waitFor({ timeout: 8000 });
  const cookie = (await page.context().cookies(`${BASE}/api/session`)).find((c) => c.name === 'tf_session');
  assert.ok(cookie.httpOnly && cookie.sameSite === 'Strict' && !cookie.value.includes('sk-ant'));
  assert.equal(await page.evaluate(() => document.cookie), '');

  await page.getByRole('textbox', { name: 'Message' }).fill('The cart total is wrong');
  await page.getByRole('button', { name: 'Send' }).click();
  await page.getByText('Waiting for your approval').waitFor();
  await page.getByText('Please review it.').waitFor();
  assert.equal(await disk(), original, 'nothing is written before approval');
  await page.locator('.diff summary').click();
  await page.screenshot({ path: `${SHOTS}/6-proposal.png` });
  const sent = JSON.stringify(seen);
  assert.ok(!sent.includes('do-not-send-me'), 'secrets never leave the browser');
  assert.ok(sent.includes('src/cart.js'));
  const echoed = seen.at(-1).messages.filter((m) => m.role === 'assistant').flatMap((m) => m.content).map((c) => `${c.type}:${Object.keys(c).sort().join(',')}`);
  assert.deepEqual([...new Set(echoed)].sort(), ['text:text,type', 'tool_use:id,input,name,type'], 'replies are sent back without extra fields');

  await page.getByRole('button', { name: 'Apply changes' }).click();
  await page.getByText('Applied to your folder').waitFor();
  assert.equal(await disk(), original.replace('sum - item', 'sum + item'), 'exact change, CRLF kept');
  await page.screenshot({ path: `${SHOTS}/7-applied.png` });

  await page.getByRole('button', { name: 'Backups' }).click();
  await page.getByText('changed: src/cart.js').waitFor();
  const [zip] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download' }).click()]);
  assert.match(zip.suggestedFilename(), /^demo-shop-backup-.*\.zip$/);
  await page.screenshot({ path: `${SHOTS}/8-backups.png` });

  await page.getByRole('button', { name: 'Chat', exact: true }).click();
  await page.getByRole('button', { name: 'Undo this change' }).click();
  await page.getByText('Undone', { exact: true }).waitFor();
  assert.equal(await disk(), original, 'undo restores the file byte for byte');

  // A follow-up message tells Claude what happened, and history survives a reload.
  await page.getByRole('textbox', { name: 'Message' }).fill('Thanks');
  await page.getByRole('button', { name: 'Send' }).click();
  await page.getByText('Please review it.').nth(1).waitFor().catch(() => {});
  await page.waitForTimeout(1000);
  assert.ok(JSON.stringify(seen.at(-1)).includes('applied and then undone'));
  await page.reload();
  await page.getByRole('button', { name: /Reopen/ }).click();
  await page.getByText('The cart total is wrong').waitFor();

  await page.setViewportSize({ width: 390, height: 780 });
  await page.screenshot({ path: `${SHOTS}/9-narrow.png` });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no sideways scrolling on narrow screens');
  await page.getByRole('button', { name: 'Show files' }).click();
  await page.screenshot({ path: `${SHOTS}/10-narrow-files.png` });
  await page.setViewportSize({ width: 1366, height: 800 });

  await page.getByRole('button', { name: 'Disconnect' }).click();
  await page.getByText('Connect Claude to start chatting.').waitFor();
  assert.equal((await page.context().cookies(`${BASE}/api/session`)).length, 0);

  // Browsers without the folder picker (Firefox, Safari) fall back to a read-only folder upload.
  const other = await browser.newPage();
  other.on('pageerror', (e) => errors.push(e.message));
  await other.addInitScript(() => { delete window.showDirectoryPicker; });
  await other.goto(BASE);
  const [chooser] = await Promise.all([other.waitForEvent('filechooser'), other.locator('header').getByRole('button', { name: 'Choose folder' }).click()]);
  await chooser.setFiles(fileURLToPath(new URL('../lib/', import.meta.url)));
  await other.getByText('This browser can only read your folder').waitFor();
  await other.getByRole('button', { name: 'project', exact: true }).waitFor();

  assert.deepEqual(errors, []);
  assert.ok(!serverLog.includes('sk-ant'), 'keys are never logged');
  console.log('E2E passed');
} catch (err) {
  console.error(err, '\n--- server log ---\n', serverLog);
  process.exitCode = 1;
} finally {
  await browser?.close();
  server.kill();
  fake.close();
}
