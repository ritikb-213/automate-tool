import { Loader2, TriangleAlert } from 'lucide-react';
import { BUSY, Card, Status } from './ui.jsx';

const WAITING = ['ready_for_push', 'awaiting_approval', 'verification_failed', 'verification_passed'];

/** Every ticket that is running or waiting for you, from all platforms and projects. */
export default function Running({ tasks, projects, platforms }) {
  const open = tasks.filter((t) => BUSY.includes(t.status) || WAITING.includes(t.status) || (t.error && ['failed', 'pending'].includes(t.status)));
  if (!open.length) return null;
  const names = Object.fromEntries(projects.map((p) => [p.id, p.name]));
  const from = Object.fromEntries(platforms.map((p) => [p.key, p.name]));
  const running = open.filter((t) => BUSY.includes(t.status)).length;
  return (
    <Card title={`Multi-task workspace · ${running} active, ${open.length - running} waiting for you`}>
      <ul className="tasks">
        {open.map((t) => (
          <li key={t.id} className="tasks__item">
            {BUSY.includes(t.status) ? <Loader2 size={17} className="spin" /> : <TriangleAlert size={17} className="muted" />}
            <div className="tasks__main">
              <a className="tasks__title" href={`#/tasks/${t.id}`}>{t.title}</a>
              <span className="muted">
                {[from[t.platform] || 'By hand', names[t.projectId], BUSY.includes(t.status) && t.progress && `step ${t.progress}`, BUSY.includes(t.status) && (t.step || t.lastMessage)].filter(Boolean).join(' · ')}
              </span>
              {t.error && !BUSY.includes(t.status) && <span className="action__error">{t.error}</span>}
              {t.overlaps?.length > 0 && <span className="muted">Shares files with: {t.overlaps.map((o) => o.title).join(', ')}</span>}
            </div>
            <Status value={t.status} />
            <a className="button button--secondary" href={`#/tasks/${t.id}`}>Open</a>
          </li>
        ))}
      </ul>
    </Card>
  );
}
