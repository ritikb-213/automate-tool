import fs from 'node:fs';
import path from 'node:path';
import { builtinModules } from 'node:module';
import spawn from 'cross-spawn';
import { parse as parseJs } from '@babel/parser';
import postcss from 'postcss';
import scss from 'postcss-scss';
import { redact } from '../safety/protected.js';
import { isInstalled } from '../safety/install.js';

const JS = /\.(jsx?|tsx?|mjs|cjs)$/i;
const BEM = /^[a-z][a-z0-9]*(-[a-z0-9]+)*(__[a-z0-9]+(-[a-z0-9]+)*)?(--[a-z0-9]+(-[a-z0-9]+)*)?$/;

function syntaxError(rel, text) {
  try {
    if (JS.test(rel)) {
      const ts = /\.tsx?$/.test(rel);
      parseJs(text, { sourceType: 'unambiguous', plugins: [...(/\.ts$/.test(rel) ? [] : ['jsx']), ...(ts ? ['typescript'] : []), 'decorators-legacy'] });
    } else if (/\.scss$/i.test(rel)) scss.parse(text);
    else if (/\.css$/i.test(rel)) postcss.parse(text);
    else if (/\.json$/i.test(rel)) JSON.parse(text);
    return null;
  } catch (err) {
    return String(err.message).split('\n')[0];
  }
}

