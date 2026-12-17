'use client';
import { useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import { Bug, History, ImagePlus, PackageSearch, Plus, Send, Sparkles, Square, Trash2, Wrench, X } from 'lucide-react';
import * as db from '@/lib/db';
import { runTurn } from '@/lib/chat/agent';
import { projectContext } from '@/lib/chat/tools';
import { applyProposal, undoChanges } from '@/lib/project/backup';
import { DEFAULT_MODEL, MODELS } from '@/lib/models';
import Proposal from './Proposal';

const SUGGESTIONS = [
  [Sparkles, 'Analyze my project', 'Analyze my project. Find bugs, errors, missing dependencies and potential issues, and explain them simply.'],
  [Bug, 'Find and fix a bug', 'I have a bug: '],
  [PackageSearch, 'Check dependencies', 'Check my dependencies. Is anything missing, unused or risky?'],
  [Wrench, 'Explain this project', 'Explain what this project does and how it is organised.'],
];
const newChat = (project) => ({ id: crypto.randomUUID(), project, title: 'New chat', updatedAt: Date.now(), items: [], history: [] });

/** Shrinks screenshots so they stay within the request size limit. */
async function toImage(file) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1500 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const url = canvas.toDataURL('image/jpeg', 0.85);
  return { name: file.name || 'screenshot', url, data: url.split(',')[1] };
}

const Markdown = ({ text }) => (
  // Images are disabled so text from a project can never make the page call another server.
  <ReactMarkdown disallowedElements={['img']} components={{ a: ({ node, ...props }) => <a {...props} target="_blank" rel="noreferrer" title={props.href} /> }}>
    {text}
  </ReactMarkdown>
);

