import { useState } from 'react';
import { Action, BUSY, Card, Notice } from './ui.jsx';

/** This ticket's own Figma design link. The design is only read. */
export default function FigmaLink({ task, act, connected }) {
  const [url, setUrl] = useState(task.figmaUrl || '');
  const busy = BUSY.includes(task.status);
  return (
    <Card title="Figma Design Link">
      <div className="row">
        <input className="grow" value={url} aria-label="Figma design link" placeholder="https://www.figma.com/design/…?node-id=…" onChange={(e) => setUrl(e.target.value)} />
        <Action disabled={busy || !url.trim() || url.trim() === task.figmaUrl} onClick={() => act('figma', { url })}>{task.figmaUrl ? 'Save Figma link' : 'Add Figma link'}</Action>
        {task.figmaUrl && <a className="button button--secondary" href={task.figmaUrl} target="_blank" rel="noreferrer">Open in Figma</a>}
        {task.figmaUrl && <Action variant="secondary" disabled={busy} onClick={() => act('figma', { url: '' })}>Remove Figma link</Action>}
      </div>
      {connected === false && <Notice tone="warn">The design cannot be read yet: add FIGMA_TOKEN to the .env file and start the tool again.</Notice>}
      {task.unread?.filter((u) => u.url === task.figmaUrl).map((u) => <Notice key={u.url} tone="danger">Figma was not read: {u.reason}</Notice>)}
    </Card>
  );
}
