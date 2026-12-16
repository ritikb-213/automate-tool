const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;

/** Normalises a path coming from the AI and rejects every form that could escape or alias another file. */
export function normalizeRel(rel) {
  if (typeof rel !== 'string' || !rel.trim() || rel.includes('\0')) throw new Error('Invalid path');
  const unified = rel.replace(/\\/g, '/');
  if (unified.startsWith('/') || /^[a-z]:/i.test(unified)) throw new Error(`Absolute path refused: ${rel}`);
  const parts = unified.split('/').filter((p) => p && p !== '.');
  for (const p of parts) {
    if (p === '..' || p.includes(':') || /[. ]$/.test(p) || /~\d/.test(p) || RESERVED.test(p)) throw new Error(`Unsafe path refused: ${rel}`);
  }
  if (!parts.length) throw new Error('Invalid path');
  return parts.join('/');
}
