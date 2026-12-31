import { useState } from 'react';
import { Check, Globe, RotateCcw, Search, Trash2, X } from 'lucide-react';
import { api, useApi } from '../api.js';
import SaveToFolder from '../components/SaveToFolder.jsx';
import { allow } from '../saveToFolder.js';
import { openInEditor } from '../editor.js';
import { Action, BUSY, CATEGORY, Card, Notice, Status } from '../components/ui.jsx';
import BrowserView from '../components/BrowserView.jsx';
import TicketChat from '../components/TicketChat.jsx';
import TerminalPanel from '../components/TerminalPanel.jsx';
import FigmaLink from '../components/FigmaLink.jsx';
import { deleteTasks, deleteWarning } from '../components/deleteTask.js';
import Screenshots from '../components/Screenshots.jsx';
import PlatformLogin from '../components/PlatformLogin.jsx';
import FileExplorer from '../components/FileExplorer.jsx';
import Report from '../components/Report.jsx';
import Results from '../components/Results.jsx';
import { Progress, StartButton } from '../components/StartFixes.jsx';

const VERDICT = { verified: 'Confirmed on the website or in the code', not_reproduced: 'Not found', cannot_verify: 'Could not be confirmed' };

const Diff = ({ item }) => (
  <details className="diff" open>
    <summary><strong>{item.action === 'create' ? 'New file: ' : ''}{item.path}</strong> <span className="muted">{item.reason}</span></summary>
    <pre className="code">
      {item.diff.split('\n').filter((_, i, all) => i >= all.findIndex((x) => x.startsWith('@@'))).map((line, i) => (
        <span key={i} className={`code__line${line[0] === '+' ? ' code__line--added' : line[0] === '-' ? ' code__line--removed' : ''}`}>{line || ' '}</span>
      ))}
    </pre>
  </details>
);

/** What Claude understood before writing any code. */
function Understanding({ analysis }) {
  if (!analysis?.requirements?.length) return null;
  const lists = [['Requested changes', analysis.requirements], ['Affected pages and parts', analysis.affected], ['Design requirements', analysis.design], ['Depends on', analysis.dependencies], ['Plan', analysis.plan]];
  return (
    <>
      {analysis.currentBehaviour && <p><strong>Now:</strong> {analysis.currentBehaviour}</p>}
      {analysis.expectedOutcome && <p><strong>Expected:</strong> {analysis.expectedOutcome}</p>}
      {lists.filter(([, items]) => items?.length).map(([title, items]) => <div key={title}><strong>{title}</strong><ul>{items.map((r) => <li key={r}>{r}</li>)}</ul></div>)}
      {analysis.screenshots?.length > 0 && (
        <details className="fold">
          <summary>What each screenshot shows</summary>
          <ul>{analysis.screenshots.map((s, i) => <li key={i}><strong>{s.name}</strong>: {s.shows} {s.current && `Now: ${s.current}`} {s.wanted && `Wanted: ${s.wanted}`}</li>)}</ul>
        </details>
      )}
    </>
  );
}

function Analysis({ task, act }) {
  const [url, setUrl] = useState(task.pageUrls[0] || '');
  const [answers, setAnswers] = useState('');
  const f = task.finding;
  return (
    <>
      <p className="description">{task.description}</p>
      {task.taskUrl && <p><a href={task.taskUrl} target="_blank" rel="noreferrer">Open ticket link</a></p>}
      {task.ticketText && <details className="fold"><summary>Client feedback read from the ticket link</summary><p className="description">{task.ticketText}</p></details>}
      <Screenshots items={(task.screenshots || []).map((s) => ({ url: `/files/${task.id}/${s.file}`, source: s.source }))} unread={task.unread} />
      <Understanding analysis={task.analysis} />
      <div className="row">
        <input className="grow" value={url} aria-label="Website address for this task" placeholder="Website address for this task" onChange={(e) => setUrl(e.target.value)} />
        <Action variant="secondary" disabled={url === (task.pageUrls[0] || '')} onClick={() => act('website', { url })}>Save</Action>
      </div>
      {!task.pageUrls.length && <Notice tone="warn">Add the website address so the issue can be checked and screenshots taken.</Notice>}
      {!f && !BUSY.includes(task.status) && <p className="muted">Press Analyze Task. Analysis only reads; it changes nothing.</p>}
      {f && (
        <dl className="finding">
          {[['Category', CATEGORY[f.category]], ['Verification', `${VERDICT[f.verdict]}. ${f.evidence}`], ['Problem', f.problem], ['Affected section', f.affectedSection],
            ['Why it happens', f.cause], ['Fixable with CSS only', f.cssOnly ? 'Yes' : 'No'], ['Plan', f.plan], ['Files', (task.plan || task.changes || []).map((p) => p.path).join(', ')]]
            .filter(([, v]) => v).map(([k, v]) => <div key={k} className="finding__row"><dt>{k}</dt><dd>{v}</dd></div>)}
        </dl>
      )}
      {task.questions?.length > 0 && !BUSY.includes(task.status) && !task.changes?.length && (
        <Notice tone="warn">
          <strong>Claude needs to know:</strong>
          <ul>{task.questions.map((q) => <li key={q}>{q}</li>)}</ul>
          <textarea rows={3} value={answers} aria-label="Your answers" onChange={(e) => setAnswers(e.target.value)} />
          {/* A run started with Start Fixes Now carries on to the fix once you answer. */}
          <Action disabled={!answers.trim()} onClick={() => (task.steps ? act('autofix', { approved: true, answers }) : act('analyze', { answers }))}>
            {task.steps ? 'Send answer and continue fixing' : 'Send answer and analyze again'}
          </Action>
        </Notice>
      )}
    </>
  );
}

