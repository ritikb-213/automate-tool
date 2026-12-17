'use client';
import { CheckCircle2, FolderPlus, MessageSquare, PlugZap, RotateCcw } from 'lucide-react';

export default function Welcome({ connected, loading, recent, onAdd, onReopen, onConnect }) {
  const steps = [
    [FolderPlus, 'Choose a project folder', 'Grant browser access. Your files stay on your device.', false],
    [PlugZap, 'Connect Claude', 'Optional until you want to chat.', connected],
    [MessageSquare, 'Ask and approve', 'Claude explains problems and suggests fixes. You decide.', false],
  ];
  return (
    <main className="welcome">
      <h1 className="welcome__title">Fix your code by just asking</h1>
      <p className="welcome__lead">Use TaskFixer in this browser—no download, local app, or server startup. Choose a project folder, connect Claude, and approve each change.</p>
      <div className="welcome__actions">
        <button type="button" className="button button--primary button--large" onClick={onAdd} disabled={!!loading}>
          <FolderPlus size={18} /> {loading || 'Add Folder'}
        </button>
        {recent && <button type="button" className="button button--large" onClick={onReopen}><RotateCcw size={16} /> Reopen “{recent.name}”</button>}
      </div>
      <ol className="welcome__steps">
        {steps.map(([Icon, title, text, done], i) => (
          <li key={title} className="welcome__step">
            <span className="welcome__icon">{done ? <CheckCircle2 size={20} /> : <Icon size={20} />}</span>
            <strong>{i + 1}. {title}</strong>
            <span className="welcome__text">{text}</span>
            {i === 1 && !connected && <button type="button" className="link-button" onClick={onConnect}>Connect now</button>}
          </li>
        ))}
      </ol>
    </main>
  );
}
