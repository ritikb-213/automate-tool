import { useState } from 'react';
import { api, useApi } from '../api.js';
import { Action, Card, Notice } from '../components/ui.jsx';
import { clearImport, readImport } from '../ticketButton.js';

/** Tickets sent by the bookmark button. The person chooses which to add, and to which project. */
export default function ImportTickets() {
  const [items] = useState(readImport);
  const { data: projects } = useApi('/projects');
  const { data: tasks } = useApi('/tasks');
  const [projectId, setProject] = useState('');
  const [picked, setPicked] = useState(null);
  if (!projects || !tasks) return <p className="muted">Loading…</p>;
  if (!items.length) return <Card title="Tickets from OpusMaker"><p className="muted">Nothing to add. Click the bookmark on your OpusMaker Tasks page.</p></Card>;

  const have = new Set(tasks.filter((t) => t.platform === 'opusmaker').map((t) => t.title));
  const chosen = picked ?? items.map((t, i) => (have.has(t.title) ? null : i)).filter((i) => i !== null);
  const project = projectId || (projects.length === 1 ? projects[0].id : '');
  return (
    <>
      <h1 className="page-title">Tickets from OpusMaker</h1>
      <Card title={`${items.length} ticket(s) received`}>
        <ul className="found__list">
          {items.map((t, i) => (
            <li key={`${t.url}${t.title}`}>
              <label className="check">
                <input type="checkbox" disabled={have.has(t.title)} checked={!have.has(t.title) && chosen.includes(i)} onChange={(e) => setPicked(e.target.checked ? [...chosen, i] : chosen.filter((n) => n !== i))} />
                <span><strong>{t.title}</strong> {have.has(t.title) && <em>(already added)</em>}<br /><span className="muted">{t.project}</span><br /><span className="found__description">{t.description}</span></span>
              </label>
            </li>
          ))}
        </ul>
        {!projects.length && <Notice tone="warn"><a href="#/projects">Add your project first</a>, then click the bookmark again.</Notice>}
        <div className="row">
          <select value={project} onChange={(e) => setProject(e.target.value)} aria-label="Project">
            <option value="">Choose a project…</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <Action disabled={!project || !chosen.length} onClick={async () => {
            for (const i of chosen) {
              const t = items[i];
              await api('/tasks', { projectId: project, platform: 'opusmaker', title: t.title, description: t.description || t.title,
                external: { key: t.url, id: t.title.match(/^#(\d+)/)?.[1] || '', project: t.project, sourceUrl: t.url } });
            }
            clearImport();
            window.location.hash = '#/tasks';
          }}>Add to TaskFixer</Action>
        </div>
      </Card>
    </>
  );
}