function Fix({ task, act }) {
  const [sure, setSure] = useState(false);
  const items = task.plan || task.changes;
  if (!items?.length) return <p className="muted">No proposed fix yet.</p>;
  const risks = (task.plan || []).flatMap((p) => p.risks.map((r) => `${p.path}: ${r}`));
  const waiting = task.status === 'awaiting_approval';
  return (
    <>
      <p><strong>{task.headline}</strong></p>
      {task.plan?.map((item) => <Diff key={item.path} item={item} />)}
      {!task.plan && <ul>{task.changes.map((c) => <li key={c.path}><strong>{c.path}</strong>: {c.reason}</li>)}</ul>}
      {waiting && (
        <>
          {task.risks?.length > 0 && <Notice tone="warn">Claude notes: {task.risks.join(' ')}</Notice>}
          {risks.length > 0 && (
            <Notice tone="warn">
              <ul>{risks.map((r) => <li key={r}>{r}</li>)}</ul>
              <label className="check"><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} /> I checked these and still approve</label>
            </Notice>
          )}
          <p className="muted">The originals of these files are kept first, so you can undo. Only the changes shown here are written.</p>
          <div className="row">
            <Action icon={Check} disabled={(risks.length > 0 && !sure) || task.questions?.length > 0 || !task.pageUrls.length} onClick={() => act('approve', { approved: true, allowRisky: sure })}>Approve Changes</Action>
            <Action variant="secondary" icon={X} onClick={() => act('reject', {})}>Reject Changes</Action>
          </div>
        </>
      )}
    </>
  );
}

