import { useState } from 'react';
import ReactMarkdown from 'react-markdown';

export const LABELS = {
  pending: 'Pending', queued: 'Waiting its turn', analyzing: 'Analyzing', verified: 'Issue Verified', awaiting_approval: 'Waiting for Approval',
  in_progress: 'Changes in Progress', ready_for_push: 'Ready for Push', pushed: 'Changes Pushed', verifying: 'Verification Running',
  verification_passed: 'Verification Passed', verification_failed: 'Verification Failed', completed: 'Resolved',
  fixed: 'Fixed', failed: 'Stopped', reverted: 'Reverted',
};
export const CATEGORY = { design: 'Design Issue', development: 'Development Issue', content: 'Content Issue', other: 'Other' };
export const BUSY = ['queued', 'analyzing', 'in_progress', 'pushed', 'verifying'];
export const CONNECTION = {
  not_connected: 'Not connected', connecting: 'Connecting', authenticating: 'Authenticating', connected: 'Connected',
  failed: 'Connection Failed', expired: 'Session Expired', reconnecting: 'Reconnecting',
};

export const Status = ({ value }) => <span className={`status status--${value}`}>{LABELS[value] || value}</span>;
export const Notice = ({ tone = 'info', children }) => <div className={`notice notice--${tone}`} role={tone === 'danger' ? 'alert' : undefined}>{children}</div>;

export const Card = ({ title, actions, children }) => (
  <section className="card">
    {(title || actions) && <div className="card__head">{title && <h2 className="card__title">{title}</h2>}{actions}</div>}
    {children}
  </section>
);

export const Field = ({ label, hint, children }) => (
  <label className="field">
    <span className="field__label">{label}</span>
    {children}
    {hint && <span className="field__hint">{hint}</span>}
  </label>
);

/** A button that shows its own error and blocks double clicks. `confirm` asks before running. */
export function Action({ onClick, children, variant = 'primary', disabled, confirm, icon: Icon }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const run = async () => {
    if (confirm && !window.confirm(confirm)) return;
    setBusy(true);
    setError(null);
    try {
      await onClick();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="action">
      <button type="button" className={`button button--${variant}`} onClick={run} disabled={busy || disabled}>
        {Icon && <Icon size={15} />} {busy ? 'Working…' : children}
      </button>
      {error && <span className="action__error" role="alert">{error}</span>}
    </span>
  );
}

// Pictures are disabled so text from a project or website can never make this page contact another server.
export const Markdown = ({ children }) => (
  <div className="markdown">
    <ReactMarkdown disallowedElements={['img']} components={{ a: ({ node, ...props }) => <a {...props} target="_blank" rel="noreferrer" title={props.href} /> }}>{children}</ReactMarkdown>
  </div>
);
