import { useState } from 'react';
import { Plus, X } from 'lucide-react';
import { api, readFile } from '../api.js';
import { Action, Card, Field } from './ui.jsx';
import PlatformLogin from './PlatformLogin.jsx';
import { StartButton } from './StartFixes.jsx';
import AddProject from './AddProject.jsx';
import { openInEditor } from '../editor.js';
import PlatformTabs from './PlatformTabs.jsx';
import Screenshots from './Screenshots.jsx';

const withScheme = (value) => (value && !/^https?:\/\//i.test(value) ? `https://${value}` : value);
const siteOf = (value) => { try { return new URL(withScheme(value)); } catch { return null; } };
let rows = 0;
const blank = (platform = 'opusmaker', projectId = '') => {
  rows += 1;
  // copiedFrom: the link whose request is already in the box, so it is not copied twice.
  return { id: rows, platform, projectId, link: '', figma: '', text: '', copiedFrom: '', title: '', readId: '', screenshots: [], unread: [], pasted: [] };
};
const ready = (t, projectId) => projectId && (t.link.trim() || t.text.trim());

function Ticket({ ticket, number, many, projects, platforms, update, remove, reloadState }) {
  const [status, setStatus] = useState('');
  const current = platforms.find((p) => p.key === ticket.platform);
  const url = withScheme(ticket.link.trim());
  const projectId = ticket.projectId || (projects.length === 1 ? projects[0].id : '');

  const changeLink = (value) => {
    // The link shows which platform it is from.
    const host = siteOf(value.trim())?.host;
    const match = host && platforms.find((p) => siteOf(p.url)?.host === host);
    update({
      link: value, ...(match ? { platform: match.key } : {}),
      // A request copied from another link no longer belongs here.
      ...(ticket.copiedFrom ? { text: '', copiedFrom: '', title: '', readId: '', screenshots: [], unread: [] } : {}),
    });
  };
  const select = (id) => {
    update({ projectId: id });
    // Keeps VS Code on the folder selected here. A failure is shown when fixing starts.
    if (id) openInEditor(id).catch((e) => window.alert(e.message));
  };
  const copy = async () => {
    setStatus('Reading the ticket…');
    try {
      const found = await api('/tickets/read', { platform: ticket.platform, url });
      update({
        text: [ticket.text.trim(), found.request].filter(Boolean).join('\n\n'), title: found.title, copiedFrom: url,
        readId: found.readId, screenshots: found.screenshots, unread: found.unread,
      });
    } finally {
      setStatus('');
      await reloadState();
    }
  };
  // A screenshot pasted straight into the box travels with the ticket.
  const paste = async (e) => {
    const files = [...e.clipboardData.items].filter((i) => i.type.startsWith('image/')).map((i) => i.getAsFile()).filter(Boolean);
    if (!files.length) return;
    e.preventDefault();
    const added = await Promise.all(files.map(async (f, i) => ({ ...await readFile(f, 'screenshot'), name: `pasted-${Date.now()}-${i}.${f.type.split('/')[1]}`, preview: URL.createObjectURL(f) })));
    update({ pasted: [...ticket.pasted, ...added] });
  };

  return (
    <div className={many ? 'ticket ticket--boxed' : 'ticket'}>
      {many && (
        <div className="card__head">
          <h3 className="ticket__title">Ticket {number}</h3>
          <button type="button" className="icon-button" aria-label={`Remove ticket ${number}`} onClick={remove}><X size={16} /></button>
        </div>
      )}
      <PlatformTabs platforms={platforms} value={ticket.platform} onChange={(platform) => update({ platform })} />
      <Field label="Project folder">
        <select value={projectId} onChange={(e) => select(e.target.value)}>
          <option value="">Choose a project…</option>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.folder})</option>)}
        </select>
      </Field>
      <Field label="Ticket link" hint="TaskFixer only reads the ticket. Nothing on it is clicked, typed or changed.">
        <input value={ticket.link} onChange={(e) => changeLink(e.target.value)} placeholder="https://…" />
      </Field>
      {current && !current.connected && (!many || ticket.link.trim()) && (
        <div className="fold">
          <p className="muted">Not logged in to {current.name}. Log in here if the ticket link needs it.</p>
          <PlatformLogin key={current.key} platform={{ ...current, url: current.url || (siteOf(ticket.link.trim()) ? `${siteOf(ticket.link.trim()).origin}/` : '') }} reload={reloadState} checkUrl={ticket.link.trim() ? url : ''} />
        </div>
      )}
      <Field label="Figma Design Link (optional)" hint="Link to one frame. The website is compared with it before UI changes.">
        <input value={ticket.figma} onChange={(e) => update({ figma: e.target.value })} placeholder="https://www.figma.com/design/…?node-id=…" />
      </Field>
      <Field label="Client ticket" hint={ticket.copiedFrom ? 'Copied from your link.' : 'Filled in from the link when you start. Without a link, paste the request here. You can paste screenshots too.'}>
        <textarea rows={many ? 3 : 6} value={ticket.text} placeholder="Filled in automatically" onChange={(e) => update({ text: e.target.value })} onPaste={paste} />
      </Field>
      <Screenshots items={[...ticket.screenshots, ...ticket.pasted.map((p) => ({ url: p.preview, source: 'pasted by you' }))]} unread={ticket.unread} />
      <Action variant="secondary" disabled={!url || !!status} onClick={copy}>{status || 'Copy request only'}</Action>
    </div>
  );
}

/** Paste a ticket link and press Start Fixes Now. "Work on More Tickets" starts several side by side. */
export default function QuickTicket({ projects, platforms, reload, reloadState, onStarted }) {
  const [tickets, setTickets] = useState(() => [blank()]);
  const many = tickets.length > 1;
  const projectOf = (t) => t.projectId || (projects.length === 1 ? projects[0].id : '');
  const update = (id) => (changes) => setTickets((all) => all.map((t) => (t.id === id ? { ...t, ...changes } : t)));
  const start = async () => {
    const { ids } = await api('/run', {
      approved: true,
      tickets: tickets.map((t) => ({
        projectId: projectOf(t), platform: t.platform, link: withScheme(t.link.trim()), figma: withScheme(t.figma.trim()), text: t.text, title: t.title, readId: t.readId,
        attachments: t.pasted.map(({ preview, ...file }) => file),
      })),
    });
    setTickets([blank()]);
    if (ids.length === 1) window.location.hash = `#/tasks/${ids[0]}`;
    else await onStarted?.();
  };

  return (
    <Card title={many ? 'Fix client tickets' : 'Fix a client ticket'}>
      {!projects.length ? (
        <>
          <p className="muted">First add your project.</p>
          <AddProject onAdded={reload} />
        </>
      ) : (
        <>
          {tickets.map((t, i) => (
            <Ticket key={t.id} ticket={t} number={i + 1} many={many} projects={projects} platforms={platforms} reloadState={reloadState}
              update={update(t.id)} remove={() => setTickets((all) => all.filter((x) => x.id !== t.id))} />
          ))}
          <div className="row row--spaced">
            <StartButton label={many ? `Start all ${tickets.length} tickets` : undefined} disabled={!tickets.every((t) => ready(t, projectOf(t)))} onStart={start} />
            <button type="button" className="button button--secondary" onClick={() => setTickets((all) => [...all, blank(all.at(-1).platform, all.at(-1).projectId)])}><Plus size={15} /> Work on More Tickets</button>
            <AddProject onAdded={reload} />
          </div>
        </>
      )}
    </Card>
  );
}
