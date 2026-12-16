'use client';
import { useState } from 'react';
import { AlertTriangle, Check, Download, FileDiff, Undo2, X } from 'lucide-react';
import { strToU8, zipSync } from 'fflate';
import { download } from '@/lib/download';

const STATUS = { waiting: 'Waiting for your approval', applied: 'Applied to your folder', rejected: 'Rejected — nothing changed', undone: 'Undone' };

export default function Proposal({ item, writable, busy, onApply, onReject, onUndo }) {
  const { proposal, status, progress, error, checks } = item;
  const [sure, setSure] = useState(false);
  const risks = proposal.plan.flatMap((p) => p.risks.map((r) => `${p.path}: ${r}`));

  return (
    <div className={`proposal proposal--${status}`}>
      <div className="proposal__head"><FileDiff size={17} /> <strong>Proposed fix</strong> <span className="proposal__status">{STATUS[status]}</span></div>
      <p>{proposal.summary}</p>
      {proposal.plan.map((p) => (
        <details key={p.path} className="diff">
          <summary className="diff__summary"><span className="diff__path">{p.action === 'create' ? 'New file: ' : ''}{p.path}</span><span className="muted">{p.reason}</span></summary>
          <pre className="diff__code">
            {p.diff.split('\n').slice(p.diff.split('\n').findIndex((l) => l.startsWith('@@'))).map((line, i) => (
              <span key={i} className={`diff__line${line[0] === '+' ? ' diff__line--added' : line[0] === '-' ? ' diff__line--removed' : ''}`}>{line || ' '}</span>
            ))}
          </pre>
        </details>
      ))}
      {status === 'waiting' && risks.length > 0 && (
        <div className="banner banner--warn">
          <AlertTriangle size={15} /> Please look carefully:
          <ul>{risks.map((r) => <li key={r}>{r}</li>)}</ul>
          <label><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} /> I checked these and want to continue</label>
        </div>
      )}
      {checks?.length > 0 && <p className={checks.some((c) => c.error) ? 'banner banner--error' : 'ok'}>{checks.some((c) => c.error) ? checks.filter((c) => c.error).map((c) => `${c.path}: ${c.error}`).join(' · ') : '✓ Syntax check passed. Please also test the app yourself.'}</p>}
      {error && <div className="banner banner--error" role="alert">{error}</div>}
      <div className="proposal__actions">
        {status === 'waiting' && (
          <>
            {writable ? (
              <button type="button" className="button button--primary" disabled={busy || (risks.length > 0 && !sure)} onClick={onApply}><Check size={16} /> {progress || 'Apply changes'}</button>
            ) : (
              <button type="button" className="button button--primary" onClick={() => download(new Blob([zipSync(Object.fromEntries(proposal.plan.map((p) => [p.path, strToU8(p.after)])))]), 'changed-files.zip')}><Download size={16} /> Download changed files</button>
            )}
            <button type="button" className="button" disabled={busy} onClick={onReject}><X size={16} /> Reject</button>
          </>
        )}
        {status === 'applied' && <button type="button" className="button" disabled={busy} onClick={onUndo}><Undo2 size={16} /> Undo this change</button>}
      </div>
    </div>
  );
}
