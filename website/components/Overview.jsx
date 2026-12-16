'use client';
import { AlertTriangle, CheckCircle2, Sparkles } from 'lucide-react';

export default function Overview({ project, info, onAsk, onOpen }) {
  if (!info) return <div className="panel"><p className="muted">Checking your project…</p></div>;
  return (
    <div className="panel">
      <h2 className="panel__title">{project.name}</h2>
      <div className="stats">
        <div className="stats__item"><strong className="stats__value">{info.files}</strong> files</div>
        <div className="stats__item"><strong className="stats__value">{info.stack.join(', ') || 'Unknown'}</strong> technology</div>
        <div className="stats__item"><strong className="stats__value">{info.issues.length}</strong> quick-check findings</div>
      </div>
      {project.truncated && <div className="banner banner--warn">This folder is very large, so only part of it was read.</div>}
      <h3 className="panel__subtitle">Quick checks</h3>
      <p className="muted">Runs on your computer without Claude: syntax errors, broken imports and packages missing from package.json. It can miss things and can be wrong about path aliases.</p>
      {info.issues.length === 0 ? (
        <p className="ok"><CheckCircle2 size={16} /> No obvious problems found.</p>
      ) : (
        <ul className="issues">
          {info.issues.map((issue, i) => (
            <li key={i} className="issues__item">
              <AlertTriangle size={15} />
              <span><strong>{issue.type}</strong> in <button type="button" className="link-button" onClick={() => onOpen(issue.path)}>{issue.path}</button><br /><span className="muted">{issue.detail}</span></span>
            </li>
          ))}
        </ul>
      )}
      <button type="button" className="button button--primary" onClick={() => onAsk('Analyze my project. Find bugs, errors, missing dependencies and potential issues, and explain them simply.')}>
        <Sparkles size={16} /> Ask Claude for a full analysis
      </button>
      {info.scripts.length > 0 && <p className="muted">A website cannot run commands. To check the build yourself, run: {info.scripts.map((s) => `npm run ${s}`).join(', ')}</p>}
    </div>
  );
}
