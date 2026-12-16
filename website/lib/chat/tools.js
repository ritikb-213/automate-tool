import { readText } from '../project/fs.js';
import { planChanges } from '../project/edits.js';
import { isSecretPath, redact } from '../project/protected.js';
import { normalizeRel } from '../project/paths.js';

const TEXT = /\.(jsx?|tsx?|mjs|cjs|scss|sass|less|css|html|php|json|md|vue|svelte|svg|twig|py|rb|go|java|cs|yml|yaml|toml|xml|txt)$/i;

const visible = (project) => [...project.files.keys()].filter((p) => !isSecretPath(p)).sort();

export function projectContext(project, info) {
  const paths = visible(project);
  const issues = info?.issues.slice(0, 30).map((i) => `- ${i.type}: ${i.path} — ${i.detail}`).join('\n');
  return `<project name="${project.name}" files="${paths.length}" stack="${info?.stack.join(', ') || 'unknown'}">
${paths.slice(0, 800).join('\n')}${paths.length > 800 ? '\n… more files: use list_files' : ''}
</project>${issues ? `\n<automatic_checks note="found by simple pattern checks; verify before relying on them">\n${issues}\n</automatic_checks>` : ''}`;
}

/** Runs one tool call from Claude in the browser. Only read and propose; writing needs your click. */
export async function runTool(project, name, input = {}) {
  if (name === 'list_files') {
    const folder = input.folder ? `${normalizeRel(input.folder)}/` : '';
    const found = visible(project).filter((p) => p.startsWith(folder));
    return { label: `Listed ${folder || 'project files'}`, result: found.slice(0, 1500).join('\n') || 'No files there' };
  }
  if (name === 'read_file') {
    const path = normalizeRel(input.path);
    if (isSecretPath(path)) throw new Error('That file holds secrets and is never shared');
    return { label: `Read ${path}`, result: redact(await readText(project, path, 150_000)) };
  }
  if (name === 'search_files') {
    const query = String(input.query || '').toLowerCase();
    if (query.length < 2) throw new Error('Search text is too short');
    const hits = [];
    for (const path of visible(project).filter((p) => TEXT.test(p))) {
      let text;
      try { text = await readText(project, path, 250_000); } catch { continue; }
      redact(text).split('\n').forEach((line, i) => {
        if (hits.length < 60 && line.toLowerCase().includes(query)) hits.push(`${path}:${i + 1}: ${line.trim().slice(0, 200)}`);
      });
      if (hits.length >= 60) break;
    }
    return { label: `Searched for “${input.query}”`, result: hits.join('\n') || 'No matches' };
  }
  if (name === 'propose_changes') {
    const plan = await planChanges(project, input.changes);
    return {
      label: 'Prepared changes for your review',
      result: 'Shown to the person for approval. Nothing has been written. Briefly explain the change and stop.',
      proposal: { summary: String(input.summary || 'Proposed changes'), changes: input.changes, plan, status: 'waiting' },
    };
  }
  throw new Error(`Unknown tool ${name}`);
}
