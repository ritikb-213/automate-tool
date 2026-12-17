import { useState } from 'react';
import { api, useApi } from '../api.js';
import { Action, Card, Notice, Status } from '../components/ui.jsx';
import { ProtectedAsset, ProtectedAssetLink } from '../components/ProtectedAsset.jsx';

const List = ({ title, items }) =>
  items?.length ? (
    <div className="list">
      <h3 className="list__title">{title}</h3>
      <ul>{items.map((item) => <li key={item}>{item}</li>)}</ul>
    </div>
  ) : null;

const Diff = ({ item }) => (
  <details className="diff">
    <summary className="diff__summary">
      <span className="diff__path">{item.action === 'create' ? 'New: ' : ''}{item.path}</span>
      <span className="diff__reason">{item.reason}</span>
      {item.risks.length > 0 && <span className="diff__risk">Risk: {item.risks.join('; ')}</span>}
    </summary>
    <pre className="diff__code">
      {item.diff.split('\n').slice(2).map((line, i) => (
        <span key={i} className={`diff__line${line[0] === '+' ? ' diff__line--added' : line[0] === '-' ? ' diff__line--removed' : ''}`}>{line}{'\n'}</span>
      ))}
    </pre>
  </details>
);

function Screens({ task }) {
  const url = (file) => `/files/${task.id}/${file}`;
  return (
    <Card title="Before and After">
      {task.before.map((shot, i) => {
        const after = task.after?.[i];
        return (
          <div key={shot.file} className="compare">
            <h3 className="compare__title">
              {shot.viewport} — {shot.url}
              {after?.changedPercent !== undefined && <span className="muted"> ({after.changedPercent}% of pixels changed)</span>}
            </h3>
            <div className="compare__grid">
              {[['Before', shot.file], ['After', after?.file], ['Difference', after?.diffFile]].map(([label, file]) => (
                <figure key={label} className="compare__shot">
                  <figcaption>{label}</figcaption>
                  {file ? (
                    <ProtectedAsset linkClassName="compare__image-link" className="compare__image" src={url(file)} alt={`${label} ${shot.viewport}`} />
                  ) : <p className="muted">Not captured</p>}
                </figure>
              ))}
            </div>
          </div>
        );
      })}
      <p className="muted">Links open on this computer only. Screenshots are not uploaded anywhere.</p>
    </Card>
  );
}

