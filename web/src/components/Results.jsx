import { useState } from 'react';
import { Copy, Upload } from 'lucide-react';
import { api } from '../api.js';
import { Action, Card, LABELS, Notice } from './ui.jsx';
import BrowserView from './BrowserView.jsx';
import { ProtectedAsset } from './ProtectedAsset.jsx';

const SIZES = ['desktop', 'tablet', 'mobile'];

/** Before and after, checks, screenshot sharing and the ticket platform update. */
export default function Results({ task, act, reload, platform }) {
  const [chosen, setSize] = useState('');
  const [link, setLink] = useState('');
  const [copied, setCopied] = useState(false);
  const [saved, setSaved] = useState('');
  if (!task.before?.length && !task.after?.length && !task.validation?.length) return null;
  // Open on the screen size where the difference is.
  const size = chosen || task.after?.find((s) => s.changedPercent > 0)?.viewport || 'desktop';
  const src = (file) => `/files/${task.id}/${file}?v=${encodeURIComponent(task.updatedAt)}`;
  const shots = task.before?.length ? task.before : task.after || [];
  const pairs = shots.filter((b) => b.viewport === size).map((b) => [
    task.before?.length ? b : { url: b.url },
    task.after?.find((a) => a.url === b.url && a.viewport === b.viewport),
  ]);
  const update = [
    `Task: ${task.title}`, `Status: ${LABELS[task.status]}`, task.headline,
    `Files changed: ${(task.changes || []).map((c) => c.path).join(', ')}`,
    ...(task.shared || []).map((s) => `Screenshot: ${s.url}`),
  ].join('\n');

  return (
    <Card title="Results">
      {pairs.length > 0 && <div className="tabs">{SIZES.map((s) => <button key={s} type="button" className={`tabs__item${size === s ? ' tabs__item--active' : ''}`} onClick={() => setSize(s)}>{s}</button>)}</div>}
      {pairs.map(([before, after]) => (
        <div key={before.url} className="compare">
          {[['Before', before], ['After', after]].map(([label, shot]) => (
            <figure key={label} className="compare__item">
              <figcaption>{label}{label === 'After' && shot?.changedPercent != null && <span className="muted"> · {shot.changedPercent}% of pixels changed</span>}</figcaption>
              {shot?.file ? (
                <>
                  {shot.section && <ProtectedAsset className="compare__section" src={src(shot.section)} alt={`${label}: affected section`} />}
                  <ProtectedAsset linkClassName="compare__page" src={src(shot.file)} alt={`${label}: full page`} />
                  <Action variant="secondary" icon={Upload} onClick={async () => {
                    // Opened first, while this still counts as your click.
                    window.open('https://prnt.sc/', '_blank', 'noopener');
                    const result = await api(`/tasks/${task.id}/screenshot`, { file: shot.section || shot.file });
                    setSaved(result.path);
                    await reload();
                  }}>Share on prnt.sc</Action>
                </>
              ) : <p className="muted">Not captured yet.</p>}
            </figure>
          ))}
        </div>
      ))}

      {saved && <Notice>Saved as <strong>{saved}</strong>. Drag that picture onto the prnt.sc page, copy the link, and paste it under Screenshot links. Anyone with the link can see the picture.</Notice>}

      {task.validation?.length > 0 && (
        <>
          <h3>Verification results</h3>
          <ul className="checks">{task.validation.map((c, i) => <li key={i} className={`checks__item checks__item--${c.status}`}><strong>{c.status}</strong> {c.name} <span className="muted">{c.file} {c.detail}</span></li>)}</ul>
        </>
      )}
      {task.review && (
        <Notice tone={task.status === 'verification_failed' ? 'warn' : 'info'}>
          {task.review.met.map((m) => <div key={m}>✓ {m}</div>)}
          {task.review.notMet.map((m) => <div key={m}>✗ Not met: {m}</div>)}
          {task.review.regressions.map((m) => <div key={m}>! Possible breakage: {m}</div>)}
          {task.review.unconfirmed?.map((m) => <div key={m}>? Check by hand: {m}</div>)}
          {task.review.notes}
        </Notice>
      )}
      {task.scripts?.some((s) => !s.blocked) && task.changes?.length > 0 && (
        <div className="row">{task.scripts.filter((s) => !s.blocked).map((s) => <Action key={s.name} variant="secondary" confirm={`Run "npm run ${s.name}" (${s.command}) in your project?`} onClick={() => act('command', { approved: true, name: s.name })}>Run npm run {s.name}</Action>)}</div>
      )}

      <h3>Screenshot links</h3>
      <ul>{(task.shared || []).map((s) => <li key={s.url}><a href={s.url} target="_blank" rel="noreferrer">{s.url}</a></li>)}</ul>
      {!task.shared?.length && <p className="muted">No links yet. Press Share on prnt.sc above, or use the Lightshot app, then paste the link.</p>}
      <div className="row">
        <input className="grow" value={link} onChange={(e) => setLink(e.target.value)} aria-label="Lightshot link" placeholder="https://prnt.sc/…" />
        <Action variant="secondary" disabled={!link.trim()} onClick={async () => { await api(`/tasks/${task.id}/link`, { url: link.trim() }); setLink(''); await reload(); }}>Add link</Action>
      </div>

      {task.changes?.length > 0 && platform && (
        <>
          <h3>Update {platform}</h3>
          <p className="muted">This tool does not write to {platform}. Approve to copy the update and open the task, paste it there, then confirm.</p>
          <pre className="code">{update}</pre>
          <div className="row">
            <Action variant="secondary" icon={Copy} confirm="Copy this update and open the task in the app’s browser?" onClick={async () => {
              await navigator.clipboard.writeText(update);
              setCopied(true);
              const target = task.taskUrl || task.sourceUrl;
              if (target) await api('/browser/open', { url: target, space: task.platform });
            }}>Approve {platform} Update</Action>
            {(copied || task.trackerUpdatedAt) && (task.trackerUpdatedAt
              ? <span className="muted">You confirmed this on {new Date(task.trackerUpdatedAt).toLocaleDateString()}.</span>
              : <Action variant="secondary" onClick={() => act('tracker-updated', { approved: true })}>I posted it</Action>)}
          </div>
          {copied && (
            <>
              <p className="muted">Copied. Click the comment box on the {platform} screen below and press Ctrl+V.</p>
              <BrowserView space={task.platform} home={task.taskUrl || task.sourceUrl} />
            </>
          )}
        </>
      )}
    </Card>
  );
}
