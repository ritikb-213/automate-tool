import { useState } from 'react';
import { useApi } from '../api.js';
import { Card, Status } from '../components/ui.jsx';
import Report from '../components/Report.jsx';

export default function Reports() {
  const { data: tasks } = useApi('/tasks');
  const [open, setOpen] = useState(null);
  const [project, setProject] = useState(null);
  const { data: projects } = useApi('/projects');
  const done = tasks?.filter((t) => t.hasChanges) || [];
  return (
    <>
      <h1 className="page-title">Reports</h1>
      {projects?.length > 0 && (
        <Card title="Project overview">
          <div className="row">{projects.map((p) => <button key={p.id} type="button" className="button button--secondary" onClick={() => setProject(p)}>{p.name}</button>)}</div>
        </Card>
      )}
      <Card>
        {tasks && !done.length && <p className="muted">Reports appear here once a fix has been applied.</p>}
        <ul className="tasks">
          {done.map((t) => (
            <li key={t.id} className="tasks__item">
              <div className="tasks__main">
                <a className="tasks__title" href={`#/tasks/${t.id}`}>{t.title}</a>
                <span className="muted">{t.completedAt ? `Completed ${new Date(t.completedAt).toLocaleDateString()}` : 'Not marked completed yet'}{t.shared?.map((s) => <a key={s.url} href={s.url} target="_blank" rel="noreferrer"> · {s.url}</a>)}</span>
              </div>
              <Status value={t.status} />
              <button type="button" className="button button--secondary" onClick={() => setOpen(t)}>View Report</button>
            </li>
          ))}
        </ul>
      </Card>
      {project && <Report projectId={project.id} title={project.name} onClose={() => setProject(null)} />}
      {open && <Report taskId={open.id} title={open.title} onClose={() => setOpen(null)} />}
    </>
  );
}