export default function TaskDetail({ id }) {
  const { data: task, error, reload } = useApi(`/tasks/${id}`, 2000);
  const [answers, setAnswers] = useState('');
  const [allowRisky, setAllowRisky] = useState(false);
  if (!task) return error ? <Notice tone="error">{error}</Notice> : <p className="muted">Loading…</p>;

  const busy = task.status === 'processing';
  const post = (action, body = {}) => async () => {
    await api(`/tasks/${id}/${action}`, body);
    setTimeout(reload, 300);
  };
  const risky = task.plan?.some((p) => p.risks.length);
  const applied = task.changes?.length > 0;

  return (
    <>
      <header className="page-header">
        <h1>{task.title}</h1>
        <Status value={task.status} />
      </header>
      <p className="muted">
        <a href={`#/projects/${task.project.id}`}>{task.project.name}</a> — {task.project.folder}
        {task.taskUrl && <> · <a href={task.taskUrl} target="_blank" rel="noreferrer">Task link</a></>}
      </p>
      {task.error && <Notice tone="error">{task.error}</Notice>}

      {task.summary && (
        <Card title="Summary">
          <p className="summary">{task.summary}</p>
          <dl className="facts">
            <dt>Task</dt><dd>{task.taskUrl || 'Described in notes'}</dd>
            <dt>Project</dt><dd>{task.project.folder}</dd>
            <dt>Backup</dt><dd>{task.backup?.dir}</dd>
            <dt>Screenshots</dt>
            <dd>
              {[...task.before, ...(task.after || [])].filter((s) => s.file && s.viewport === 'desktop').map((s) => (
                <ProtectedAssetLink key={s.file} className="summary__link" src={`/files/${task.id}/${s.file}`}>{s.file}</ProtectedAssetLink>
              ))}
            </dd>
          </dl>
          {task.status === 'needs_review' && <Action onClick={post('accept')}>I checked it — mark completed</Action>}
        </Card>
      )}

      {task.questions?.length > 0 && !applied && (
        <Card title="Questions for you">
          <ul>{task.questions.map((q) => <li key={q}>{q}</li>)}</ul>
          <textarea rows="3" value={answers} onChange={(e) => setAnswers(e.target.value)} />
          <Action disabled={!answers.trim()} onClick={post('analyze', { answers })}>Answer and analyze again</Action>
        </Card>
      )}

      {task.analysis && (
        <Card title="Analysis">
          <p>{task.analysis.expectedOutcome}</p>
          <p className="muted">{task.analysis.types.join(', ')}</p>
          <List title="Requirements" items={task.analysis.requirements} />
          <List title="Issues found" items={task.analysis.issues} />
          <List title="Risks noted" items={task.risks} />
        </Card>
      )}

      {(task.changes?.length || task.plan?.length) > 0 && (
        <Card title={applied ? 'Modified files' : 'Proposed changes (nothing modified yet)'}>
          {(applied ? task.changes : task.plan).map((item) => <Diff key={item.path} item={item} />)}
          {task.status === 'awaiting_approval' && (
            <div className="approval">
              {risky && (
                <label className="check">
                  <input type="checkbox" checked={allowRisky} onChange={(e) => setAllowRisky(e.target.checked)} />
                  I reviewed the risks above and approve these changes
                </label>
              )}
              <Action disabled={risky && !allowRisky} onClick={post('approve', { allowRisky })}>Back up and apply</Action>
            </div>
          )}
        </Card>
      )}

      {task.before?.length > 0 && <Screens task={task} />}

      {task.validation?.length > 0 && (
        <Card title="Validation results">
          <ul className="checks">
            {task.validation.map((c, i) => (
              <li key={i} className={`checks__item checks__item--${c.status}`}>
                <strong>{c.status.toUpperCase()}</strong> {c.name} — {c.file} {c.detail && <span className="muted">{c.detail}</span>}
              </li>
            ))}
          </ul>
          {task.review && (
            <>
              <List title="Screenshot review: not met" items={task.review.notMet} />
              <List title="Possible regressions" items={task.review.regressions} />
              <p className="muted">{task.review.notes}</p>
            </>
          )}
          <p className="muted">Interactive flows are not clicked through automatically. Test them yourself before pushing.</p>
        </Card>
      )}

      {applied && !task.restored && task.scripts.length > 0 && (
        <Card title="Project commands">
          <p className="muted">These run code from your project. Check the command before running it.</p>
          {task.scripts.map((s) => (
            <div key={s.name} className="command">
              <code>{s.name}: {s.command}</code>
              {s.blocked ? <span className="muted">Not run: {s.blocked}</span>
                : <Action variant="secondary" disabled={busy} onClick={post('command', { name: s.name })}>Run</Action>}
            </div>
          ))}
          {task.commands?.map((c) => (
            <details key={c.at}><summary>{c.name}: {c.ok ? 'passed' : 'failed'}</summary><pre className="diff__code">{c.output}</pre></details>
          ))}
        </Card>
      )}

      {task.backup && (
        <Card title="Backup and restore">
          <p className="paths">{task.backup.dir}</p>
          <p className="muted">{task.backup.fileCount} files verified. Not included: {task.backup.skipped.join(', ') || 'nothing'}.</p>
          {task.restoreConflicts?.length > 0 && <Notice tone="warn">Edited after the task, so left as they are: {task.restoreConflicts.join(', ')}</Notice>}
          <div className="row">
            <Action variant="danger" disabled={busy || task.restored} onClick={post('restore', { mode: 'task' })}>Undo this task’s changes</Action>
            <Action variant="secondary" disabled={busy} onClick={async () => {
              if (window.confirm('Put every file back to how it was before this task? Later edits are copied to a safety backup first.')) await post('restore', { mode: 'full' })();
            }}>Restore whole backup</Action>
          </div>
        </Card>
      )}

      <Card title="Progress and change history">
        <ol className="log">
          {task.log.map((entry, i) => <li key={i}><time>{new Date(entry.at).toLocaleTimeString()}</time> {entry.message}</li>)}
        </ol>
        {!busy && !applied && <Action variant="secondary" onClick={post('analyze')}>{task.analysis ? 'Analyze again' : 'Analyze task'}</Action>}
        {!busy && task.restored && <Action variant="secondary" onClick={post('analyze')}>Analyze again</Action>}
      </Card>
    </>
  );
}
