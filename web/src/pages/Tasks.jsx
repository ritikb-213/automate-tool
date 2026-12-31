import { useState } from 'react';
import { DownloadCloud } from 'lucide-react';
import { api, readFile, useApi } from '../api.js';
import { Action, Card, Field, Notice } from '../components/ui.jsx';
import PlatformLogin from '../components/PlatformLogin.jsx';
import PlatformTabs from '../components/PlatformTabs.jsx';
import TaskTable from '../components/TaskTable.jsx';
import { openInEditor } from '../editor.js';

function ProjectSelect({ projects, value, onChange }) {
  return (
    <select value={value} onChange={(e) => {
      onChange(e.target.value);
      // Keeps VS Code on the folder selected here.
      if (e.target.value) openInEditor(e.target.value).catch((err) => window.alert(err.message));
    }} aria-label="Project">
      <option value="">Choose a project…</option>
      {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
    </select>
  );
}

function ManualTask({ projects, reload }) {
  const [projectId, setProject] = useState('');
  const [form, setForm] = useState({ title: '', description: '', url: '' });
  const [files, setFiles] = useState([]);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  return (
    <details className="fold">
      <summary>Add a task by hand</summary>
      <Field label="Project"><ProjectSelect projects={projects} value={projectId} onChange={setProject} /></Field>
      <Field label="Task title"><input value={form.title} onChange={set('title')} /></Field>
      <Field label="What is wrong or what should change?"><textarea rows={4} value={form.description} onChange={set('description')} /></Field>
      <Field label="Website address (optional)" hint="Leave empty to use the project’s address."><input value={form.url} onChange={set('url')} /></Field>
      <Field label="Screenshots (optional)"><input type="file" accept="image/*" multiple onChange={(e) => setFiles([...e.target.files])} /></Field>
      <Action disabled={!projectId || !form.description.trim()} onClick={async () => {
        const attachments = await Promise.all(files.map((f) => readFile(f, 'screenshot')));
        const url = form.url.trim() && !/^https?:\/\//i.test(form.url) ? `https://${form.url.trim()}` : form.url.trim();
        await api('/tasks', { projectId, title: form.title, description: form.description, pageUrls: url ? [url] : [], attachments });
        setForm({ title: '', description: '', url: '' });
        setFiles([]);
        await reload();
      }}>Add task</Action>
    </details>
  );
}

export default function Tasks({ state, reload: reloadState }) {
  const { data: tasks, reload } = useApi('/tasks', 4000);
  const { data: projects } = useApi('/projects');
  const { data: found, reload: reloadFound } = useApi('/platforms/found', 5000);
  const [key, setKey] = useState('opusmaker');
  const [projectId, setProject] = useState('');
  const [picked, setPicked] = useState(null);
  const [analyze, setAnalyze] = useState(null);
  if (!tasks || !projects || !state) return <p className="muted">Loading…</p>;

  const platform = state.platforms.find((p) => p.key === key);
  const items = (found || []).filter((t) => t.platform === key);
  const fresh = items.filter((t) => !t.imported);
  const keys = picked ?? fresh.map((t) => t.key);
  const chosenProject = projectId || (projects.length === 1 ? projects[0].id : '');

  return (
    <>
      <h1 className="page-title">Tickets</h1>
      <Card title="Platform">
        <PlatformTabs platforms={state.platforms} value={key} onChange={(k) => { setKey(k); setPicked(null); }} />
        <PlatformLogin key={key} platform={platform} reload={reloadState} />
        <p className="muted">Read tasks sends the text of the page at this address to Claude to pick out the tasks. Nothing on {platform.name} is changed.</p>
        <Action icon={DownloadCloud} variant="secondary" disabled={platform.signingIn || !platform.url} onClick={async () => {
          await api(`/platforms/${key}/read`, {});
          setPicked(null);
          await Promise.all([reloadFound(), reloadState()]);
        }}>Read tasks</Action>
        {items.length > 0 && (
          <div className="found">
            <h3>Found {items.length} task(s)</h3>
            <ul className="found__list">
              {items.map((t) => (
                <li key={t.key}>
                  <label className="check">
                    <input type="checkbox" disabled={t.imported} checked={!t.imported && keys.includes(t.key)} onChange={(e) => setPicked(e.target.checked ? [...keys, t.key] : keys.filter((k) => k !== t.key))} />
                    <span><strong>{t.id && `#${t.id.replace(/^#/, '')} `}{t.title}</strong> {t.imported && <em>(already imported)</em>}<br />
                      <span className="muted">{[t.created, t.status, t.project, t.websiteUrl].filter(Boolean).join(' · ')}</span><br />
                      <span className="found__description">{t.description}</span></span>
                  </label>
                </li>
              ))}
            </ul>
            {!projects.length && <Notice tone="warn"><a href="#/projects">Add your project folder first</a>, then import.</Notice>}
            <div className="row">
              <ProjectSelect projects={projects} value={chosenProject} onChange={setProject} />
              <label className="check"><input type="checkbox" checked={analyze ?? state.settings.autoAnalyze} onChange={(e) => setAnalyze(e.target.checked)} /> Analyze them now</label>
              <Action disabled={!chosenProject || !keys.length} onClick={async () => {
                await api('/platforms/import', { approved: true, projectId: chosenProject, keys, analyze: analyze ?? state.settings.autoAnalyze });
                await Promise.all([reload(), reloadFound(), reloadState()]);
              }}>Import selected</Action>
            </div>
          </div>
        )}
      </Card>
      <Card title="Your tasks">
        <ManualTask projects={projects} reload={reload} />
        <TaskTable tasks={tasks} projects={projects} reload={reload} />
      </Card>
    </>
  );
}
