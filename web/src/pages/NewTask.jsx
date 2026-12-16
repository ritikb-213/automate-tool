import { useState } from 'react';
import { api, readFile, useApi } from '../api.js';
import AddProjectForm from '../components/AddProjectForm.jsx';
import { Action, Card, Field, Notice } from '../components/ui.jsx';

export default function NewTask() {
  const { data: projects, error, reload } = useApi('/projects');
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ projectId: '', taskUrl: '', description: '', figmaUrl: '', pages: '', selector: '' });
  const [shots, setShots] = useState([]);
  const [designs, setDesigns] = useState([]);
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const project = projects?.find((p) => p.id === form.projectId);
  const showAdd = adding || projects?.length === 0;

  const onAdded = async (added) => {
    await reload();
    setForm((f) => ({ ...f, projectId: added.id }));
    setAdding(false);
  };

  const submit = async () => {
    if (!form.projectId) throw new Error('Select a project');
    const attachments = await Promise.all([
      ...shots.map((f) => readFile(f, 'screenshot')),
      ...designs.map((f) => readFile(f, 'figma')),
    ]);
    const task = await api('/tasks', { ...form, pageUrls: form.pages.split('\n'), attachments });
    await api(`/tasks/${task.id}/analyze`, {});
    window.location.hash = `#/tasks/${task.id}`;
  };

  return (
    <>
      <h1>New task</h1>
      {error && <Notice tone="error">{error}</Notice>}
      {showAdd && (
        <Card title="Add project folder">
          {projects?.length === 0 && <Notice>You have no projects yet. Add one here and it will be selected below.</Notice>}
          <AddProjectForm onAdded={onAdded} />
        </Card>
      )}
      <Card>
        <Field label="Task URL"><input value={form.taskUrl} onChange={set('taskUrl')} placeholder="https://…" /></Field>
        <Field label="Project folder">
          <select value={form.projectId} onChange={set('projectId')}>
            <option value="">Select a project</option>
            {(projects || []).map((p) => <option key={p.id} value={p.id}>{p.name} — {p.folder}</option>)}
          </select>
        </Field>
        {!showAdd && <p><button type="button" className="button button--secondary" onClick={() => setAdding(true)}>+ Add project folder</button></p>}
        <Field label="Figma frame link (optional)" hint="Read-only. Needs FIGMA_TOKEN in .env."><input value={form.figmaUrl} onChange={set('figmaUrl')} /></Field>
        <Field label="Notes (optional, or the whole task if there is no URL)"><textarea rows="4" value={form.description} onChange={set('description')} /></Field>
        <Field label="Pages to check, one URL per line (optional)" hint={project?.devUrl ? `Empty uses ${project.devUrl}` : 'Required before changes can be applied.'}>
          <textarea rows="2" value={form.pages} onChange={set('pages')} />
        </Field>
        <Field label="CSS selector to screenshot (optional)" hint="Empty captures the full page."><input value={form.selector} onChange={set('selector')} placeholder=".task-card" /></Field>
        <div className="row">
          <Field label="Attach screenshots"><input type="file" accept="image/*" multiple onChange={(e) => setShots([...e.target.files])} /></Field>
          <Field label="Attach Figma exports (PNG)"><input type="file" accept="image/*" multiple onChange={(e) => setDesigns([...e.target.files])} /></Field>
        </div>
        <Action onClick={submit}>Start analysis</Action>
        <p className="muted">Analysis only reads. You approve the change list before any file is modified.</p>
      </Card>
    </>
  );
}
