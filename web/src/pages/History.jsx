import { useState } from 'react';
import { useApi } from '../api.js';
import { Card, Field, Notice, TaskList } from '../components/ui.jsx';

const FILTERS = [['', 'All'], ['pending', 'Pending'], ['awaiting_approval', 'Needs approval'], ['processing', 'Processing'], ['needs_review', 'Needs review'], ['completed', 'Completed'], ['failed', 'Failed'], ['restored', 'Restored']];

export default function History() {
  const [project, setProject] = useState('');
  const [status, setStatus] = useState('');
  const tasks = useApi('/tasks', 4000);
  const projects = useApi('/projects');
  const shown = (tasks.data || []).filter((t) => (!project || t.projectId === project) && (!status || t.status === status));
  return (
    <>
      <h1>Task history</h1>
      {tasks.error && <Notice tone="error">{tasks.error}</Notice>}
      <Card>
        <div className="row">
          <Field label="Project">
            <select value={project} onChange={(e) => setProject(e.target.value)}>
              <option value="">All projects</option>
              {(projects.data || []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </Field>
          <Field label="Status">
            <select value={status} onChange={(e) => setStatus(e.target.value)}>
              {FILTERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </Field>
        </div>
        <TaskList tasks={shown} />
      </Card>
    </>
  );
}
