import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { forget } from '../components/deleteTask.js';
import { api, useApi } from '../api.js';
import { Action, Card } from '../components/ui.jsx';
import AddProject from '../components/AddProject.jsx';
import FileExplorer from '../components/FileExplorer.jsx';

function Project({ project, reload, hosted }) {
  const [url, setUrl] = useState(project.devUrl);
  const [files, setFiles] = useState(false);
  return (
    <Card title={project.name} actions={(
      <span className="row">
        {hosted
          ? <a className="button button--secondary" href={`/api/projects/${project.id}/patch`}>Download changes (.patch)</a>
          : <Action variant="secondary" onClick={() => api(`/projects/${project.id}/open`, {})}>Open in VS Code</Action>}
        <button type="button" className="button button--secondary" onClick={() => setFiles((f) => !f)}>{files ? 'Hide files' : 'Show files'}</button>
        <Action
          variant="secondary" icon={Trash2}
          confirm={`Remove “${project.name}” from TaskFixer?\n\nAll of its tasks are deleted with everything saved for them. This cannot be undone.\n\nThe folder ${project.folder} and its files are not changed.`}
          onClick={async () => { await api(`/projects/${project.id}/delete`, { approved: true }); forget(project.id); await reload(); }}
        >Remove Project</Action>
      </span>
    )}>
      <p className="muted">{project.folder} · {project.frameworks.join(', ') || 'unknown technology'} · {project.fileCount} files</p>
      <div className="row">
        <input className="grow" value={url} aria-label={`Website address for ${project.name}`} placeholder="Website address" onChange={(e) => setUrl(e.target.value)} />
        <Action variant="secondary" disabled={url === project.devUrl} onClick={async () => { await api(`/projects/${project.id}`, { devUrl: url }); await reload(); }}>Save address</Action>
      </div>
      {files && <FileExplorer projectId={project.id} />}
    </Card>
  );
}

export default function Projects() {
  const { data, reload } = useApi('/projects');
  const { data: state } = useApi('/state');
  return (
    <>
      <h1 className="page-title">Projects</h1>
      <Card title="Add a project"><AddProject onAdded={reload} /></Card>
      {data?.map((p) => <Project key={`${p.id}-${p.devUrl}`} project={p} reload={reload} hosted={!!state?.hosted} />)}
    </>
  );
}
