'use client';
import { useState } from 'react';
import { ExternalLink, Lock, X } from 'lucide-react';

export default function ConnectDialog({ onClose, onConnected }) {
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/session', { method: 'POST', headers: { 'content-type': 'application/json', 'x-taskfixer': '1' }, body: JSON.stringify({ apiKey: key }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setKey('');
      onConnected();
    } catch (err) {
      setError(err.message || 'Could not connect');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="dialog" role="dialog" aria-modal="true" aria-label="Connect Claude">
      <form className="dialog__box" onSubmit={submit}>
        <button type="button" className="icon-button dialog__close" onClick={onClose} aria-label="Close"><X size={18} /></button>
        <h2 className="dialog__title">Connect Claude</h2>
        <p>You connect with an <strong>API key</strong> from your own Claude Console account. It is not your Claude password.</p>
        <ol className="dialog__steps">
          <li>
            <a href="https://platform.claude.com/settings/keys" target="_blank" rel="noreferrer">Open the Claude Console and sign in <ExternalLink size={13} /></a>
          </li>
          <li>Create an API key and copy it.</li>
          <li>Paste it below.</li>
        </ol>
        <input className="dialog__input" type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder="sk-ant-…" autoComplete="off" spellCheck="false" aria-label="API key" autoFocus />
        {error && <p className="dialog__error" role="alert">{error}</p>}
        <button type="submit" className="button button--primary button--wide" disabled={busy || !key.trim()}>{busy ? 'Checking…' : 'Connect'}</button>
        <p className="dialog__note"><Lock size={13} /> Sent once to this website’s server and kept in an encrypted cookie that page scripts cannot read. It is removed when you disconnect or close the browser. API use is billed by Anthropic to your Console account, separately from a Claude subscription.</p>
      </form>
    </div>
  );
}
