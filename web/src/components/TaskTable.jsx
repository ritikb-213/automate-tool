import { useState } from 'react';
import { Globe, Search, Trash2 } from 'lucide-react';
import { api } from '../api.js';
import { deleteTasks, deleteWarning } from './deleteTask.js';
import { Action, CATEGORY, LABELS, Status } from './ui.jsx';
import Report from './Report.jsx';

const ACTION = {
  pending: 'Analyze', failed: 'Analyze again', reverted: 'Analyze', verified: 'Open', queued: 'Watch', analyzing: 'Watch', in_progress: 'Watch', pushed: 'Watch', verifying: 'Watch',
  awaiting_approval: 'Review & approve', ready_for_push: 'Push & verify', fixed: 'View changes', verification_failed: 'View results', verification_passed: 'View results', completed: 'View changes',
};

export default function TaskTable({ tasks, projects, reload }) {
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [category, setCategory] = useState('');
  const [selected, setSelected] = useState([]);
  const [report, setReport] = useState(null);
  const names = Object.fromEntries(projects.map((p) => [p.id, p.name]));

  const shown = tasks.filter((t) => (!status || t.status === status) && (!category || t.finding?.category === category)
    && `${t.title} ${t.description} ${t.externalId} ${names[t.projectId]}`.toLowerCase().includes(query.toLowerCase()));
  const ready = selected.filter((id) => shown.some((t) => t.id === id));

  const act = async (task) => {
    if (['pending', 'failed', 'reverted'].includes(task.status)) await api(`/tasks/${task.id}/analyze`, {});
    window.location.hash = `#/tasks/${task.id}`;
  };

  return (
    <>
      <div className="filters">
        <label className="filters__search"><Search size={14} /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search tasks" aria-label="Search tasks" /></label>
        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status">
          <option value="">All statuses</option>
          {Object.entries(LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Filter by category">
          <option value="">All categories</option>
          {Object.entries(CATEGORY).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        {ready.length > 0 && <Action onClick={async () => { await api('/tasks/fix-many', { approved: true, ids: ready }); setSelected([]); await reload(); }}>Start fixes on {ready.length} selected</Action>}
        {ready.length > 0 && <Action variant="secondary" onClick={async () => { await api('/tasks/analyze-many', { ids: ready }); setSelected([]); await reload(); }}>Analyze {ready.length} selected</Action>}
        {ready.length > 0 && <Action variant="secondary" icon={Trash2} onClick={async () => {
          const chosen = shown.filter((t) => ready.includes(t.id));
          if (!window.confirm(deleteWarning(chosen))) return;
          try { await deleteTasks(ready); } finally { setSelected([]); await reload(); }
        }}>Delete {ready.length} selected</Action>}
      </div>
      {!shown.length ? <p className="muted">No tasks to show.</p> : (
        <ul className="tasks">
          {shown.map((t) => (
            <li key={t.id} className="tasks__item">
              <input type="checkbox" aria-label={`Select ${t.title}`} checked={selected.includes(t.id)} onChange={(e) => setSelected((s) => (e.target.checked ? [...s, t.id] : s.filter((x) => x !== t.id)))} />
              <div className="tasks__main">
                <a className="tasks__title" href={`#/tasks/${t.id}`}>{t.externalId ? `#${t.externalId.replace(/^#/, '')} · ` : ''}{t.title}</a>
                <span className="muted">
                  {[names[t.projectId], t.finding && CATEGORY[t.finding.category], `created ${t.taskCreatedAt || new Date(t.createdAt).toLocaleDateString()}`, t.externalStatus && `Ticket: ${t.externalStatus}`, t.pageUrls[0]].filter(Boolean).join(' · ')}
                </span>
              </div>
              <Status value={t.status} />
              <div className="tasks__actions">
                <Action variant={t.status === 'awaiting_approval' ? 'primary' : 'secondary'} onClick={() => act(t)}>{ACTION[t.status] || 'Open'}</Action>
                {t.pageUrls[0] && <Action variant="secondary" icon={Globe} onClick={async () => { await api('/browser/open', { url: t.pageUrls[0] }); window.location.hash = '#/inspect'; }}>Website</Action>}
                <Action variant="secondary" icon={Trash2} confirm={deleteWarning([t])} onClick={async () => { await deleteTasks([t.id]); setSelected((s) => s.filter((x) => x !== t.id)); await reload(); }}>Delete</Action>
                {t.hasChanges && <button type="button" className="link-button" onClick={() => setReport(t)}>Report</button>}
              </div>
            </li>
          ))}
        </ul>
      )}
      {report && <Report taskId={report.id} title={report.title} onClose={() => setReport(null)} />}
    </>
  );
}
