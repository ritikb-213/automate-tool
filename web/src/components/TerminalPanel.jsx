import { useState } from 'react';
import { SquareTerminal, Play, X } from 'lucide-react';
import { api } from '../api.js';
import { Action, Notice } from './ui.jsx';

/** One command, exactly as it will run. It runs once, only after you press the button for it. */
export function CommandCard({ task, entry, reload }) {
  const waiting = entry.status === 'pending';
  return (
    <div className={`term__card term__card--${entry.status}`}>
      <div className="term__command"><span aria-hidden="true">$ </span>{entry.command}</div>
      <div className="muted">In your project folder · {entry.risk} · asked by {entry.source}</div>
      {entry.notes?.map((n) => <div key={n} className="muted">{n}</div>)}
      {waiting && (
        <div className="row">
          <Action icon={Play} confirm={`Run this command once?\n\n$ ${entry.command}\n\nIt runs in your project folder (${entry.risk}).`} onClick={async () => { await api(`/tasks/${task.id}/terminal/${entry.id}/run`, { approved: true }); await reload(); }}>Approve and run once</Action>
          <Action variant="secondary" icon={X} onClick={async () => { await api(`/tasks/${task.id}/terminal/${entry.id}/cancel`, {}); await reload(); }}>Cancel</Action>
        </div>
      )}
      {entry.status === 'running' && <p className="muted">Running…</p>}
      {['done', 'failed'].includes(entry.status) && (
        <>
          <p><strong>{entry.status === 'done' ? 'Finished' : `Stopped with code ${entry.code}`}</strong>{entry.changed?.length ? ` · changed: ${entry.changed.join(', ')}` : ''}</p>
          <pre className="term__output">{entry.output || '(no output)'}</pre>
        </>
      )}
      {entry.status === 'cancelled' && <p className="muted">Cancelled. Nothing ran.</p>}
    </div>
  );
}

/** The tool's terminal: type a command or let Claude suggest one; you approve each command before it runs. */
export default function TerminalPanel({ task, reload }) {
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const list = [...(task.terminal || [])].reverse();
  const ask = async () => {
    setError('');
    try {
      await api(`/tasks/${task.id}/terminal`, { command: text });
      setText('');
      await reload();
    } catch (e) { setError(e.message); }
  };
  return (
    <div className="term">
      <Notice>In autonomous mode, routine safe commands (reading, project scripts, installing packages the project already lists) run by themselves. Anything else waits here for your approval. Nothing is chained, downloaded, committed or pushed.</Notice>
      <form className="chat__form" onSubmit={(e) => { e.preventDefault(); ask(); }}>
        <input value={text} aria-label="Terminal command" placeholder="For example: npm run build" onChange={(e) => setText(e.target.value)} />
        <button type="submit" className="button button--primary" disabled={!text.trim()}><SquareTerminal size={15} /> Ask to run</button>
      </form>
      {error && <Notice tone="danger">{error}</Notice>}
      {!list.length && <p className="muted">No commands yet. Claude can also suggest one in the ticket chat; it appears here for your approval.</p>}
      {list.map((entry) => <CommandCard key={entry.id} task={task} entry={entry} reload={reload} />)}
    </div>
  );
}
