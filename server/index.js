import spawn from 'cross-spawn';
import { loadConfig } from './config.js';
import { createApp } from './app.js';

const config = loadConfig();
const { app, companionCode } = createApp(config);
const url = `http://127.0.0.1:${config.port}`;

app.listen(config.port, '127.0.0.1', () => {
  console.log(`TaskFixer is running at ${url}`);
  console.log(`Backups: ${config.backupDir}`);
  console.log(`History: ${config.dataDir}`);
  if (companionCode) {
    console.log(`Hosted UI: ${config.webOrigin}`);
    console.log(`One-time pairing code (expires in 15 minutes): ${companionCode}`);
  } else {
    console.log('Hosted UI pairing is disabled. Set TASKFIXER_WEB_ORIGIN in .env to your exact Vercel origin.');
  }
  if (process.argv.includes('--open')) {
    const [command, args] = process.platform === 'win32' ? ['explorer.exe', [url]] : [process.platform === 'darwin' ? 'open' : 'xdg-open', [url]];
    spawn(command, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
  }
}).on('error', (err) => {
  console.error(err.code === 'EADDRINUSE' ? `TaskFixer is already running. Open ${url}, or close the other window first.` : err.message);
  process.exit(1);
});
