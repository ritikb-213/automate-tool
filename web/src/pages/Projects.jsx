import { useState } from 'react';
import { RotateCcw, Trash2 } from 'lucide-react';
import { forget } from '../components/deleteTask.js';
import { openInEditor } from '../editor.js';
import { api, useApi } from '../api.js';
import { Action, Card } from '../components/ui.jsx';
import AddProject from '../components/AddProject.jsx';
import FileExplorer from '../components/FileExplorer.jsx';

/** Removed projects stay here until the person restores them or deletes them for good. */
function Deleted({ list, reload }) {
  if (!list?.length) return null;
  return (
    <Card title="Recently deleted">
      {list.map((p) => (
        <div key={p.id} className="row">
          <span className="grow"><strong>{p.name}</strong> <span className="muted">deleted {new Date(p.deletedAt).toLocaleDateString()}</span></span>
          <Action variant="secondary" icon={RotateCcw} onClick={async () => { await api(`/deleted-projects/${p.id}/restore`, {}); await reload(); }}>Restore</Action>
          <Action variant="secondary" icon={Trash2} confirm={`Delete “${p.name}” forever? Its tickets and saved files are removed. This cannot be undone.`}
            onClick={async () => { await api(`/deleted-projects/${p.id}/forever`, { approved: true }); forget(p.id); await reload(); }}>Delete forever</Action>
        </div>
      ))}
    </Card>
  );
}

function Project({ project, reload, hosted }) {
  const [url, setUrl] = useState(project.devUrl);
  const [files, setFiles] = useState(false);
  return (
    <Card title={project.name} actions={(
      <span className="row">
        {hosted && <a className="button button--secondary" href={`/api/projects/${project.id}/patch`}>Download changes (.patch)</a>}
        <Action variant="secondary" onClick={() => openInEditor(project.id, hosted, { ask: true })}>Open in VS Code</Action>
        <button type="button" className="button button--secondary" onClick={() => setFiles((f) => !f)}>{files ? 'Hide files' : 'Show files'}</button>
        <Action
          variant="secondary" icon={Trash2}
          confirm={`Remove “${project.name}” from TaskFixer?\n\nIt moves to “Recently deleted” with its tickets and files, and you can restore it.`}
          onClick={async () => { await api(`/projects/${project.id}/delete`, { approved: true }); await reload(); }}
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
  const { data, reload: reloadProjects } = useApi('/projects');
  const { data: deleted, reload: reloadDeleted } = useApi('/deleted-projects');
  const reload = async () => { await reloadProjects(); await reloadDeleted(); };
  const { data: state } = useApi('/state');
  return (
    <>
      <h1 className="page-title">Projects</h1>
      <Card title="Add a project"><AddProject onAdded={reload} /></Card>
      {data?.map((p) => <Project key={`${p.id}-${p.devUrl}`} project={p} reload={reload} hosted={!!state?.hosted} />)}
      <Deleted list={deleted} reload={reload} />
    </>
  );
}
