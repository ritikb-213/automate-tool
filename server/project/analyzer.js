import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { isSecretPath } from '../safety/protected.js';

const SKIP = new Set(['node_modules', '.git', 'dist', 'build', 'out', '.next', '.cache', 'coverage', 'vendor', '.svn']);
const TEXT = /\.(jsx?|tsx?|mjs|cjs|scss|sass|css|less|html|php|json|md|vue|svg|twig)$/i;
const MAX_FILES = 8000;

export function listFiles(root, rel = '', out = []) {
  for (const entry of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
    if (out.length >= MAX_FILES) break;
    const child = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory() && !SKIP.has(entry.name)) listFiles(root, child, out);
    else if (entry.isFile() && !isSecretPath(child)) out.push(child);
  }
  return out;
}

const read = (root, rel) => fs.readFileSync(path.join(root, rel), 'utf8');

export function fingerprint(root, files = listFiles(root)) {
  const hash = crypto.createHash('sha1');
  for (const rel of files) {
    const s = fs.statSync(path.join(root, rel));
    hash.update(`${rel}:${s.size}:${s.mtimeMs};`);
  }
  return hash.digest('hex');
}

export function analyzeProject(root, previous) {
  const files = listFiles(root);
  const print = fingerprint(root, files);
  if (previous?.fingerprint === print) return previous;

  let pkg = {};
  if (files.includes('package.json')) {
    try { pkg = JSON.parse(read(root, 'package.json')); } catch { pkg = {}; }
  }
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  const has = (re) => files.some((f) => re.test(f));
  const frameworks = [];
  if (deps.react) frameworks.push('React');
  if (deps.next) frameworks.push('Next.js');
  if (deps.vite) frameworks.push('Vite');
  if (files.some((f) => /(^|\/)style\.css$/.test(f) && /Theme Name:/.test(read(root, f).slice(0, 2000)))) frameworks.push('WordPress theme');
  else if (has(/\.php$/)) frameworks.push('PHP');

  const styles = files.filter((f) => /\.(scss|sass|css|less)$/.test(f) && !/\.min\./.test(f));
  let bem = 0;
  let classes = 0;
  for (const f of styles.slice(0, 150)) {
    for (const [, name] of read(root, f).slice(0, 100_000).matchAll(/(?:^|[\s,}])\.([a-zA-Z][\w-]*)/g)) {
      classes += 1;
      if (name.includes('__') || /[a-z0-9]--[a-z]/.test(name)) bem += 1;
    }
  }
  const sample = files.find((f) => /\.(jsx?|tsx?|scss|php)$/.test(f));
  const sampleText = sample ? read(root, sample) : '';

  return {
    fingerprint: print,
    analyzedAt: new Date().toISOString(),
    fileCount: files.length,
    truncated: files.length >= MAX_FILES,
    frameworks,
    typescript: has(/\.tsx?$/),
    scss: has(/\.s[ac]ss$/),
    bemShare: classes ? Math.round((bem / classes) * 100) : 0,
    dependencies: Object.keys(deps),
    components: files.filter((f) => /(components|blocks|partials|template-parts)\/.*\.(jsx|tsx|php)$/i.test(f)).slice(0, 300),
    designTokens: styles.filter((f) => /(variable|token|mixin|theme|abstract)/i.test(f)).slice(0, 30),
    configs: files.filter((f) => /(^|\/)([^/]*\.config\.[cm]?[jt]s|tsconfig[^/]*\.json|theme\.json|\.eslintrc[^/]*|\.prettierrc[^/]*|\.editorconfig)$/.test(f)),
    conventions: {
      lineEndings: sampleText.includes('\r\n') ? 'CRLF' : 'LF',
      indent: /^\t/m.test(sampleText) ? 'tabs' : 'spaces',
    },
    files: files.filter((f) => TEXT.test(f)),
  };
}