const importsOf = (rel, text) => {
  const re = JS.test(rel)
    ? /(?:\bimport\s+(?:[\w*{}\s,$]+\s+from\s+)?|\bexport\s+[\w*{}\s,$]+\s+from\s+|\bimport\(\s*|\brequire\(\s*)['"]([^'"]+)['"]/g
    : /@(?:use|forward|import)\s+['"]([^'"]+)['"]/g;
  return /\.(jsx?|tsx?|mjs|cjs|scss|sass)$/i.test(rel) ? [...text.matchAll(re)].map((m) => m[1]) : [];
};

function resolves(fromFile, spec) {
  const base = path.resolve(path.dirname(fromFile), spec.split('?')[0]);
  const partial = path.join(path.dirname(base), `_${path.basename(base)}`);
  const exts = ['', '.js', '.jsx', '.ts', '.tsx', '.json', '.scss', '.sass', '.css', '/index.js', '/index.jsx', '/index.ts', '/index.tsx', '/_index.scss'];
  return [base, partial].some((b) => exts.some((e) => fs.existsSync(b + e) && fs.statSync(b + e).isFile()));
}

const addedLines = (before, after) => {
  const old = new Set(before.split(/\r?\n/).map((l) => l.trim()));
  return after.split(/\r?\n/).filter((l) => !old.has(l.trim()));
};

const TYPOS = { colour: 'color', backgroud: 'background', 'background-colour': 'background-color', margn: 'margin', paddin: 'padding', dispay: 'display', widht: 'width', heigth: 'height', 'font-wieght': 'font-weight', boder: 'border', 'text-allign': 'text-align', 'z-indx': 'z-index', positon: 'position', 'justify-contents': 'justify-content', 'align-item': 'align-items' };
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);

/** Problems a person would not see until the page breaks: wrong CSS, broken HTML, duplicate ids. */
function staticChecks(item) {
  const found = [];
  const was = item.before || '';
  if (/\.(css|scss)$/i.test(item.path)) {
    try {
      const root = (/scss$/i.test(item.path) ? scss : postcss).parse(item.after);
      const seen = new Map();
      root.walkRules((rule) => {
        const key = `${rule.parent?.type === 'atrule' ? rule.parent.params : ''}|${rule.selector}`;
        if (seen.has(key) && !was.includes(rule.selector)) found.push(['CSS conflict', 'warn', `“${rule.selector}” is defined twice in this file; the later one silently overrides the first`]);
        seen.set(key, true);
        const props = new Map();
        rule.each((d) => {
          if (d.type !== 'decl') return;
          const bad = TYPOS[d.prop.toLowerCase()];
          if (bad && !was.includes(d.prop)) found.push(['CSS property', 'fail', `“${d.prop}” in ${rule.selector} is not a CSS property. Did you mean “${bad}”?`]);
          if (props.has(d.prop) && props.get(d.prop) !== d.value && !/^(-webkit-|-moz-)/.test(d.value)) found.push(['CSS conflict', 'warn', `${rule.selector} sets ${d.prop} twice (${props.get(d.prop)} and ${d.value}); only the last one counts`]);
          props.set(d.prop, d.value);
          if (/^\d+(\.\d+)?px$/.test(d.value) && ['width', 'min-width'].includes(d.prop) && parseFloat(d.value) > 480 && !was.includes(`${d.prop}: ${d.value}`)) found.push(['Responsive risk', 'warn', `${rule.selector} has a fixed ${d.prop} of ${d.value}, which is wider than a phone screen`]);
        });
      });
    } catch { /* the syntax check reports this */ }
  }
  if (/\.html?$/i.test(item.path)) {
    const stack = [];
    const ids = new Map();
    for (const m of item.after.replace(/<!--[\s\S]*?-->|<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, '').matchAll(/<(\/?)([a-z][a-z0-9-]*)([^>]*?)(\/?)>/gi)) {
      const [, close, tag, attrs, self] = m;
      const t = tag.toLowerCase();
      const id = attrs.match(/\sid=["']([^"']+)["']/i)?.[1];
      if (id) ids.set(id, (ids.get(id) || 0) + 1);
      if (/^img$/i.test(t) && !/\salt=/i.test(attrs)) found.push(['HTML', 'warn', 'An <img> has no alt text']);
      if (VOID.has(t) || self) continue;
      if (!close) stack.push(t);
      else if (stack.at(-1) === t) stack.pop();
      else if (stack.includes(t)) { found.push(['HTML', 'fail', `<${stack.at(-1)}> is not closed before </${t}>`]); while (stack.pop() !== t); }
      else found.push(['HTML', 'fail', `</${t}> has no matching opening tag`]);
    }
    if (stack.length) found.push(['HTML', 'fail', `<${stack.at(-1)}> is never closed`]);
    for (const [id, n] of ids) if (n > 1) found.push(['HTML', 'fail', `id="${id}" is used ${n} times; ids must be unique`]);
  }
  if (/\.(jsx|tsx)$/i.test(item.path)) {
    const ids = new Map();
    for (const m of item.after.matchAll(/\sid=["']([^"'{$]+)["']/g)) ids.set(m[1], (ids.get(m[1]) || 0) + 1);
    for (const [id, n] of ids) if (n > 1 && !(was.match(new RegExp(`id=["']${id}["']`, 'g')) || []).length) found.push(['HTML', 'warn', `id="${id}" appears ${n} times in this component`]);
    if (/<img\b(?![^>]*\balt=)[^>]*>/.test(item.after.split(/\r?\n/).filter((l) => !was.includes(l)).join('\n'))) found.push(['HTML', 'warn', 'An added <img> has no alt text']);
  }
  return [...new Map(found.map((f) => [f.join('|'), f])).values()].slice(0, 6);
}

/** Static checks on the changed files only. Pre-existing problems are not reported as new failures. */
export function validateFiles(root, planned, dependencies = []) {
  const checks = [];
  const add = (name, status, file, detail = '') => checks.push({ name, status, file, detail });
  const known = new Set([...dependencies, ...builtinModules, ...builtinModules.map((m) => `node:${m}`)]);

  for (const item of planned) {
    const full = path.join(root, item.path);
    if (/\.(jsx?|tsx?|mjs|cjs|scss|css|json)$/i.test(item.path)) {
      const now = syntaxError(item.path, item.after);
      const was = item.action === 'modify' && syntaxError(item.path, item.before);
      add('Syntax', now ? (was ? 'warn' : 'fail') : 'pass', item.path, now || '');
    }
    if (/\.php$/i.test(item.path)) {
      const res = spawn.sync('php', ['-l', full], { encoding: 'utf8', timeout: 30_000 });
      if (res.error) add('PHP syntax', 'warn', item.path, 'PHP is not on PATH, so this file was not syntax-checked');
      else add('PHP syntax', res.status === 0 ? 'pass' : 'fail', item.path, res.status === 0 ? '' : redact(res.stdout).trim());
    }
    const oldImports = new Set(importsOf(item.path, item.before));
    for (const spec of importsOf(item.path, item.after).filter((s) => !oldImports.has(s))) {
      if (spec.startsWith('.')) {
        if (!resolves(full, spec)) add('Import', 'fail', item.path, `Cannot find "${spec}"`);
      } else if (JS.test(item.path) && !/^[@~]\/|^@$/.test(spec)) {
        const name = spec.split('/').slice(0, spec.startsWith('@') ? 2 : 1).join('/');
        if (!known.has(name)) add('Dependency', 'fail', item.path, `"${name}" is not in this project’s package.json, so the site will not build`);
        else if (!builtinModules.includes(name) && !isInstalled(root, name)) add('Dependency', 'warn', item.path, `"${name}" is in package.json but is not installed on this computer. The site will show an error until it is installed.`);
      }
    }
    const added = addedLines(item.before, item.after);
    const code = added.join('\n');
    const classes = /\.(scss|css)$/i.test(item.path)
      ? added.filter((l) => /[{,]\s*$/.test(l)).flatMap((l) => [...l.matchAll(/\.([A-Za-z_][\w-]*)/g)].map((m) => m[1]))
      : [...code.matchAll(/class(?:Name)?=["']([^"'<{$]+)["']/g)].flatMap((m) => m[1].trim().split(/\s+/));
    const nonBem = [...new Set(classes)].filter((c) => c && !BEM.test(c) && !item.before.includes(c));
    if (nonBem.length) add('BEM naming', 'warn', item.path, nonBem.join(', '));
    for (const [name, status, detail] of staticChecks(item)) add(name, status, item.path, detail);
    if (/!important/.test(code)) add('Style rules', 'warn', item.path, 'adds !important');
    if (JS.test(item.path) && /style=\{\{/.test(code)) add('Style rules', 'warn', item.path, 'adds an inline style');
    if (redact(code) !== code) add('Secrets', 'fail', item.path, 'added text looks like a credential');
  }
  return checks;
}

export function validateScreens(before, after) {
  const checks = [];
  for (const shot of after) {
    const old = before.find((b) => b.url === shot.url && b.viewport === shot.viewport);
    const where = `${shot.viewport} ${shot.url}`;
    if (shot.error || !shot.file) {
      checks.push({ name: 'Page load', status: 'fail', file: where, detail: shot.error || 'no screenshot' });
      continue;
    }
    if (shot.overlay && shot.overlay !== old?.overlay) checks.push({ name: 'Page error', status: 'fail', file: where, detail: shot.overlay.slice(0, 900) });
    const known = new Set(old?.consoleErrors || []);
    const errors = shot.consoleErrors.filter((e) => !known.has(e));
    checks.push({ name: 'Console', status: errors.length ? 'fail' : 'pass', file: where, detail: errors.slice(0, 3).join(' | ') });
    const newOverflow = shot.overflow && !old?.overflow;
    const cause = (shot.culprits || []).length ? `. Caused by: ${shot.culprits.join('; ')}` : '';
    checks.push({ name: 'Responsive', status: newOverflow ? 'fail' : 'pass', file: where, detail: newOverflow ? `new horizontal scrolling${cause}` : '' });
    const fresh = (key) => (shot[key] || []).filter((x) => !(old?.[key] || []).includes(x));
    // Overlapping text is often the design itself (outline text on a ribbon, a hover wipe) and moves with animations,
    // so the same spot reads differently each time. A spot counts as old when the Before picture had an overlap in the
    // same component (same BEM block); with no Before data at all, it cannot be told apart and is only a warning.
    const block = (name) => String(name).replace(/^[a-z0-9]+(?=\.)/i, '').split('.').filter(Boolean)[0]?.split('__')[0] || String(name);
    const oldBlocks = new Set((old?.overlaps || []).flatMap((o) => String(o).split(' over ').map(block)));
    const freshOverlaps = fresh('overlaps').filter((o) => !String(o).split(' over ').some((n) => oldBlocks.has(block(n))));
    if (freshOverlaps.length) checks.push({ name: 'Layout', status: old && !Array.isArray(old.overlaps) ? 'warn' : 'fail', file: where, detail: `Text overlaps: ${freshOverlaps.join('; ')}` });
    if (fresh('clipped').length) checks.push({ name: 'Layout', status: 'warn', file: where, detail: `Text is cut off in: ${fresh('clipped').join(', ')}` });
  }
  return checks;
}
