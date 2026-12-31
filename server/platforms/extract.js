import crypto from 'node:crypto';
import { SYSTEM, EXTRACT, wrap, parseJson } from '../ai/prompts.js';

const text = (v, max) => String(v ?? '').trim().slice(0, max);
const web = (v) => { try { const u = new URL(v); return /^https?:$/.test(u.protocol) ? u.href : ''; } catch { return ''; } };

/** A stable identity for a tracker task, so it is never imported or processed twice. */
export function taskKey(item, sourceUrl) {
  const host = new URL(sourceUrl).host;
  if (item.id) return `${host}#${item.id.toLowerCase()}`;
  if (item.taskUrl && item.taskUrl !== web(sourceUrl)) return `${host}@${item.taskUrl}`;
  const seed = `${item.title}|${item.created}`.toLowerCase().replace(/\s+/g, ' ');
  return `${host}~${crypto.createHash('sha1').update(seed).digest('hex').slice(0, 16)}`;
}

/**
 * Reads the tasks shown on a tracker page. This works with any tracker because it reads what you see;
 * it never clicks, types or changes anything there.
 */
export async function extractTasks(page, provider) {
  if (page.needsSignIn) throw new Error('This page is asking for a sign-in. Sign in on the screen, open your task list, then try again.');
  if (page.text.trim().length < 20) throw new Error('This page shows no readable tasks. Open your task list first.');
  const links = page.links.map((l) => `${l.text} -> ${l.href}`).join('\n').slice(0, 30_000);
  const answer = parseJson(await provider.complete({
    light: true,
    system: SYSTEM,
    prompt: `${EXTRACT}\n\n${wrap('page text', page.text)}\n\n${wrap('links', links)}`,
  }));
  const known = new Set([web(page.url), ...page.links.map((l) => web(l.href))]);
  return (Array.isArray(answer.tasks) ? answer.tasks : []).slice(0, 100).map((t) => {
    const item = {
      id: text(t.id, 80), title: text(t.title, 200), description: text(t.description, 8000), created: text(t.created, 60),
      status: text(t.status, 60), project: text(t.project, 120),
      // Only links that really are on the page, so an invented address is never opened.
      taskUrl: known.has(web(t.taskUrl)) ? web(t.taskUrl) : '',
      websiteUrl: known.has(web(t.websiteUrl)) || page.text.includes(text(t.websiteUrl, 500) || '\0') ? web(t.websiteUrl) : '',
    };
    return { ...item, sourceUrl: page.url, key: taskKey(item, page.url) };
  }).filter((t) => t.title);
}
