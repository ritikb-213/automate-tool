import { useState } from 'react';
import { api, useApi } from '../api.js';
import { Action, Card, Field, Notice, TaskList } from '../components/ui.jsx';

export default function ProjectDetail({ id }) {
  const { data, error, reload } = useApi(`/projects/${id}`);
  const [devUrl, setDevUrl] = useState(null);
  if (error && !data) return <Notice tone="error">{error}</Notice>;
  if (!data) return <p className="muted">Loading…</p>;
  const { profile } = data;
  return (
    <>
      <h1>{data.name}</h1>
      <Card title="Details">
        <dl className="facts">
          <dt>Folder</dt><dd>{data.folder}</dd>
          <dt>Stack</dt><dd>{[...profile.frameworks, profile.typescript && 'TypeScript', profile.scss && 'SCSS'].filter(Boolean).join(', ') || 'Unknown'}</dd>
          <dt>Files</dt><dd>{profile.fileCount}{profile.truncated && ' (scan limit reached)'}</dd>
          <dt>BEM-style classes</dt><dd>{profile.bemShare}%</dd>
          <dt>Conventions</dt><dd>{profile.conventions.indent}, {profile.conventions.lineEndings}</dd>
          <dt>Design tokens</dt><dd>{profile.designTokens.join(', ') || 'None found'}</dd>
        </dl>
        <Field label="Local page URL">
          <div className="row">
            <input value={devUrl ?? data.devUrl} onChange={(e) => setDevUrl(e.target.value)} />
            <Action variant="secondary" onClick={async () => { await api(`/projects/${id}/dev-url`, { devUrl: devUrl ?? data.devUrl }); reload(); }}>Save</Action>
          </div>
        </Field>
        <Action variant="secondary" onClick={async () => { await api(`/projects/${id}/rescan`, {}); reload(); }}>Rescan project</Action>
      </Card>
      <Card title="Task history"><TaskList tasks={data.tasks} /></Card>
      <Card title="Backup history">
        {data.backups.length ? <ul className="paths">{data.backups.map((b) => <li key={b}>{b}</li>)}</ul> : <p className="muted">No backups yet.</p>}
      </Card>
    </>
  );
}