export default function Workspace({ id, state, reload: reloadState }) {
  const { data: task, error, reload } = useApi(`/tasks/${id}`, 1500);
  const { data: tasks } = useApi('/tasks', 5000);
  const [side, setSide] = useState('tasks');
  const [panel, setPanel] = useState('analysis');
  const [report, setReport] = useState(false);
  if (error && !task) return <Notice tone="danger">{error}</Notice>;
  if (!task) return <p className="muted">Loading…</p>;

  const act = async (name, body = {}) => {
    // This click is the moment the browser lets us ask for the folder again, ready for saving the result.
    if (state?.hosted && ['autofix', 'approve', 'analyze'].includes(name)) await allow(task.projectId);
    await api(`/tasks/${id}/${name}`, body);
    if (name === 'analyze') setPanel('analysis');
    await reload();
  };
  const busy = BUSY.includes(task.status);
  const applied = task.changes?.length > 0 && !task.restored;
  // A ticket that stopped at a sign-in page can be signed in to right here.
  const signIn = !busy && /asks you to sign in/.test(task.error || '') && state?.platforms.find((p) => p.key === task.platform);

  return (
    <div className="workspace">
      <div className="workspace__head">
        <h1 className="page-title">{task.externalId ? `#${task.externalId.replace(/^#/, '')} · ` : ''}{task.title}</h1>
        <Status value={task.status} />
        <div className="row">
          <StartButton task={task} onStart={() => act('autofix', { approved: true })} />
          {!applied && <Action icon={Search} disabled={busy} onClick={() => act('analyze', {})}>Analyze Task</Action>}
          <Action variant="secondary" icon={Globe} disabled={!task.pageUrls.length} onClick={() => api('/browser/open', { url: task.pageUrls[0] })}>Inspect Website</Action>
          <Action variant="secondary" onClick={() => openInEditor(task.projectId, state?.hosted, { ask: true })}>Open in VS Code</Action>
          <Action variant="secondary" disabled={!task.plan && !applied} onClick={async () => setPanel('fix')}>View Proposed Fix</Action>
          {applied && <Action variant="secondary" icon={RotateCcw} disabled={busy} confirm="Undo this task’s changes and put the original files back?" onClick={() => act('restore', { approved: true })}>Undo changes</Action>}
          <Action variant="secondary" onClick={async () => setReport(true)}>View Report</Action>
          <a className="button button--secondary" href="#/">Work on More Tickets</a>
          <Action variant="secondary" icon={Trash2} disabled={busy} confirm={deleteWarning([task])} onClick={async () => { await deleteTasks([id]); window.location.hash = '#/tasks'; }}>Delete Task</Action>
        </div>
      </div>
      {signIn && (
        <Card title={`Log in to ${signIn.name}, then press Start Fixes Now`}>
          <PlatformLogin platform={signIn} reload={reloadState} />
        </Card>
      )}
      {task.overlaps?.length > 0 && (
        <Notice tone="warn">
          Other unfinished tickets use the same files: {task.overlaps.map((o) => <span key={o.taskId}><a href={`#/tasks/${o.taskId}`}>{o.title}</a> ({o.files.join(', ')}) </span>)}.
          Each change is added on top of the others; one that no longer fits is stopped, never overwritten.
        </Notice>
      )}
      <FigmaLink key={`${task.id}${task.figmaUrl}`} task={task} act={act} connected={state?.figma} />
      {state?.hosted && (task.changes?.length > 0 || task.restored) && <SaveToFolder task={task} />}
      <Progress task={task} act={act} />
      {busy && <Notice>{task.log.at(-1)?.message || 'Working…'}</Notice>}
      {task.error && !busy && <Notice tone="danger">{task.error}</Notice>}

      <div className="workspace__grid">
        <aside className="card workspace__side">
          <div className="tabs">
            {[['tasks', 'Tasks'], ['files', 'Files']].map(([k, l]) => <button key={k} type="button" className={`tabs__item${side === k ? ' tabs__item--active' : ''}`} onClick={() => setSide(k)}>{l}</button>)}
          </div>
          {side === 'tasks' ? (
            <ul className="side-list">
              {tasks?.filter((t) => t.projectId === task.projectId).map((t) => (
                <li key={t.id}><a className={`side-list__link${t.id === id ? ' side-list__link--active' : ''}`} href={`#/tasks/${t.id}`}>{t.title}<Status value={t.id === id ? task.status : t.status} /></a></li>
              ))}
            </ul>
          ) : <FileExplorer projectId={task.projectId} marked={(task.plan || task.changes || []).map((p) => p.path)} />}
        </aside>
        <section className="card workspace__center"><BrowserView home={task.pageUrls[0]} /></section>
        <section className="card workspace__right">
          <div className="tabs">
            {[['analysis', 'Analysis'], ['fix', 'Proposed fix'], ['chat', 'Ticket chat'], ['terminal', 'Terminal']].map(([k, l]) => <button key={k} type="button" className={`tabs__item${panel === k ? ' tabs__item--active' : ''}`} onClick={() => setPanel(k)}>{l}</button>)}
          </div>
          {panel === 'analysis' && <Analysis key={task.pageUrls[0] || 'none'} task={task} act={act} />}
          {panel === 'fix' && <Fix task={task} act={act} />}
          {panel === 'chat' && <TicketChat key={task.id} task={task} act={act} reload={reload} />}
          {panel === 'terminal' && <TerminalPanel key={task.id} task={task} reload={reload} />}
        </section>
      </div>

      <Results task={task} act={act} reload={reload} platform={state?.platforms.find((p) => p.key === task.platform)?.name} />
      <Card title="Activity">
        <ol className="log">{task.log.map((l, i) => <li key={i}><span className="muted">{new Date(l.at).toLocaleTimeString()}</span> {l.message}</li>)}</ol>
        {!task.log.length && <p className="muted">Nothing has happened yet.</p>}
      </Card>
      {report && <Report taskId={id} title={task.title} onClose={() => setReport(false)} />}
    </div>
  );
}
