import { readText } from './fs.js';
import { syntaxError } from './edits.js';
import { isSecretPath } from './protected.js';

const SOURCE = /\.(jsx?|tsx?|mjs|cjs|scss|css|json)$/i;
const BUILTIN = new Set(['assert', 'buffer', 'child_process', 'crypto', 'events', 'fs', 'http', 'https', 'os', 'path', 'process', 'stream', 'url', 'util', 'zlib', 'readline', 'net', 'timers', 'querystring', 'worker_threads']);

function resolves(files, from, spec) {
  const parts = from.split('/').slice(0, -1);
  for (const p of spec.split('?')[0].split('/')) {
    if (p === '..') parts.pop();
    else if (p && p !== '.') parts.push(p);
  }
  const base = parts.join('/');
  const partial = [...parts.slice(0, -1), `_${parts.at(-1)}`].join('/');
  const exts = ['', '.js', '.jsx', '.ts', '.tsx', '.json', '.scss', '.sass', '.css', '/index.js', '/index.jsx', '/index.ts', '/index.tsx', '/_index.scss'];
  return [base, partial].some((b) => exts.some((e) => files.has(b + e)));
}

/** Instant checks that run in your browser without Claude: syntax, broken imports, missing packages. */
export async function inspectProject(project) {
  const paths = [...project.files.keys()];
  const info = { files: paths.length, stack: [], issues: [], scripts: [] };
  const packages = paths.filter((p) => /(^|\/)package\.json$/.test(p));
  const deps = new Set();
  for (const path of packages) {
    try {
      const pkg = JSON.parse(await readText(project, path));
      Object.keys({ ...pkg.dependencies, ...pkg.devDependencies, ...pkg.peerDependencies }).forEach((d) => deps.add(d));
      if (path === 'package.json') info.scripts = Object.keys(pkg.scripts || {});
      if (pkg.name) deps.add(pkg.name);
    } catch { /* reported by the syntax check */ }
  }
  const known = [['next', 'Next.js'], ['react', 'React'], ['vue', 'Vue'], ['vite', 'Vite'], ['express', 'Express']];
  info.stack = known.filter(([d]) => deps.has(d)).map(([, n]) => n);
  if (paths.some((p) => /\.tsx?$/.test(p))) info.stack.push('TypeScript');
  if (paths.some((p) => /\.scss$/.test(p))) info.stack.push('SCSS');
  if (paths.some((p) => /\.php$/.test(p))) info.stack.push('PHP');
  if (paths.some((p) => /\.html$/.test(p)) && !info.stack.length) info.stack.push('HTML');

  const add = (type, path, detail) => info.issues.length < 100 && info.issues.push({ type, path, detail });
  for (const path of paths.filter((p) => SOURCE.test(p) && !isSecretPath(p) && !/\.min\.|lock\.json$/.test(p)).slice(0, 600)) {
    let text;
    try { text = await readText(project, path, 250_000); } catch { continue; }
    const error = syntaxError(path, text);
    if (error) add('Syntax error', path, error);
    if (!/\.(jsx?|tsx?|mjs|cjs)$/i.test(path)) continue;
    const code = text.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');
    for (const [, spec] of code.matchAll(/(?:^\s*(?:import|export)\s+(?:[\w*{}\s,$]+\s+from\s+)?|\brequire\(\s*|\bimport\(\s*)['"]([^'"\n]+)['"]/gm)) {
      if (spec.startsWith('.')) {
        if (!resolves(project.files, path, spec)) add('Broken import', path, `Cannot find "${spec}"`);
      } else if (packages.length && !/^([@~]\/|#|node:|virtual:|https?:)/.test(spec)) {
        const name = spec.split('/').slice(0, spec.startsWith('@') ? 2 : 1).join('/');
        if (!deps.has(name) && !BUILTIN.has(name)) add('Missing package', path, `"${name}" is imported but not listed in package.json`);
      }
    }
  }
  return info;
}
