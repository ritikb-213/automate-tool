import crypto from 'node:crypto';
import { builtinModules } from 'node:module';
import { declaredRange, isInstalled, PACKAGE_NAME } from '../safety/install.js';

/**
 * Reads error text (a build, the browser's error screen, the console) and works out WHY it happened.
 * A problem that is in the environment (a package that is not installed, a site that is not running) is
 * told apart from a problem in the code, because changing code can only fix the second kind.
 */

const pkgOf = (spec) => spec.split('/').slice(0, spec.startsWith('@') ? 2 : 1).join('/');
const clip = (text, n = 300) => String(text).replace(/\s+/g, ' ').trim().slice(0, n);
const id = (key) => crypto.createHash('sha1').update(key).digest('hex').slice(0, 10);

const MISSING = [
  /Failed to resolve import ["']([^"']+)["']\s+from\s+["']([^"']+)["']/g, // Vite
  /Module not found:?\s*(?:Error:\s*)?Can't resolve ['"]([^'"]+)['"](?:\s+in\s+['"]([^'"]+)['"])?/g, // webpack, Next.js
  /Cannot find (?:module|package) ['"]([^'"]+)['"](?:\s+imported from\s+([^\s]+))?/g, // Node
  /Could not resolve ["']([^"']+)["']\s*(?:from|in)?\s*["']?([^"'\s]*)/g, // esbuild, Rollup
];
const SKIP_SPEC = /^(\.|\/|[@~#]\/|node:|https?:|data:|virtual:|\/@)/;

function packageFinding(root, name, file, evidence, added, asked) {
  const range = declaredRange(root, name);
  const addedHere = added.split('\n').some((l) => l.includes(`'${name}`) || l.includes(`"${name}`));
  const base = { package: name, file: file || '', evidence: clip(evidence) };
  if (range && !isInstalled(root, name)) {
    return {
      ...base, kind: 'package-not-installed', title: `“${name}” is not installed`,
      cause: 'It is listed in this project’s package.json, but it is not in the project’s node_modules folder on this computer. This is an environment problem, so changing code cannot fix it.',
      fix: { type: 'install', mode: 'listed', label: `Install ${name}`, effect: 'Only the node_modules folder changes. package.json and the lock file are not changed.' },
    };
  }
  if (!range && asked) {
    return {
      ...base, kind: 'package-required', title: `The ticket asks for “${name}”, but it is not installed in this project`,
      cause: `The ticket names “${name}”, so the code must use it. It is not in package.json and not installed. It must be installed — replacing it with hand-made code would not meet the ticket.`,
      fix: { type: 'install', mode: 'add', label: `Install ${name}`, effect: 'Adds the package to package.json and the lock file, as the ticket asks.' },
    };
  }
  if (!range && addedHere) {
    return {
      ...base, kind: 'package-added-by-change', title: `This ticket’s change uses “${name}”, which this project does not have`,
      cause: `The change added an import of “${name}”, but the package is not in package.json and not installed. TaskFixer never adds packages on its own.`,
      fix: { type: 'code', label: 'Fix with code', effect: `Removes the import and builds the same thing with what the project already has.` },
      alt: { type: 'install', mode: 'add', label: `Install ${name} instead`, effect: 'Adds the package to package.json and the lock file.' },
    };
  }
  if (!range) {
    return {
      ...base, kind: 'package-missing', title: `“${name}” is used by the project but is not in package.json`,
      cause: 'The project’s own code imports it, but it is not listed or installed. It was missing before this ticket.',
      fix: { type: 'install', mode: 'add', label: `Install ${name}`, effect: 'Adds the package to package.json and the lock file.' },
    };
  }
  return null;
}

/**
 * @param {{root: string, texts: string[], added?: string}} input
 * @returns one finding per cause, each with a plain-English explanation and the right kind of fix
 */
export function diagnose({ root, texts, added = '', ticket = '' }) {
  const asks = (name) => new RegExp(`(^|[^a-z0-9@/_-])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9_-])`, 'i').test(ticket);
  const text = texts.filter(Boolean).join('\n');
  const found = new Map();
  const put = (finding) => {
    if (!finding) return;
    const key = `${finding.kind}:${finding.package || finding.file || finding.title}`;
    if (!found.has(key)) found.set(key, { ...finding, key, id: id(key) });
  };

  for (const re of MISSING) {
    for (const m of text.matchAll(re)) {
      const spec = m[1];
      if (!spec || /\s/.test(spec)) continue;
      const evidence = text.slice(Math.max(0, m.index - 20), m.index + 260);
      if (SKIP_SPEC.test(spec)) {
        if (/^[.@~#/]/.test(spec) && !spec.startsWith('node:')) {
          put({
            kind: 'missing-file', title: `A file that is imported does not exist: ${spec}`, file: m[2] || '', evidence: clip(evidence),
            cause: `${m[2] ? `${m[2]} imports` : 'The code imports'} “${spec}”, but no file is there. Either the path is wrong or the file was not created.`,
            fix: { type: 'code', label: 'Fix with code', effect: 'Corrects the path or creates the missing file.' },
          });
        }
        continue;
      }
      const name = pkgOf(spec);
      if (builtinModules.includes(name) || !PACKAGE_NAME.test(name)) continue;
      put(packageFinding(root, name, m[2], evidence, added, asks(name)));
    }
  }

  // The pre-push and build checks say it in their own words.
  for (const m of text.matchAll(/"([^"]+)" is not in this project’s package\.json/g)) {
    if (PACKAGE_NAME.test(m[1]) && !builtinModules.includes(m[1])) put(packageFinding(root, m[1], '', m[0], added, asks(m[1])));
  }
  for (const m of text.matchAll(/"([^"]+)" is in package\.json but is not installed/g)) {
    if (PACKAGE_NAME.test(m[1]) && !builtinModules.includes(m[1])) put(packageFinding(root, m[1], '', m[0], added, asks(m[1])));
  }
  for (const m of text.matchAll(/new horizontal scrolling\. Caused by: ([^\n]{5,400})/g)) {
    put({
      kind: 'layout-overflow', title: 'The page scrolls sideways on a small screen', file: '', evidence: clip(m[1]),
      cause: `These elements are wider than the screen: ${clip(m[1], 250)}. Usually a fixed width, a missing max-width or wrap, or an element pushed outside its parent.`,
      fix: { type: 'code', label: 'Fix with code', effect: 'Fixes the rule that makes it too wide, so it fits desktop, tablet and phone.' },
    });
  }
  for (const m of text.matchAll(/Text overlaps: ([^\n]{5,300})/g)) {
    put({
      kind: 'layout-overlap', title: 'Text overlaps other text', file: '', evidence: clip(m[1]),
      cause: `${clip(m[1], 200)}. Usually absolute positioning, negative margins or a fixed height that the content outgrows.`,
      fix: { type: 'code', label: 'Fix with code', effect: 'Fixes the positioning or height so the blocks stop overlapping.' },
    });
  }
  for (const m of text.matchAll(/(CSS property|HTML)[^\n]*?(“[^”]+” in [^\n]*is not a CSS property[^\n]*|<[a-z0-9]+> is (?:not closed|never closed)[^\n]*|id="[^"]+" is used[^\n]*)/g)) {
    put({ kind: 'markup-error', title: clip(m[2], 120), file: '', evidence: clip(m[2]), cause: 'A mistake in the markup or styles that browsers silently ignore or misread.', fix: { type: 'code', label: 'Fix with code', effect: 'Corrects it where it is written.' } });
  }
  if (/ERR_CONNECTION_REFUSED|ECONNREFUSED|ERR_NAME_NOT_RESOLVED|ERR_CONNECTION_RESET/.test(text)) {
    put({
      kind: 'site-not-running', title: 'The website could not be reached', file: '', evidence: clip(text.match(/(ERR_[A-Z_]+|ECONNREFUSED)[^\n]{0,120}/)?.[0] || ''),
      cause: 'Nothing answered at the website address. Your project’s dev server is probably not running, or the address or port is wrong. This is not a code problem.',
      fix: { type: 'manual', label: 'Start your dev server', effect: 'Start it yourself (for example with npm run dev), check the address on the Projects page, then verify again.' },
    });
  }

  const syntax = text.match(/(?:\[plugin:[^\]]+\]\s*)?((?:SyntaxError:\s*)?(?:Unexpected token|Unterminated [a-z ]+|Failed to parse source|Expected [^.\n]{3,60}|Unexpected character)[^\n]{0,160})/);
  if (syntax && !found.size) {
    const where = text.match(/([\w./\\: -]+\.(?:jsx?|tsx?|mjs|vue|scss|css|php)):(\d+)(?::(\d+))?/);
    put({
      kind: 'code-error', title: `A file has a code error${where ? ` (${where[1].split(/[\\/]/).pop()}, line ${where[2]})` : ''}`, file: where?.[1] || '', evidence: clip(syntax[1]),
      cause: 'The code cannot be read as written, so the page cannot load.',
      fix: { type: 'code', label: 'Fix with code', effect: 'Corrects the broken code.' },
    });
  }

  return [...found.values()];
}
