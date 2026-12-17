import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server/app.js';

function startTestServer(dataDir) {
  const { app } = createApp({ dataDir, port: 0, aiModel: 'sonnet-5.5', vscodePath: '' }, {
    provider: { name: 'test', status: async () => ({ installed: true, signedIn: true }) },
    signInBrowser: async () => {},
  });
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, base: `http://127.0.0.1:${port}` });
    });
  });
}

test('remote mode isolates data per user and blocks unauthenticated API requests', async () => {
  const prevHost = process.env.HOST;
  process.env.HOST = '0.0.0.0';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-users-'));
  const { server, base } = await startTestServer(dir);
  try {
    const unauth = await fetch(`${base}/api/state`);
    assert.equal(unauth.status, 401);

    const regA = await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-taskfixer': '1' },
      body: JSON.stringify({ username: 'alice', password: 'password123' }),
    });
    assert.equal(regA.status, 200);
    const cookieA = regA.headers.get('set-cookie').split(';')[0];

    const regB = await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-taskfixer': '1' },
      body: JSON.stringify({ username: 'bob', password: 'password123' }),
    });
    assert.equal(regB.status, 200);
    const cookieB = regB.headers.get('set-cookie').split(';')[0];

    // Alice updates her autonomous setting to false; Bob should still have default true.
    await fetch(`${base}/api/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-taskfixer': '1', Cookie: cookieA },
      body: JSON.stringify({ autonomous: false }),
    });

    const stateA = await (await fetch(`${base}/api/state`, { headers: { Cookie: cookieA } })).json();
    const stateB = await (await fetch(`${base}/api/state`, { headers: { Cookie: cookieB } })).json();
    assert.equal(stateA.settings.autonomous, false);
    assert.equal(stateB.settings.autonomous, true);
  } finally {
    server.close();
    if (prevHost === undefined) delete process.env.HOST;
    else process.env.HOST = prevHost;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
