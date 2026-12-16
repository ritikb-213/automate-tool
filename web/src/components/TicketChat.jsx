import { useEffect, useRef, useState } from 'react';
import { Send } from 'lucide-react';
import { api, useApi } from '../api.js';
import { Action, BUSY, Markdown } from './ui.jsx';
import { CommandCard } from './TerminalPanel.jsx';

/** This ticket's own chat. It answers from the ticket's history; a change is made only when you press the button. */
export default function TicketChat({ task, act, extra, reload: reloadTask, placeholder = 'Ask about this ticket…' }) {
  const { data, reload } = useApi(`/tasks/${task.id}/chat`);
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState('');
  const [error, setError] = useState('');
  const end = useRef(null);
  const messages = data?.messages || [];
  // In braces: newer browsers return a promise here, which React would mistake for a clean-up step.
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }); }, [messages.length, pending]);

  const send = async () => {
    const text = draft.trim();
    if (!text || pending) return;
    setPending(text);
    setDraft('');
    setError('');
    try {
      await api(`/tasks/${task.id}/chat`, { text });
      await reload();
      await reloadTask?.();
    } catch (e) {
      setError(e.message);
      setDraft(text);
    } finally {
      setPending('');
    }
  };

  return (
    <div className="chat">
      <div className="chat__messages" aria-live="polite">
        {!messages.length && !pending && <p className="muted">Ask what was changed, which files, or what is still pending. Ask for a correction and press “Apply this change”.</p>}
        {messages.map((m, i) => (
          <div key={i} className={`chat__message chat__message--${m.role}`}>
            {m.role === 'claude' ? <Markdown>{m.text}</Markdown> : m.text}
            {m.refused && <div className="chat__files">{m.refused}</div>}
            {m.proposed && (task.terminal || []).find((e) => e.id === m.proposed) && <CommandCard task={task} entry={(task.terminal || []).find((e) => e.id === m.proposed)} reload={async () => { await reloadTask?.(); }} />}
            {m.started && <div className="chat__files"><strong>{m.started}</strong></div>}
            {m.filesRead?.length > 0 && <div className="chat__files">Read: {m.filesRead.join(', ')}</div>}
            {m.change && !m.started && i === messages.length - 1 && (
              <>
                <div className="chat__files">Proposed change: {m.change}</div>
                <Action disabled={BUSY.includes(task.status)} onClick={() => act('followup', { approved: true, instruction: m.change })}>Apply this change</Action>
              </>
            )}
          </div>
        ))}
        {pending && <><div className="chat__message chat__message--user">{pending}</div><p className="muted">Claude is thinking…</p></>}
        <div ref={end} />
      </div>
      {extra}
      {error && <div className="notice notice--danger">{error}</div>}
      <form className="chat__form" onSubmit={(e) => { e.preventDefault(); send(); }}>
        <textarea rows={2} value={draft} aria-label="Message about this ticket" placeholder={placeholder} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }} />
        <button type="submit" className="button button--primary" disabled={!!pending || !draft.trim()}><Send size={15} /> Send</button>
      </form>
    </div>
  );
}
