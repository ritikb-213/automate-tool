import { useEffect, useRef, useState } from 'react';
import { Send } from 'lucide-react';
import { api } from '../api.js';
import { Markdown } from './ui.jsx';

/** Questions and answers only. Nothing said here changes files, websites or tickets. */
export default function ChatPanel({ projectId, taskId, screenOption }) {
  const key = `chat:${taskId || projectId || 'general'}`;
  const [messages, setMessages] = useState(() => {
    try { return JSON.parse(localStorage.getItem(key)) || []; } catch { return []; }
  });
  const [draft, setDraft] = useState('');
  const [screen, setScreen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const end = useRef(null);

  useEffect(() => {
    try { localStorage.setItem(key, JSON.stringify(messages.slice(-40))); } catch { /* private browsing */ }
    end.current?.scrollIntoView({ block: 'nearest' });
  }, [messages, key]);

  const send = async () => {
    const text = draft.trim();
    if (!text || busy) return;
    const next = [...messages, { role: 'user', text }];
    setMessages(next);
    setDraft('');
    setBusy(true);
    setError('');
    try {
      const { answer, filesRead } = await api('/chat', { projectId, taskId, messages: next, includeScreen: screen });
      setMessages([...next, { role: 'claude', text: answer, filesRead }]);
    } catch (e) {
      setError(e.message);
      setMessages(messages);
      setDraft(text);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="chat">
      <div className="chat__messages" aria-live="polite">
        {!messages.length && <p className="muted">Ask about the project, a task or the website. Chatting never changes anything.</p>}
        {messages.map((m, i) => (
          <div key={i} className={`chat__message chat__message--${m.role}`}>
            {m.role === 'claude' ? <Markdown>{m.text}</Markdown> : m.text}
            {m.filesRead?.length > 0 && <div className="chat__files">Read: {m.filesRead.join(', ')}</div>}
          </div>
        ))}
        {busy && <p className="muted">Claude is thinking…</p>}
        <div ref={end} />
      </div>
      {error && <div className="notice notice--danger">{error}</div>}
      {screenOption && <label className="check"><input type="checkbox" checked={screen} onChange={(e) => setScreen(e.target.checked)} /> Let Claude see the website screen</label>}
      <form className="chat__form" onSubmit={(e) => { e.preventDefault(); send(); }}>
        <textarea rows={2} value={draft} aria-label="Message Claude" placeholder="Ask Claude…" onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }} />
        <button type="submit" className="button button--primary" disabled={busy || !draft.trim()}><Send size={15} /> Send</button>
      </form>
    </div>
  );
}
