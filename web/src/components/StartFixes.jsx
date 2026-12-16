import { Fragment, useState } from 'react';
import { CheckCircle2, Circle, Loader2, MinusCircle, Play, TriangleAlert, XCircle } from 'lucide-react';
import { BUSY, Card } from './ui.jsx';
import PushCard from './PushCard.jsx';

const ICON = { pending: Circle, running: Loader2, done: CheckCircle2, warn: TriangleAlert, failed: XCircle, skipped: MinusCircle };

/** The one-click button: Start Fixes Now → Starting Fixes… → Fixing… → Fixes Completed. */
export function StartButton({ task, onStart, disabled, label: idle = 'Start Fixes Now' }) {
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');
  const busy = task && BUSY.includes(task.status);
  const applied = task?.changes?.length > 0 && !task.restored;
  const done = applied && ['fixed', 'completed'].includes(task.status);
  const label = starting ? 'Starting Fixes…' : busy ? 'Working…' : done ? 'Fixes Completed' : applied ? 'Fixes applied' : idle;
  const start = async () => {
    setStarting(true);
    setError('');
    try {
      await onStart();
    } catch (e) {
      setError(e.message);
    } finally {
      setStarting(false);
    }
  };
  return (
    <span className="action">
      <button type="button" className={`button button--start${done ? ' button--done' : ''}`} onClick={start} disabled={disabled || starting || busy || applied}>
        {done ? <CheckCircle2 size={18} /> : busy || starting ? <Loader2 size={18} className="spin" /> : <Play size={18} />} {label}
      </button>
      {error && <span className="action__error" role="alert">{error}</span>}
    </span>
  );
}

/** Live progress of the run, then the list of modified files. */
export function Progress({ task, act }) {
  // The push button belongs right after "Updating CSS and UI". A ticket without a stage list shows it alone.
  if (!task.steps) return task.changes?.length && !task.restored ? <Card title="Verification"><PushCard task={task} act={act} /></Card> : null;
  const push = task.changes?.length > 0 && !task.restored;
  const finished = !BUSY.includes(task.status) && task.changes?.length > 0 && !task.restored;
  const title = !finished ? 'Progress' : task.status === 'completed' ? 'Fixes Completed' : 'Progress';
  return (
    <Card title={title}>
      <ol className="progress">
        {task.steps.filter((s) => !(push && s.key === 'push')).map((s) => {
          const Icon = ICON[s.state];
          return (
            <Fragment key={s.key}>
              <li className={`progress__item progress__item--${s.state}`}>
                <Icon size={17} className={s.state === 'running' ? 'spin' : ''} />
                <span>{s.label}{s.detail && <span className="muted"> · {s.detail}</span>}</span>
              </li>
              {push && s.key === 'style' && <li className="progress__push"><PushCard task={task} act={act} /></li>}
            </Fragment>
          );
        })}
      </ol>
      {finished && (
        <>
          <h3>Modified files</h3>
          <ul>{task.changes.map((c) => <li key={c.path}><strong>{c.path}</strong>{c.reason && `: ${c.reason}`}</li>)}</ul>
          <p className="muted">Saved in your project folder. Nothing was committed or pushed. Review the changes in VS Code’s Source Control view.</p>
        </>
      )}
    </Card>
  );
}
