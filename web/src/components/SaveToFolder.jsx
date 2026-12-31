import { useEffect, useRef, useState } from 'react';
import { Save } from 'lucide-react';
import { api } from '../api.js';
import { holdsAny, remember, remembered, saveFiles } from '../saveToFolder.js';
import { Action, BUSY, Notice } from './ui.jsx';

/** Online, TaskFixer works on its own copy of the project. This puts the changed files into the folder on this computer. */
export default function SaveToFolder({ task }) {
  const [message, setMessage] = useState('');
  const [problem, setProblem] = useState('');
  const [chosen, setChosen] = useState('');
  const done = useRef('');
  const [waiting, setWaiting] = useState(false);
  // The browser never tells a page where a folder is, so VS Code needs the path typed once.
  const [folderPath, setFolderPath] = useState(() => window.localStorage.getItem(`taskfixer-path-${task.projectId}`) || '');
  const editorLink = `vscode://file/${encodeURI(folderPath.trim().replace(/^"|"$/g, '').replace(/\\/g, '/'))}`;
  const supported = typeof window.showDirectoryPicker === 'function';
  const stamp = `${task.id}:${task.status}:${(task.changes || []).length}:${task.backups?.length || 0}:${!!task.restored}`;

  const save = async (folder, before, options, list) => {
    const files = list || (await api(`/tasks/${task.id}/changed`)).files;
    const result = await saveFiles(folder, files, before, options);
    setChosen(folder.name);
    setWaiting(false);
    await remember(task.projectId, { folder, saved: result.saved });
    setMessage(result.written.length ? `Saved to ${folder.name}: ${result.written.join(', ')}` : `${folder.name} is already up to date.`);
    setProblem(result.skipped.length ? `Not saved: ${result.skipped.join(', ')}` : '');
  };

  // Once the folder is allowed, later changes are saved by themselves.
  useEffect(() => {
    if (!supported || BUSY.includes(task.status) || done.current === stamp) return;
    done.current = stamp;
    (async () => {
      const kept = await remembered(task.projectId);
      if (kept) setChosen(kept.folder.name);
      if (kept && await kept.folder.queryPermission({ mode: 'readwrite' }) === 'granted') await save(kept.folder, kept.saved);
      else setWaiting(!!task.changes?.length);
    })().catch((err) => setProblem(err.message));
  }, [stamp]); // eslint-disable-line react-hooks/exhaustive-deps

  // A different folder: the changed files are saved into it straight away, and later changes go there too.
  const changeFolder = async () => {
    let folder;
    try { folder = await window.showDirectoryPicker({ mode: 'readwrite' }); }
    catch (err) { if (err.name === 'AbortError') return; throw err; }
    const { files } = await api(`/tasks/${task.id}/changed`);
    if (!await holdsAny(folder, files) && !window.confirm(`${folder.name} does not have these files yet. Save them there anyway?`)) return;
    await save(folder, {}, { createMissing: true }, files);
  };

  if (!supported) return <Notice tone="warn">To save changes into your folder, open TaskFixer in Chrome or Edge.</Notice>;
  return (
    <Notice tone={problem ? 'warn' : undefined}>
      <div>
        <Action icon={Save} disabled={BUSY.includes(task.status)} onClick={async () => {
          let kept = await remembered(task.projectId);
          if (!kept || await kept.folder.requestPermission({ mode: 'readwrite' }) !== 'granted') {
            try { kept = { folder: await window.showDirectoryPicker({ mode: 'readwrite' }), saved: kept?.saved }; }
            catch (err) { if (err.name === 'AbortError') return; throw err; }
          }
          try { await save(kept.folder, kept.saved); }
          catch (err) { await remember(task.projectId, undefined); throw err; }
        }}>Save changes to my folder</Action>
        {chosen && <Action variant="secondary" disabled={BUSY.includes(task.status)} onClick={changeFolder}>Change folder</Action>}
        <p className="muted">{message || 'Choose your project folder once and allow editing.'}</p>
        {waiting && <p><strong>Not saved yet.</strong> Press “Save changes to my folder” and choose “Allow on every visit”.</p>}
        {problem && <p>{problem}</p>}
        <div className="row">
          <input className="grow" aria-label="Folder path on your computer" value={folderPath} placeholder="Folder path, for example C:\Users\you\Desktop\project"
            onChange={(e) => { setFolderPath(e.target.value); window.localStorage.setItem(`taskfixer-path-${task.projectId}`, e.target.value); }} />
          {folderPath.trim() && <a className="button button--secondary" href={editorLink}>Open in VS Code</a>}
        </div>
      </div>
    </Notice>
  );
}
