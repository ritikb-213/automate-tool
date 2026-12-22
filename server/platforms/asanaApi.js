import fs from 'node:fs';
import path from 'node:path';
import { taskKey } from './extract.js';

const BASE = 'https://app.asana.com/api/1.0';
export const ASANA_HOME = 'https://app.asana.com/';
const IMAGE = /\.(png|jpe?g|gif|webp)(\?|$)/i;
const MAX_IMAGES = 8;
const MAX_BYTES = 8 * 1024 * 1024;

/** The Asana task id inside any task address (…/0/<project>/<task>, …/1/<workspace>/project/<project>/task/<task>). */
export const taskGid = (url) => {
  try {
    const parts = new URL(url).pathname.split('/').filter((p) => /^\d{6,}$/.test(p));
    const afterTask = new URL(url).pathname.match(/\/task\/(\d+)/)?.[1];
    return afterTask || parts.at(-1) || '';
  } catch { return ''; }
};

/**
 * Asana through its official API with the person's own personal access token. No browser sign-in is involved, so it does not
 * depend on Google's or Asana's login pages accepting a server's browser. The token is stored only in the person's own
 * data folder (with their other sign-ins) and is never sent to the page or written to a log.
 */
export function createAsanaApi(dataDir, { fetchImpl = fetch } = {}) {
  const file = path.join(dataDir, 'asana-token.json');
  const read = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')).token || ''; } catch { return ''; } };
  const call = async (token, route, { signal } = {}) => {
    const res = await fetchImpl(`${BASE}${route}`, { headers: { authorization: `Bearer ${token}`, accept: 'application/json' }, signal: signal || AbortSignal.timeout(30_000) });
    const body = await res.json().catch(() => ({}));
    if (res.status === 401) { const e = new Error('Asana did not accept this access token. Create a new one and connect again.'); e.code = 'bad_token'; throw e; }
    if (!res.ok) throw new Error(`Asana ${res.status}: ${body.errors?.[0]?.message || 'request failed'}`);
    return body;
  };
  const me = async (token) => (await call(token, '/users/me?opt_fields=name,email,workspaces.name')).data;

  return {
    hasToken: () => !!read(),
    /** Checks the token with Asana first; it is saved only if Asana accepts it. */
    async connect(token) {
      const clean = String(token || '').trim();
      if (!/^[\w.\-\/]{10,200}$/.test(clean)) throw new Error('That does not look like an Asana personal access token.');
      const user = await me(clean);
      fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(file, JSON.stringify({ token: clean }), { mode: 0o600 });
      return { name: user.name, email: user.email };
    },
    remove() { fs.rmSync(file, { force: true }); },
    /** For the sign-in check: signed in means Asana accepts the saved token. */
    async check() {
      const token = read();
      if (!token) return { ok: false };
      try { const u = await me(token); return { ok: true, name: u.name, email: u.email }; } catch (err) { if (err.code === 'bad_token') return { ok: false }; throw err; }
    },
    /** Open tasks assigned to the person, in the same shape as tasks read from a page. */
    async listTasks() {
      const token = read();
      const user = await me(token);
      const items = [];
      for (const ws of (user.workspaces || []).slice(0, 5)) {
        const { data = [] } = await call(token, `/tasks?assignee=me&workspace=${ws.gid}&completed_since=now&limit=100&opt_fields=name,notes,created_at,completed,permalink_url,due_on,projects.name`);
        for (const t of data) {
          if (t.completed) continue;
          const item = { id: t.gid, title: String(t.name || '').slice(0, 200), description: String(t.notes || '').slice(0, 8000), created: t.created_at || '', status: t.due_on ? `due ${t.due_on}` : 'open', project: t.projects?.[0]?.name || ws.name || '', taskUrl: t.permalink_url || '', websiteUrl: '' };
          items.push({ ...item, sourceUrl: ASANA_HOME, key: taskKey(item, ASANA_HOME) });
        }
      }
      return items.filter((t) => t.title);
    },
    /** One task as a readable page: details, comments and its picture attachments (downloaded for the AI to read). */
    async readTask(url, outDir) {
      const token = read();
      const gid = taskGid(url);
      if (!gid) throw new Error('That address does not contain an Asana task number.');
      const { data: t } = await call(token, `/tasks/${gid}?opt_fields=name,notes,created_at,completed,permalink_url,due_on,assignee.name,projects.name,memberships.section.name,tags.name,parent.name,custom_fields.name,custom_fields.display_value`);
      const stories = (await call(token, `/tasks/${gid}/stories?limit=100&opt_fields=type,text,created_at,created_by.name`).catch(() => ({ data: [] }))).data.filter((s) => s.type === 'comment');
      const attachments = (await call(token, `/tasks/${gid}/attachments?limit=50&opt_fields=name,download_url,size`).catch(() => ({ data: [] }))).data;
      const lines = [
        t.name, `Status: ${t.completed ? 'completed' : 'open'}${t.due_on ? `, due ${t.due_on}` : ''}`,
        t.assignee?.name && `Assigned to: ${t.assignee.name}`, t.projects?.length && `Projects: ${t.projects.map((p) => p.name).join(', ')}`,
        t.parent?.name && `Subtask of: ${t.parent.name}`, t.tags?.length && `Tags: ${t.tags.map((x) => x.name).join(', ')}`,
        ...(t.custom_fields || []).filter((f) => f.display_value).map((f) => `${f.name}: ${f.display_value}`),
        '', t.notes || '(no description)',
        ...(stories.length ? ['', 'Comments:', ...stories.map((s) => `${s.created_by?.name || 'Someone'} (${s.created_at}): ${s.text}`)] : []),
      ].filter((l) => l !== undefined && l !== false && l !== '' || l === '');
      const text = lines.join('\n');
      fs.mkdirSync(outDir, { recursive: true });
      const screenshots = [];
      const unread = [];
      for (const a of attachments) {
        if (!a.download_url) continue;
        if (!IMAGE.test(a.name || '')) { unread.push({ url: a.name || 'an attachment', reason: 'not a picture' }); continue; }
        if (screenshots.length >= MAX_IMAGES) { unread.push({ url: a.name, reason: `only the first ${MAX_IMAGES} pictures are read` }); continue; }
        try {
          // The download address is already signed, so the token is not sent with it.
          const res = await fetchImpl(a.download_url, { signal: AbortSignal.timeout(30_000) });
          const body = Buffer.from(await res.arrayBuffer());
          if (!res.ok || body.length > MAX_BYTES) { unread.push({ url: a.name, reason: res.ok ? 'picture is too large' : `HTTP ${res.status}` }); continue; }
          const dest = path.join(outDir, `task-image-${screenshots.length + 1}${path.extname(a.name).toLowerCase() || '.png'}`);
          fs.writeFileSync(dest, body);
          screenshots.push({ file: dest, source: 'Asana attachment', from: a.name });
        } catch (err) { unread.push({ url: a.name, reason: err.message }); }
      }
      const links = [t.permalink_url, ...(text.match(/https?:\/\/[^\s)>"']+/g) || [])].filter(Boolean).map((href) => ({ href, text: '' }));
      return { title: t.name, text, url: t.permalink_url || url, needsSignIn: false, links, images: screenshots.map((s) => s.file), screenshots, unread, screenshot: null };
    },
  };
}
