import { Package, Rocket, Wrench } from 'lucide-react';
import { Action, Notice } from './ui.jsx';
import TicketChat from './TicketChat.jsx';

/** Sits right after "Updating CSS and UI": the ticket waits here until you confirm the push. */
export default function PushCard({ task, act }) {
  const applied = task.changes?.length > 0 && !task.restored;
  if (!applied) return null;
  const { status } = task;
  const again = ['verification_failed', 'verification_passed', 'completed', 'fixed'].includes(status);
  if (!['ready_for_push', 'pushed', 'verifying'].includes(status) && !again) return null;
  const running = ['pushed', 'verifying'].includes(status);
  const broken = status === 'ready_for_push' ? (task.fileChecks || []).filter((c) => c.status === 'fail' || c.name === 'Dependency') : [];
  const found = ['verification_failed', 'ready_for_push'].includes(status) ? task.diagnosis || [] : [];
  const loose = (task.issues || []).filter((issue) => !found.some((f) => issue.startsWith(f.title)));
  const fixable = found.some((f) => !f.resolved && f.fix.type === 'code') || loose.length > 0 || found.length === 0;
  const install = (f, option) => ({ confirm: `Run this in your project folder?\n\n${(option === 'alt' ? f.alt : f.fix).effect}\n\nPackage: ${f.package}`, onClick: () => act('install', { approved: true, finding: f.id, option }) });
  return (
    <div className="push">
      {status === 'ready_for_push' && <p><strong>Waiting for you.</strong> The changes are saved in your project. Push them yourself, then press the button. Nothing is tested before that.</p>}
      {broken.length > 0 && (
        <Notice tone="warn">
          <strong>Look at this before you push:</strong>
          <ul>{broken.map((c) => <li key={`${c.name}${c.file}${c.detail}`}>{c.name} in {c.file}: {c.detail}</li>)}</ul>
        </Notice>
      )}
      {task.repairStop && !running && status === 'verification_failed' && <Notice tone="warn"><strong>Automatic repair stopped.</strong> {task.repairStop}</Notice>}
      {(task.problemLog || []).length > 0 && !running && (
        <Notice tone={task.problemLog.some((p) => p.status === 'open') ? 'warn' : 'success'}>
          <strong>Error report</strong>
          <ul>
            {task.problemLog.map((p) => (
              <li key={p.key}>
                <strong>{p.status === 'resolved' ? '✓ Fixed' : '✗ Still open'}:</strong> {p.title}
                {p.cause && <div><em>Root cause:</em> {p.cause}</div>}
                {p.solution && <div><em>Applied solution:</em> {p.solution}</div>}
                <div><em>Verification:</em> {p.status === 'resolved' ? 'checked again, no longer found' : 'still found in the last check'}</div>
              </li>
            ))}
          </ul>
        </Notice>
      )}
      {found.map((f) => (
        <Notice key={f.id} tone={f.resolved ? 'warn' : 'danger'}>
          <strong>{f.title}</strong>
          <p><strong>Why:</strong> {f.cause}</p>
          {f.evidence && <p className="muted">Error seen: {f.evidence}</p>}
          {f.seen > 1 && !f.resolved && f.fix.type === 'code' && <p><strong>This is the same problem again.</strong> The earlier fix did not work, so the next try uses a different approach.</p>}
          {f.resolved ? <p>{f.resolvedNote}</p> : (
            <div className="row">
              {f.fix.type === 'install' && <Action icon={Package} {...install(f, 'fix')}>{f.fix.label}</Action>}
              {f.alt?.type === 'install' && <Action variant="secondary" icon={Package} {...install(f, 'alt')}>{f.alt.label}</Action>}
              {f.fix.type === 'manual' && <span>{f.fix.effect}</span>}
              {f.fix.type === 'install' && <span className="muted">{f.fix.effect}</span>}
            </div>
          )}
        </Notice>
      ))}
      {loose.length > 0 && !running && (
        <Notice tone="danger">
          <strong>What is wrong:</strong>
          <ul>{loose.map((issue) => <li key={issue}>{issue}</li>)}</ul>
        </Notice>
      )}
      {(found.length + loose.length + broken.length > 0 || task.repairStop) && !running && (
        <details className="push__chat" open={!!task.repairStop}>
          <summary><strong>Ask Claude about these problems</strong> — what happened, why, and what to do</summary>
          <TicketChat task={task} act={act} extra={<p className="muted">Ask Claude to fix it and the tool starts the repair. A terminal command from Claude waits for your approval, every time.</p>} placeholder="Ask about this error, or tell Claude what to do (for example: install it and keep react-slick)…" />
        </details>
      )}
      {status === 'verification_passed' && task.review?.unconfirmed?.length > 0 && (
        <Notice tone="warn">
          <strong>Pictures cannot show these. Check them yourself:</strong>
          <ul>{task.review.unconfirmed.map((u) => <li key={u}>{u}</li>)}</ul>
        </Notice>
      )}
      <div className="row">
        <Action icon={Rocket} variant={status === 'ready_for_push' ? 'primary' : 'secondary'} disabled={running} onClick={() => act('verify', { approved: true })}>
          {running ? 'Verification running…' : again ? 'Run verification again' : 'I Have Pushed the Changes – Start Verification'}
        </Action>
        {found.some((f) => !f.resolved && f.fix.type === 'install') && !running && (
          <Action icon={Package} confirm={`Install ${found.filter((f) => !f.resolved && f.fix.type === 'install').map((f) => f.package).join(', ')} in your project?\n\nThey are needed by this ticket. Nothing is committed or pushed.`} onClick={() => act('install', { approved: true, finding: 'all' })}>
            Install {found.filter((f) => !f.resolved && f.fix.type === 'install').map((f) => f.package).join(' + ')}
          </Action>
        )}
        {(status === 'verification_failed' || broken.length > 0 || found.length > 0) && found.length + loose.length + broken.length > 0 && !running && (
          <Action icon={Wrench} confirm={`Repair this ticket by itself?\n\nIt will:\n${found.filter((f) => f.fix.type === 'install').map((f) => `• install ${f.package} (${f.fix.effect})`).join('\n') || '• no installs'}\n• fix the code to meet the ticket\n• run verification again (up to 3 rounds)\n\nNothing is committed or pushed.`} onClick={() => act('autorepair', { approved: true })}>Fix everything and verify again</Action>
        )}
        {status === 'verification_failed' && (
          fixable && <Action icon={Wrench} onClick={() => act('fix', { approved: true })}>Fix these problems</Action>
        )}
        {['verification_passed', 'fixed'].includes(status) && <Action confirm="Mark this ticket completed?" onClick={() => act('complete', { approved: true })}>Mark Completed</Action>}
      </div>
    </div>
  );
}
