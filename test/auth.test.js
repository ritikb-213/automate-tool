import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createClaudeAuth } from '../server/ai/claudeAuth.js';

// A stand-in "claude" program: signed in once the flag file exists.
function fakeClaude() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-auth-'));
  const flag = path.join(dir, 'signed-in');
  const command = path.join(dir, 'claude.js');
  fs.writeFileSync(command, `#!/usr/bin/env node
const ok = require('fs').existsSync(${JSON.stringify(flag)});
console.log(JSON.stringify({ loggedIn: ok, authMethod: ok ? 'claude.ai' : 'none', email: 'someone@example.com' }));
process.exit(ok ? 0 : 1);
`, { mode: 0o755 });
  return { command, flag };
}

test('opens sign-in only when needed, once, and stores no account details', async () => {
  const { command, flag } = fakeClaude();
  let opened = 0;
  const auth = createClaudeAuth(command, { pollMs: 50, timeoutMs: 20_000, launch: () => { opened += 1; setTimeout(() => fs.writeFileSync(flag, ''), 200); } });
  assert.deepEqual(await auth.status(), { installed: true, signedIn: false, method: null, email: null, plan: null });
  await Promise.all([auth.ensureSignedIn(), auth.ensureSignedIn()]);
  await auth.ensureSignedIn();
  assert.equal(opened, 1);
  assert.deepEqual(await auth.status(), { installed: true, signedIn: true, method: 'claude.ai', email: 'someone@example.com', plan: null });
});

test('gives up cleanly, and reports a missing program', async () => {
  const { command } = fakeClaude();
  await assert.rejects(createClaudeAuth(command, { pollMs: 20, timeoutMs: 100, launch: () => {} }).ensureSignedIn(), /not completed/);
  await assert.rejects(createClaudeAuth('no-such-program-here', { launch: () => assert.fail() }).ensureSignedIn(), /not found/);
});

test('Claude uses its own folder, ignores other credentials, and passes only a plain email on', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-claude-'));
  const log = path.join(dir, 'log.json');
  const program = path.join(dir, 'claude');
  fs.writeFileSync(program, `#!/usr/bin/env node\nconst fs=require('fs');if(process.argv[3]==='status'){console.log('{"loggedIn":false}')}else{fs.writeFileSync(${JSON.stringify(log)},JSON.stringify({args:process.argv.slice(2),dir:process.env.CLAUDE_CONFIG_DIR,key:process.env.ANTHROPIC_API_KEY||''}))}\n`, { mode: 0o755 });
  process.env.ANTHROPIC_API_KEY = 'someone-elses-key';
  const read = async () => {
    for (let i = 0; i < 200 && !fs.existsSync(log); i += 1) await new Promise((r) => setTimeout(r, 25));
    await new Promise((r) => setTimeout(r, 50));
    const value = JSON.parse(fs.readFileSync(log, 'utf8'));
    fs.rmSync(log);
    return value;
  };
  const auth = createClaudeAuth(program, { configDir: '/private/claude' });
  await auth.signIn('work@example.com');
  assert.deepEqual(await read(), { args: ['auth', 'login', '--email', 'work@example.com'], dir: '/private/claude', key: '' });
  await auth.signIn('x@y.com & calc');
  assert.deepEqual((await read()).args, ['auth', 'login']);
  delete process.env.ANTHROPIC_API_KEY;
});
