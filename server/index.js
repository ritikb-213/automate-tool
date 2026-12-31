import spawn from 'cross-spawn';
import { loadConfig } from './config.js';
import { createApp } from './app.js';
import { checkStorage } from './storage.js';
import { createPersistence } from './persist.js';
import { createProjectPersistence } from './persistProjects.js';

const config = loadConfig();
let persistence = null;
let projects = null;
if (config.hosted && config.databaseUrl) {
  persistence = createPersistence({ url: config.databaseUrl, dataDir: config.dataDir, secret: config.dataEncryptionKey });
  try {
    const { restored, total } = await persistence.restore();
    console.log(`Database: restored ${restored} of ${total} saved state files. Accounts and sign-ins are kept there.`);
    persistence.start();
    try {
      projects = createProjectPersistence({ db: persistence.db, key: persistence.key, projectsDir: config.projectsDir });
      const found = await projects.restore();
      console.log(`Database: restored ${found.restored} project folder(s).`);
      setInterval(projects.flush, 15_000).unref();
    } catch (err) {
      console.error(`Database: project folders are not being saved (${err.message.split('\n')[0]}).`);
      projects = null;
    }
  } catch (err) {
    console.error(`Database: could not reach DATABASE_URL (${err.message.split('\n')[0]}). Continuing without it; data will be lost on restart.`);
    persistence = null;
  }
}
const { app } = createApp(config, persistence ? { externalStorage: true } : {});
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => { Promise.resolve(projects?.flush()).then(() => persistence?.stop()).finally(() => process.exit(0)); });
const url = `http://127.0.0.1:${config.port}`;

const host = process.env.HOST || '127.0.0.1';
app.listen(config.port, host, () => {
  console.log(`TaskFixer is running at ${url}`);
  console.log(`Backups: ${config.backupDir}`);
  console.log(`History: ${config.dataDir}`);
  if (config.hosted) console.log(`Data folder ${config.dataDir}: ${checkStorage(config.dataDir, { hosted: true, external: !!persistence }).persistent === false ? 'NOT on a persistent disk. Accounts and sign-ins will be lost on restart!' : 'persistent.'}`);
  if (config.hosted) console.log(`Hosted mode. AI provider: ${config.aiProvider}. ANTHROPIC_API_KEY: ${config.anthropicApiKey ? 'set' : 'MISSING'}. Invite code: ${config.signupCode ? 'set' : 'not set (anyone can sign up)'}.`);
  if (process.argv.includes('--open')) {
    const [command, args] = process.platform === 'win32' ? ['explorer.exe', [url]] : [process.platform === 'darwin' ? 'open' : 'xdg-open', [url]];
    spawn(command, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
  }
}).on('error', (err) => {
  console.error(err.code === 'EADDRINUSE' ? `TaskFixer is already running. Open ${url}, or close the other window first.` : err.message);
  process.exit(1);
});
