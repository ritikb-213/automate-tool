import { createPatch } from 'diff';
import postcss from 'postcss';
import scss from 'postcss-scss';
import { parse as parseJs } from '@babel/parser';
import { normalizeRel } from './paths.js';
import { redact, riskReasons, writeBlockReason } from './protected.js';
import { fileExists, readText, SKIP_DIRS } from './fs.js';

const MAX_FILES = 20;

export function syntaxError(path, text) {
  try {
    if (/\.(jsx?|tsx?|mjs|cjs)$/i.test(path)) {
      parseJs(text, { sourceType: 'unambiguous', plugins: [...(/\.ts$/i.test(path) ? [] : ['jsx']), ...(/\.tsx?$/i.test(path) ? ['typescript'] : []), 'decorators-legacy'] });
    } else if (/\.scss$/i.test(path)) scss.parse(text);
    else if (/\.css$/i.test(path)) postcss.parse(text);
    else if (/(^|\/)(?!tsconfig|jsconfig)[^/]*\.json$/i.test(path)) JSON.parse(text.replace(/^﻿/, ''));
    return null;
  } catch (err) {
    return String(err.message).split('\n')[0];
  }
}

export function applyEdits(path, before, edits) {
  const crlf = before.includes('\r\n');
  const eol = (s) => (crlf ? s.replace(/\r?\n/g, '\r\n') : s.replace(/\r\n/g, '\n'));
  let text = before;
  for (const edit of edits) {
    if (!edit?.find || typeof edit.replace !== 'string') throw new Error(`${path}: each edit needs "find" and "replace" text`);
    const find = eol(edit.find);
    const at = text.indexOf(find);
    if (at === -1) throw new Error(`${path}: the code to replace was not found`);
    if (text.indexOf(find, at + 1) !== -1) throw new Error(`${path}: the code to replace appears more than once`);
    text = text.slice(0, at) + eol(edit.replace) + text.slice(at + find.length);
  }
  return text;
}

function contentRisks(before, after) {
  const lines = (s) => s.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const kept = new Set(lines(after));
  const old = lines(before);
  const removed = old.filter((l) => !kept.has(l));
  const risks = [];
  if (removed.length > 25) risks.push(`removes or rewrites ${removed.length} lines`);
  else if (old.length > 20 && removed.length / old.length > 0.4) risks.push('rewrites a large part of the file');
  if (removed.some((l) => /^(export\b|module\.exports|function\s)/.test(l) && !after.includes(l.replace(/[({].*$/, '')))) risks.push('removes an exported item or function');
  return risks;
}

/** Works out every change in memory. Nothing is written. One invalid change rejects the whole set. */
export async function planChanges(project, changes) {
  if (!Array.isArray(changes) || !changes.length) throw new Error('No changes proposed');
  if (changes.length > MAX_FILES) throw new Error(`At most ${MAX_FILES} files can change at once`);
  const seen = new Set();
  const plan = [];
  for (const change of changes) {
    const path = normalizeRel(change.path);
    if (seen.has(path.toLowerCase())) throw new Error(`${path}: listed twice`);
    seen.add(path.toLowerCase());
    const blocked = writeBlockReason(path);
    if (blocked) throw new Error(`${path}: cannot be modified — ${blocked}`);
    if (path.split('/').slice(0, -1).some((part) => SKIP_DIRS.has(part.toLowerCase()))) throw new Error(`${path}: build and library folders are not backed up, so they are never changed`);
    const exists = project.writable ? await fileExists(project, path) : project.files.has(path);
    let before = '';
    let after;
    if (change.action === 'create') {
      if (exists) throw new Error(`${path}: already exists, use "modify"`);
      if (typeof change.content !== 'string') throw new Error(`${path}: missing content`);
      after = change.content;
    } else if (change.action === 'modify') {
      if (!exists) throw new Error(`${path}: file not found`);
      before = await readText(project, path);
      after = applyEdits(path, before, change.edits || []);
    } else throw new Error(`${path}: only "modify" and "create" are supported (files are never deleted)`);
    const written = change.action === 'create' ? [after] : change.edits.map((e) => e.replace);
    if (written.some((s) => s.includes('[REDACTED]'))) throw new Error(`${path}: the change would write a hidden placeholder over real content`);
    if (after === before) throw new Error(`${path}: the change has no effect`);
    const error = syntaxError(path, after);
    plan.push({
      path,
      action: change.action,
      reason: String(change.reason || ''),
      edits: change.edits,
      content: change.content,
      before,
      after,
      diff: redact(createPatch(path, before, after, '', '', { context: 3 })),
      risks: [
        ...riskReasons(path),
        ...(change.action === 'create' ? ['adds a new file'] : contentRisks(before, after)),
        ...(error && !(change.action === 'modify' && syntaxError(path, before)) ? [`would cause a syntax error: ${error}`] : []),
      ],
    });
  }
  return plan;
}
