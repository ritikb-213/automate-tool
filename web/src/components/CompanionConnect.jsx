import { useState } from 'react';
import { Link2, Unplug } from 'lucide-react';
import { getCompanionToken, pairWithCompanion, unpairCompanion } from '../api.js';
import { Notice } from './ui.jsx';

export default function CompanionConnect({ open, onClose, onConnected }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const connected = !!getCompanionToken();

  if (!open) return null;

  const connect = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await pairWithCompanion(code.trim());
      onConnected();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const disconnect = async () => {
    setBusy(true);
    setError('');
    try {
      await unpairCompanion();
      onClose();
      window.location.reload();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal companion-modal" role="dialog" aria-modal="true" aria-labelledby="companion-title">
      <div className="modal__box modal__box--companion">
        <div className="card__head">
          <div>
            <p className="eyebrow">YOUR COMPUTER · PRIVATE CONNECTION</p>
            <h2 className="card__title" id="companion-title">{connected ? 'Local app connection' : 'Connect your local app'}</h2>
          </div>
          {connected && <span className="badge badge--done">Paired</span>}
        </div>
        <p className="muted">The hosted page is the interface. Your files, browser, Claude sign-in, and actions stay on the computer running TaskFixer.</p>
        {!connected && (
          <form onSubmit={connect}>
            <label className="field">
              <span className="field__label">One-time pairing code</span>
              <input autoComplete="one-time-code" value={code} onChange={(event) => setCode(event.target.value)} placeholder="Paste the code from the start.bat window" required />
              <span className="field__hint">Start TaskFixer with `start.bat` and use the code shown in its window. It expires after 15 minutes.</span>
            </label>
            <div className="row">
              <button className="button button--primary" type="submit" disabled={busy || !code.trim()}><Link2 size={16} />{busy ? 'Connecting…' : 'Connect computer'}</button>
              <button className="button button--secondary" type="button" onClick={onClose}>Close</button>
            </div>
          </form>
        )}
        {connected && (
          <div className="row">
            <button className="button button--secondary" type="button" onClick={onClose}>Done</button>
            <button className="button button--secondary" type="button" onClick={disconnect} disabled={busy}><Unplug size={15} /> Disconnect this browser</button>
          </div>
        )}
        {error && <Notice tone="error">{error}</Notice>}
        <p className="companion-modal__note">Only the exact Vercel origin configured in your local `.env` can connect. Keep the start window open while using this page.</p>
      </div>
    </div>
  );
}