export default function Chat({ project, info, connected, draft, setDraft, onConnect, onChooseFolder, onExpired, onFilesChanged }) {
  const [chat, setChat] = useState(() => newChat(project?.name || ''));
  const [past, setPast] = useState([]);
  const [model, setModel] = useState(DEFAULT_MODEL);
  const [images, setImages] = useState([]);
  const [busy, setBusy] = useState(false);
  const [working, setWorking] = useState(false); // applying or undoing
  const [showPast, setShowPast] = useState(false);
  const abort = useRef(null);
  const bottom = useRef(null);
  const input = useRef(null);

  const loadPast = () => project
    ? db.all('chats').then((all) => {
      const mine = all.filter((c) => c.project === project.name).sort((a, b) => b.updatedAt - a.updatedAt);
      setPast(mine);
      return mine;
    }).catch(() => [])
    : Promise.resolve([]);

  useEffect(() => {
    loadPast().then((mine) => mine[0] && setChat((c) => (c.items.length ? c : mine[0])));
    return () => abort.current?.abort();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!chat.items.length || busy) return;
    db.put('chats', chat.id, { ...chat, updatedAt: Date.now() }).then(loadPast).catch(() => {});
  }, [chat.items, busy]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { bottom.current?.scrollIntoView({ block: 'end' }); }, [chat.items]);
  useEffect(() => { if (draft) input.current?.focus(); }, [draft]);

  const patch = (id, changes) => setChat((c) => ({ ...c, items: c.items.map((i) => (i.id === id ? { ...i, ...changes } : i)) }));
  const push = (item) => setChat((c) => ({ ...c, items: [...c.items, { id: crypto.randomUUID(), ...item }] }));

  const send = async (text) => {
    const message = text.trim();
    if (!project || (!message && !images.length) || busy) return;
    if (!connected) return onConnect();

    const content = [];
    if (!chat.history.length) content.push({ type: 'text', text: projectContext(project, info) });
    // Tell Claude what happened to earlier proposals.
    const outcomes = chat.items.filter((i) => i.type === 'proposal' && i.report).map((i) => `"${i.proposal.summary}" was ${i.report}`);
    if (outcomes.length) content.push({ type: 'text', text: `<since_your_last_reply>${outcomes.join('; ')}</since_your_last_reply>` });
    images.forEach((img) => content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: img.data } }));
    content.push({ type: 'text', text: message || 'Please look at this screenshot.' });

    setChat((c) => ({ ...c, title: c.items.length ? c.title : (message || 'Screenshot').slice(0, 60) }));
    push({ type: 'user', text: message, images: images.map((i) => i.url) });
    setDraft('');
    setImages([]);
    setBusy(true);
    abort.current = new AbortController();

    let streaming = null;
    const emit = (event) => {
      if (event.type === 'text') {
        if (!streaming || streaming.step !== event.step) {
          streaming = { id: crypto.randomUUID(), step: event.step, text: '' };
          push({ id: streaming.id, type: 'assistant', text: '' });
        }
        streaming.text += event.text;
        patch(streaming.id, { text: streaming.text });
      } else if (event.type === 'proposal') push({ type: 'proposal', proposal: event.proposal, status: 'waiting' });
      else push(event);
    };

    try {
      const history = await runTurn({ history: chat.history, userContent: content, project, model, signal: abort.current.signal, emit });
      const told = new Set(chat.items.filter((i) => i.report).map((i) => i.id));
      setChat((c) => ({ ...c, history, items: c.items.map((i) => (told.has(i.id) ? { ...i, report: undefined } : i)) }));
    } catch (err) {
      if (err.status === 401) onExpired();
      push({ type: 'error', text: err.name === 'AbortError' ? 'Stopped.' : err.message, retry: message });
    } finally {
      setBusy(false);
    }
  };

  const apply = async (item) => {
    setWorking(true);
    patch(item.id, { error: '', progress: 'Backing up…' });
    try {
      const { backupId, checks } = await applyProposal(project, item.proposal, (progress) => patch(item.id, { progress }));
      patch(item.id, { status: 'applied', backupId, checks, progress: '', report: 'approved and applied' });
      await onFilesChanged();
    } catch (err) {
      patch(item.id, { error: err.message, progress: '' });
    } finally {
      setWorking(false);
    }
  };

  const undo = async (item) => {
    setWorking(true);
    try {
      const { conflicts } = await undoChanges(project, item.backupId);
      patch(item.id, conflicts.length
        ? { error: `Left as they are because you edited them afterwards: ${conflicts.join(', ')}` }
        : { status: 'undone', checks: null, error: '', report: 'applied and then undone' });
      await onFilesChanged();
    } catch (err) {
      patch(item.id, { error: err.message });
    } finally {
      setWorking(false);
    }
  };

  const addImages = async (files) => {
    const picked = [...files].filter((f) => f.type.startsWith('image/')).slice(0, 4);
    const next = await Promise.all(picked.map(toImage));
    setImages((list) => [...list, ...next].slice(0, 4));
  };

  return (
    <div className="chat">
      <div className="chat__bar">
        <button type="button" className="button" disabled={busy || !project} onClick={() => { setChat(newChat(project?.name || '')); setShowPast(false); }}><Plus size={15} /> New chat</button>
        <button type="button" className="button" disabled={busy || !past.length} onClick={() => setShowPast((s) => !s)}><History size={15} /> History</button>
        <span className="app__spacer" />
        <select className="chat__model" value={model} onChange={(e) => setModel(e.target.value)} aria-label="Claude model">
          {MODELS.map((m) => <option key={m.id} value={m.id}>{m.label} — {m.hint}</option>)}
        </select>
      </div>
      {showPast && (
        <ul className="chat__history">
          {past.map((c) => (
            <li key={c.id}>
              <button type="button" className="chat__past" onClick={() => { setChat(c); setShowPast(false); }}>{c.title} <span className="muted">{new Date(c.updatedAt).toLocaleDateString()}</span></button>
              <button type="button" className="icon-button" aria-label={`Delete chat ${c.title}`} onClick={async () => { await db.remove('chats', c.id); if (c.id === chat.id) setChat(newChat(project?.name || '')); loadPast(); }}><Trash2 size={14} /></button>
            </li>
          ))}
        </ul>
      )}

      <div className="chat__messages" aria-live="polite">
        {!chat.items.length && (
          <div className="chat__empty">
            <h2>What would you like to fix?</h2>
            {!project && <p className="chat__empty-note">Choose a project folder to start. Your files stay in your browser.</p>}
            <div className="chat__suggestions">
              {SUGGESTIONS.map(([Icon, label, prompt]) => (
                <button key={label} type="button" className="chat__suggestion" disabled={!project} onClick={() => setDraft(prompt)}><Icon size={17} /> {label}</button>
              ))}
            </div>
          </div>
        )}
        {chat.items.map((item) => {
          if (item.type === 'user') {
            return (
              <div key={item.id} className="message message--user">
                {item.images?.map((src) => <img key={src.slice(-40)} className="message__image" src={src} alt="Attached screenshot" />)}
                {item.text}
              </div>
            );
          }
          if (item.type === 'assistant') return <div key={item.id} className="message message--assistant"><span className="message__author">Claude</span><Markdown text={item.text} /></div>;
          if (item.type === 'proposal') return <Proposal key={item.id} item={item} writable={!!project?.writable} busy={busy || working} onApply={() => apply(item)} onReject={() => patch(item.id, { status: 'rejected', report: 'rejected by the person' })} onUndo={() => undo(item)} />;
          if (item.type === 'error') {
            return (
              <div key={item.id} className="banner banner--error" role="alert">
                {item.text} {item.retry && <button type="button" className="link-button" onClick={() => setDraft(item.retry)}>Edit and try again</button>}
              </div>
            );
          }
          return <div key={item.id} className="activity">{item.text}</div>;
        })}
        {busy && <div className="activity activity--busy">Claude is working…</div>}
        <div ref={bottom} />
      </div>

      <form className="composer" onSubmit={(e) => { e.preventDefault(); send(draft); }}>
          {!project ? (
            <div className="composer__locked">Choose a folder to start chatting. <button type="button" className="link-button" onClick={onChooseFolder}>Choose folder</button></div>
          ) : !connected && (
            <div className="composer__locked">Connect Claude to start chatting. <button type="button" className="link-button" onClick={onConnect}>Connect Claude</button></div>
          )}
        {images.length > 0 && (
          <div className="composer__images">
            {images.map((img, i) => (
              <span key={img.url.slice(-40) + i} className="composer__image">
                <img src={img.url} alt={img.name} />
                <button type="button" className="icon-button" aria-label="Remove image" onClick={() => setImages((l) => l.filter((_, x) => x !== i))}><X size={12} /></button>
              </span>
            ))}
          </div>
        )}
        <div className="composer__row">
          <label className="icon-button" title="Attach a screenshot or design image">
            <ImagePlus size={19} />
            <input type="file" accept="image/*" multiple hidden disabled={!project} onChange={(e) => { addImages(e.target.files); e.target.value = ''; }} />
          </label>
          <textarea
            ref={input}
            className="composer__input"
            rows={2}
            value={draft}
            disabled={!project || !connected}
            placeholder="Ask about your project, or describe a problem…"
            aria-label="Message"
            onChange={(e) => setDraft(e.target.value)}
            onPaste={(e) => e.clipboardData.files.length && addImages(e.clipboardData.files)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send(draft);
              }
            }}
          />
          {busy ? (
            <button type="button" className="button" onClick={() => abort.current?.abort()}><Square size={15} /> Stop</button>
          ) : (
            <button type="submit" className="button button--primary" disabled={!project || !connected || (!draft.trim() && !images.length)}><Send size={16} /> Send</button>
          )}
        </div>
      </form>
    </div>
  );
}
