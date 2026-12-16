import { useState } from 'react';
import { useApi } from '../api.js';
import { Card } from '../components/ui.jsx';
import ChatPanel from '../components/ChatPanel.jsx';

export default function Chat() {
  const { data: projects } = useApi('/projects');
  const [chosen, setChosen] = useState('');
  if (!projects) return <p className="muted">Loading…</p>;
  const projectId = chosen || projects[0]?.id || '';
  return (
    <>
      <h1 className="page-title">Claude Chat</h1>
      <Card actions={(
        <select value={projectId} onChange={(e) => setChosen(e.target.value)} aria-label="Project">
          {!projects.length && <option value="">No project yet</option>}
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      )} title="Ask Claude">
        <ChatPanel key={projectId} projectId={projectId || undefined} />
      </Card>
    </>
  );
}
