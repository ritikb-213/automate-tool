'use client';
import { useCallback, useEffect, useState } from 'react';
import { Download, Trash2 } from 'lucide-react';
import { backupZip, deleteBackup, listBackups } from '@/lib/project/backup';
import { download } from '@/lib/download';

export default function Backups({ project }) {
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(() => listBackups(project.name).then(setItems).catch((e) => setError(e.message)), [project.name]);
  useEffect(() => { load(); }, [load]);

  return (
    <div className="panel">
      <h2 className="panel__title">Backups and change history</h2>
      <p className="muted">A full copy of your project is saved and checked in this browser before every change. Private files, node_modules and build folders are not included. Clearing browser data removes backups, so download important ones.</p>
      {error && <div className="banner banner--error">{error}</div>}
      {items?.length === 0 && <p className="muted">No changes yet.</p>}
      <ul className="backups">
        {items?.map((b) => (
          <li key={b.id} className="backups__item">
            <div>
              <strong>{b.label}</strong>
              <div className="muted">{new Date(b.createdAt).toLocaleString()} · {b.paths.length} files · changed: {b.changes.map((c) => c.path).join(', ') || 'nothing'}</div>
            </div>
            <button type="button" className="button" onClick={async () => download(await backupZip(b), `${b.project}-backup-${b.createdAt.slice(0, 19).replace(/:/g, '-')}.zip`)}><Download size={15} /> Download</button>
            <button type="button" className="icon-button" aria-label="Delete backup" onClick={async () => {
              if (window.confirm('Delete this backup permanently? You will no longer be able to undo that change here.')) { await deleteBackup(b); load(); }
            }}><Trash2 size={16} /></button>
          </li>
        ))}
      </ul>
    </div>
  );
}
