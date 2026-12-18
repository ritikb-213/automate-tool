import fs from 'node:fs';
import path from 'node:path';
import { writeFileAtomic } from './store.js';

const DEFAULTS = { claudeConnected: false, autoCheck: false, autoAnalyze: false, autonomous: true, aiMode: 'login', platforms: {} };

/** Small settings file in the private data folder. */
export function createSettings(dataDir) {
  const file = path.join(dataDir, 'settings.json');
  const read = () => {
    // An older version saved an upload token; it is dropped.
    const { gyazoToken, ...saved } = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
    return { ...DEFAULTS, ...saved };
  };
  return {
    read,
    update(changes) {
      const next = { ...read(), ...changes };
      writeFileAtomic(file, JSON.stringify(next, null, 2));
      return next;
    },
  };
}
