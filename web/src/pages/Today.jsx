import { useState } from 'react';
import { FolderPlus, RefreshCw, Wrench } from 'lucide-react';
import { api, useApi } from '../api.js';
import AddProject from '../components/AddProject.jsx';
import { Action, Card, LABELS, Notice } from '../components/ui.jsx';

const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;

/** The home screen: today's tickets, project by project, fetched by themselves. */
export default function Today() {
  const { data, reload } = useApi(`/today?tz=${encodeURIComponent(zone)}`, 5000);
  const { data: folders, reload: reloadFolders } = useApi('/projects');
  const [adding, setAdding] = useState('');
  if (!data) return <p className="muted">Loading…</p>;
  const total = data.projects.reduce((n, p) => n + p.tickets.length, 0);
  const day = new Date(`${data.date}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
  const link = async (project, projectId) => {
    await api('/today/folder', { project, projectId });
    setAdding('');
    await Promise.all([reload(), reloadFolders()]);
  };

  return (
    <>
      <h1 className="page-title">Today’s tickets</h1>
      <p className="muted">{day}{data.fetchedAt ? ` · checked at ${new Date(data.fetchedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}</p>
      {!data.connected && <Notice tone="warn"><div>Log in to your ticket platform once, and tickets arrive here by themselves. <a href="#/signins">Log in</a></div></Notice>}
      {data.errors.map((e) => <Notice key={e} tone="danger">{e}</Notice>)}
      {data.connected && (
        <p><Action icon={RefreshCw} variant="secondary" disabled={data.loading} onClick={async () => { await api('/today/refresh', { tz: zone }); await reload(); }}>{data.loading ? 'Fetching tickets…' : 'Check again'}</Action></p>
      )}
      {data.connected && data.checked && !total && <Card><h2 className="card__title">NO TICKET TODAY</h2></Card>}
      {data.projects.map((p) => {
        const waiting = p.tickets.filter((t) => !t.task);
        return (
          <Card key={p.name} title={p.name}>
            {p.tickets.length ? (
              <ul className="found__list">
                {p.tickets.map((t) => (
                  <li key={t.key} style={{ padding: '12px 14px' }}>
                    <div>
                      <strong>{t.title}</strong>
                      {t.task && <> · <a href={`#/tasks/${t.task.id}`}>{LABELS[t.task.status] || t.task.status}</a></>}
                      <br /><span className="found__description">{t.description}</span>
                      <br /><span className="muted">Created {t.created}</span>
                    </div>
                  </li>
                ))}
              </ul>
            ) : <p><strong>NO TICKET TODAY</strong></p>}
            {p.folder && <p className="muted">Folder: <strong>{p.folder.name}</strong></p>}
            <div className="row">
              <Action icon={FolderPlus} variant="secondary" onClick={() => setAdding(adding === p.name ? '' : p.name)}>{p.folder ? 'Change Folder' : 'Add Folder'}</Action>
              <Action icon={Wrench} disabled={!p.folder || !waiting.length} onClick={async () => {
                await api('/today/fix', { approved: true, project: p.name });
                await reload();
              }}>Start Fix</Action>
            </div>
            {adding === p.name && (
              <div>
                {folders?.length > 0 && (
                  <select aria-label={`Folder for ${p.name}`} value="" onChange={(e) => e.target.value && link(p.name, e.target.value)}>
                    <option value="">Use a folder already added…</option>
                    {folders.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                  </select>
                )}
                <AddProject onAdded={(project) => link(p.name, project.id)} />
              </div>
            )}
          </Card>
        );
      })}
    </>
  );
}
