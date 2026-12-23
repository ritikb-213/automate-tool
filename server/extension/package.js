// Builds the downloadable extension for the address it is downloaded from, so nothing is tied to one server or machine.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
// Match patterns take no port number.
const pattern = (origin) => { const u = new URL(origin); return `${u.protocol}//${u.hostname}/*`; };

export function extensionFiles(origin, platforms) {
  const sites = Object.fromEntries(platforms.filter((p) => p.connect).map((p) => [p.key, p.connect]));
  const hosts = Object.values(sites).flatMap((s) => (/^[\d.]+$|^localhost$/.test(s.domain) ? [pattern(s.origin)] : [`https://${s.domain}/*`, `https://*.${s.domain}/*`]));
  const manifest = {
    manifest_version: 3, name: 'TaskFixer Connect', version: '1.0.0',
    description: 'Connects your own OpusMaker and Asana sign-ins to your TaskFixer account.',
    permissions: ['cookies'],
    host_permissions: [...new Set([...hosts, pattern(origin)])],
    background: { service_worker: 'background.js' },
    content_scripts: [{ matches: [pattern(origin)], js: ['content.js'], run_at: 'document_start' }],
  };
  return {
    'manifest.json': JSON.stringify(manifest, null, 2),
    'config.js': `const TASKFIXER = ${JSON.stringify(new URL(origin).origin)};\nconst SITES = ${JSON.stringify(sites, null, 2)};\n`,
    'background.js': fs.readFileSync(path.join(HERE, 'background.js'), 'utf8'),
    'content.js': fs.readFileSync(path.join(HERE, 'content.js'), 'utf8'),
  };
}

/** A plain (uncompressed) zip file. */
export function zip(files) {
  const parts = [];
  const directory = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const file = Buffer.from(name);
    const body = Buffer.from(text);
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0);
    common.writeUInt16LE(0x21, 8); // 1 January 1980
    common.writeUInt32LE(zlib.crc32(body), 10);
    common.writeUInt32LE(body.length, 14);
    common.writeUInt32LE(body.length, 18);
    common.writeUInt16LE(file.length, 22);
    const local = Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), common, file, body]);
    const entry = Buffer.alloc(14);
    entry.writeUInt32LE(offset, 10);
    directory.push(Buffer.concat([Buffer.from([0x50, 0x4b, 1, 2, 20, 0]), common, entry, file]));
    parts.push(local);
    offset += local.length;
  }
  const central = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(directory.length, 8);
  end.writeUInt16LE(directory.length, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, central, end]);
}
