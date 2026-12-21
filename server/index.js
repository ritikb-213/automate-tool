import spawn from 'cross-spawn';
import { loadConfig } from './config.js';
import { createApp } from './app.js';
import { checkStorage } from './storage.js';

const config = loadConfig();
const { app } = createApp(config);
const url = `http://127.0.0.1:${config.port}`;

const host = process.env.HOST || '127.0.0.1';
app.listen(config.port, host, () => {
  console.log(`TaskFixer is running at ${url}`);
  console.log(`Backups: ${config.backupDir}`);
  console.log(`History: ${config.dataDir}`);
  if (config.hosted) console.log(`Data folder ${config.dataDir}: ${checkStorage(config.dataDir, { hosted: true }).persistent === false ? 'NOT on a persistent disk. Accounts and sign-ins will be lost on restart!' : 'persistent.'}`);
  if (config.hosted) console.log(`Hosted mode. AI provider: ${config.aiProvider}. ANTHROPIC_API_KEY: ${config.anthropicApiKey ? 'set' : 'MISSING'}. Invite code: ${config.signupCode ? 'set' : 'not set (anyone can sign up)'}.`);
  if (process.argv.includes('--open')) {
    const [command, args] = process.platform === 'win32' ? ['explorer.exe', [url]] : [process.platform === 'darwin' ? 'open' : 'xdg-open', [url]];
    spawn(command, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
  }
}).on('error', (err) => {
  console.error(err.code === 'EADDRINUSE' ? `TaskFixer is already running. Open ${url}, or close the other window first.` : err.message);
  process.exit(1);
});
