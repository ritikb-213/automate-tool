import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createPatch } from 'diff';
import { normalizeRel, resolveInside } from './pathGuard.js';
import { writeBlockReason, riskReasons, redact } from './protected.js';
import { writeFileAtomic } from '../store.js';

export const hashText = (text) => crypto.createHash('sha256').update(text, 'utf8').digest('hex');
const MAX_FILES = 20;

function readText(file) {
  const buf = fs.readFileSync(file);
  const text = buf.toString('utf8');
  if (buf.includes(0) || !Buffer.from(text, 'utf8').equals(buf)) throw new Error('not a UTF-8 text file');
  return text;
}

function applyEdits(rel, before, edits) {
  const crlf = before.includes('\r\n');
  const eol = (s) => (crlf ? s.replace(/\r?\n/g, '\r\n') : s.replace(/\r\n/g, '\n'));
  let text = before;
  for (const edit of edits) {
    if (!edit?.find || typeof edit.replace !== 'string') throw new Error(`${rel}: each edit needs "find" and "replace" text`);
    const find = eol(edit.find);
    const at = text.indexOf(find);
    if (at === -1) throw new Error(`${rel}: the code to replace was not found`);
    if (text.indexOf(find, at + 1) !== -1) throw new Error(`${rel}: the code to replace appears more than once`);
    text = text.slice(0, at) + eol(edit.replace) + text.slice(at + find.length);
  }
  return text;
}

function contentRisks(before, after) {
  const risks = [];
  const lines = (s) => s.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const kept = new Set(lines(after));
  const old = lines(before);
  const removed = old.filter((l) => !kept.has(l));
  if (removed.length > 25) risks.push(`removes or rewrites ${removed.length} lines`);
  else if (old.length > 20 && removed.length / old.length > 0.4) risks.push('rewrites a large part of the file');
  if (removed.some((l) => /^(export\b|module\.exports|function\s|add_action|add_filter|register_)/.test(l) && !after.includes(l.replace(/[({].*$/, '')))) {
    risks.push('removes an exported item, function or hook');
  }
  return risks;
}

/** Computes the result of every change in memory. Nothing is written. Any invalid change rejects the whole set. */
export function planChanges(root, changes) {
  if (!Array.isArray(changes) || !changes.length) throw new Error('No changes proposed');
  if (changes.length > MAX_FILES) throw new Error(`Refusing to change more than ${MAX_FILES} files in one task`);
  const seen = new Set();
  return changes.map((change) => {
    const rel = normalizeRel(change.path);
    if (seen.has(rel.toLowerCase())) throw new Error(`${rel}: listed twice`);
    seen.add(rel.toLowerCase());
    const blocked = writeBlockReason(rel);
    if (blocked) throw new Error(`${rel}: cannot be modified — ${blocked}`);
    const target = resolveInside(root, rel);
    const exists = fs.existsSync(target);
    let before = '';
    let after;
    if (change.action === 'create') {
      if (exists) throw new Error(`${rel}: already exists, refusing to overwrite it`);
      if (typeof change.content !== 'string') throw new Error(`${rel}: missing content`);
      after = change.content;
    } else if (change.action === 'modify') {
      if (!exists) throw new Error(`${rel}: file not found`);
      if (fs.statSync(target).nlink > 1) throw new Error(`${rel}: hard-linked file refused`);
      before = readText(target);
      after = applyEdits(rel, before, change.edits || []);
    } else {
      throw new Error(`${rel}: only "modify" and "create" are supported (files are never deleted)`);
    }
    const written = change.action === 'create' ? [after] : (change.edits || []).map((e) => e.replace);
    if (written.some((s) => s.includes('[REDACTED]'))) throw new Error(`${rel}: the change would write a redaction placeholder over real content`);
    if (after === before) throw new Error(`${rel}: the change has no effect`);
    return {
      path: rel,
      action: change.action,
      reason: String(change.reason || ''),
      edits: change.edits,
      content: change.content,
      before,
      after,
      beforeHash: exists ? hashText(before) : null,
      afterHash: hashText(after),
      risks: [...riskReasons(rel), ...(change.action === 'create' ? ['adds a new file'] : contentRisks(before, after))],
      diff: redact(createPatch(rel, before, after, '', '', { context: 3 })),
    };
  });
}

/** Writes a planned set. Refuses if a file changed since planning; rolls back if any write fails. */
export function applyPlan(root, planned) {
  for (const item of planned) {
    const target = resolveInside(root, item.path);
    const current = fs.existsSync(target) ? hashText(fs.readFileSync(target, 'utf8')) : null;
    if (current !== item.beforeHash) throw new Error(`${item.path} changed since the analysis. Analyze the task again.`);
  }
  const written = [];
  try {
    for (const item of planned) {
      const target = resolveInside(root, item.path);
      const mode = item.action === 'modify' ? fs.statSync(target).mode : null;
      fs.mkdirSync(path.dirname(target), { recursive: true });
      writeFileAtomic(target, item.after);
      if (mode !== null) fs.chmodSync(target, mode);
      written.push(item);
    }
  } catch (err) {
    for (const item of written) {
      const target = resolveInside(root, item.path);
      if (item.action === 'create') fs.rmSync(target, { force: true });
      else writeFileAtomic(target, item.before);
    }
    throw new Error(`Writing failed and was rolled back: ${err.message}`);
  }
}
