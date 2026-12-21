import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Accounts and platform sign-ins live in the data folder. On a cloud server that folder is wiped on every
 * restart or deploy unless it sits on a persistent disk, so this tells the two cases apart.
 */
export function checkStorage(dataDir, { hosted = false, external = false } = {}) {
  fs.mkdirSync(dataDir, { recursive: true });
  const marker = path.join(dataDir, '.storage-id');
  let firstBoot = false;
  if (!fs.existsSync(marker)) {
    firstBoot = true;
    fs.writeFileSync(marker, JSON.stringify({ id: crypto.randomBytes(8).toString('hex'), created: new Date().toISOString() }), { mode: 0o600 });
  }
  let persistent = null;
  if (hosted && process.platform !== 'win32') {
    try {
      // A mounted disk is a different device from the container's own filesystem.
      persistent = fs.statSync(dataDir).dev !== fs.statSync('/').dev;
    } catch { persistent = null; }
  }
  if (external) persistent = true;
  const warning = hosted && persistent === false
    ? 'This server is not saving data on a persistent disk, so accounts and platform sign-ins are erased whenever it restarts or redeploys. Either set DATABASE_URL to a PostgreSQL database (free ones work), or attach a disk (Render: Disks, mount path /data) and set TASKFIXER_DATA_DIR=/data/state.'
    : '';
  return { persistent, warning, firstBoot, dataDir };
}
