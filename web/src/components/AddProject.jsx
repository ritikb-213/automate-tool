import { useRef, useState } from 'react';
import { FolderPlus } from 'lucide-react';
import { api, useApi } from '../api.js';
import { Action, Field } from './ui.jsx';
import { filesIn, remember } from '../saveToFolder.js';
import { editorLink, keepFolderPath } from '../editor.js';

/** The folder is chosen in the computer's own folder window; there is no path to type. */
export default function AddProject({ onAdded }) {
  const { data: state } = useApi('/state');
  if (state?.hosted) return <><UploadFolder onAdded={onAdded} /><h3 className="add-project__or">Or add it from a Git repository</h3><AddFromGit onAdded={onAdded} /></>;
  return <AddFromFolder onAdded={onAdded} />;
}

/** On the website there is no folder window: the project is copied from a public Git repository. */
function AddFromGit({ onAdded }) {
  const [url, setUrl] = useState('');
  const [branch, setBranch] = useState('');
  const [name, setName] = useState('');
  const [touched, setTouched] = useState(false);
  const [devUrl, setDevUrl] = useState('');
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  // The name is filled in from the repository address until you type your own.
  const repoName = url.trim().replace(/[?#].*$/, '').replace(/\/$/, '').replace(/\.git$/, '').split('/').pop() || '';
  const shownName = touched ? name : repoName;
  return (
    <div className="add-project">
      <Field label="Repository address" hint="A public repository, for example https://github.com/owner/repo. TaskFixer never pushes; you download the changes as a patch.">
        <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://github.com/owner/repo" />
      </Field>
      <Field label="Branch (optional)"><input value={branch} onChange={(e) => setBranch(e.target.value)} placeholder="main" /></Field>
      <Field label="Project name" hint="Filled in from the repository address; change it if you like."><input value={shownName} onChange={(e) => { setTouched(true); setName(e.target.value); }} /></Field>
      <Field label="Website address" hint="The live page this project builds, used for screenshots.">
        <input value={devUrl} onChange={(e) => setDevUrl(e.target.value)} placeholder="https://example.com" />
      </Field>
      <label className="check"><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} /> I allow task text, screenshots and relevant code from this project to be sent to Claude. Password and key files are never sent.</label>
      <div className="row">
        <Action disabled={!consent || !url.trim() || busy} onClick={async () => {
          setBusy(true);
          try {
            let site = devUrl.trim();
            if (site && !/^https?:\/\//i.test(site)) site = `https://${site}`;
            const project = await api('/projects/git', { url, branch, name: shownName, devUrl: site, aiConsent: consent });
            setUrl(''); setBranch(''); setName(''); setTouched(false); setDevUrl(''); setConsent(false);
            await onAdded?.(project);
          } finally {
            setBusy(false);
          }
        }}>{busy ? 'Copying the repository…' : 'Add project'}</Action>
      </div>
    </div>
  );
}

function AddFromFolder({ onAdded }) {
  const [folder, setFolder] = useState('');
  const [name, setName] = useState('');
  const [devUrl, setDevUrl] = useState('');
  const [consent, setConsent] = useState(false);
  const base = folder.split(/[\\/]/).filter(Boolean).pop() || '';

  const choose = async () => {
    const result = await api('/pick-folder', {});
    if (result.folder) setFolder(result.folder);
  };

  if (!folder) return <Action icon={FolderPlus} onClick={choose}>Add Folder</Action>;
  return (
    <div className="add-project">
      <p className="add-project__folder"><strong>{base}</strong> <span className="muted">{folder}</span></p>
      <Field label="Project name"><input value={name} placeholder={base} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="Website address" hint="The page this project builds, for example http://localhost:3000 or your live site.">
        <input value={devUrl} onChange={(e) => setDevUrl(e.target.value)} placeholder="http://localhost:3000" />
      </Field>
      <label className="check"><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} /> I allow task text, screenshots and relevant code from this project to be sent to Claude. Password and key files are never sent.</label>
      <div className="row">
        <Action disabled={!consent} onClick={async () => {
          let url = devUrl.trim();
          if (url && !/^https?:\/\//i.test(url)) url = `${/^(localhost|127\.)/.test(url) ? 'http' : 'https'}://${url}`;
          const project = await api('/projects', { folder, name, devUrl: url, aiConsent: consent });
          setFolder('');
          setName('');
          setDevUrl('');
          setConsent(false);
          if (project.editorError) window.alert(project.editorError);
          await onAdded?.(project);
        }}>Save project</Action>
        <Action variant="secondary" onClick={choose}>Choose another folder</Action>
        <button type="button" className="link-button" onClick={() => setFolder('')}>Cancel</button>
      </div>
    </div>
  );
}

const SKIP = /(^|\/)(node_modules|\.git|dist|build|out|\.next|\.cache|coverage|vendor|\.svn|\.idea)(\/|$)/;
const SECRETISH = /(^|\/)(\.env[^/]*|[^/]*\.(pem|key|p12|pfx)|id_(rsa|ed25519)[^/]*|\.npmrc|\.netrc)$/i;
const toBase64 = async (file) => {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
};

/** Website: the folder is chosen in this computer's own file window and copied to your private space on the server. */
function UploadFolder({ onAdded }) {
  const input = useRef(null);
  const [where, setWhere] = useState('');
  const [phase, setPhase] = useState('idle'); // idle | uploading | ready
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const [up, setUp] = useState(null);
  const [name, setName] = useState('');
  const [devUrl, setDevUrl] = useState('');
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);

  // Chrome and Edge give a folder that can be written to later, so changes then save by themselves.
  const handle = useRef(null);
  const choose = async () => {
    handle.current = null;
    if (typeof window.showDirectoryPicker !== 'function') { input.current?.click(); return; }
    setError('');
    let folder;
    try { folder = await window.showDirectoryPicker({ mode: 'readwrite' }); }
    catch (err) { if (err.name !== 'AbortError') setError(err.message); return; }
    handle.current = folder;
    setPhase('uploading');
    setProgress('Reading the folder…');
    try { await upload(folder.name, await filesIn(folder, SKIP)); }
    catch (err) { setError(err.message); setPhase('idle'); }
  };

  const chosen = async (event) => {
    const all = [...event.target.files];
    event.target.value = '';
    if (!all.length) return;
    const folderName = (all[0].webkitRelativePath || '').split('/')[0] || 'Project';
    await upload(folderName, all.map((f) => ({ f, rel: f.webkitRelativePath.split('/').slice(1).join('/') })));
  };

  const upload = async (folderName, all) => {
    setError('');
    const files = all.filter(({ f, rel }) => rel && !SKIP.test(rel) && !SECRETISH.test(rel) && f.size <= 5 * 1024 * 1024);
    if (!files.length) { setError('No project files were found in that folder.'); setPhase('idle'); return; }
    setPhase('uploading');
    let id = '';
    try {
      id = (await api('/projects/upload/start', {})).id;
      let sent = 0;
      for (let i = 0; i < files.length;) {
        const batch = [];
        let size = 0;
        while (i < files.length && batch.length < 150 && size < 2.5 * 1024 * 1024) {
          const { f, rel } = files[i];
          batch.push({ path: rel, data: await toBase64(f) });
          size += f.size;
          i += 1;
        }
        await api(`/projects/upload/${id}/files`, { files: batch });
        sent += batch.length;
        setProgress(`Copying ${sent} of ${files.length} files…`);
      }
      setUp({ id, folderName, count: files.length });
      setName(folderName);
      setPhase('ready');
    } catch (err) {
      if (id) await api(`/projects/upload/${id}/cancel`, {}).catch(() => {});
      setError(err.message);
      setPhase('idle');
    }
  };
  const cancel = async () => { if (up) await api(`/projects/upload/${up.id}/cancel`, {}).catch(() => {}); setUp(null); setPhase('idle'); setConsent(false); };

  return (
    <div className="add-project">
      <input ref={input} type="file" webkitdirectory="" directory="" multiple hidden onChange={chosen} />
      {phase === 'idle' && (
        <>
          <Action icon={FolderPlus} onClick={choose}>Choose folder from your computer</Action>
          <p className="muted">Opens your computer’s own file window. When Chrome asks to save changes, allow it: fixes are then saved into this folder by themselves. Dependencies (node_modules), build folders, .git and password or key files are left out. The name is taken from the folder.</p>
        </>
      )}
      {phase === 'uploading' && <p>{progress || 'Starting…'}</p>}
      {phase === 'ready' && (
        <>
          <p className="add-project__folder"><strong>{up.folderName}</strong> <span className="muted">{up.count} files copied</span></p>
          <Field label="Project name"><input value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label="Website address" hint="The live page this project builds, used for screenshots.">
            <input value={devUrl} onChange={(e) => setDevUrl(e.target.value)} placeholder="https://example.com" />
          </Field>
          <Field label="Folder path (to open VS Code)" hint="Optional. In File Explorer, open the folder, click the address bar and copy it. A web page cannot read this by itself.">
            <input value={where} onChange={(e) => setWhere(e.target.value)} placeholder="E:\Projects\my-site" />
          </Field>
          <label className="check"><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} /> I allow task text, screenshots and relevant code from this project to be sent to the AI engine. Password and key files are never sent.</label>
          <div className="row">
            <Action disabled={!consent || busy} onClick={async () => {
              setBusy(true);
              try {
                let site = devUrl.trim();
                if (site && !/^https?:\/\//i.test(site)) site = `https://${site}`;
                const project = await api(`/projects/upload/${up.id}/finish`, { name, folderName: up.folderName, devUrl: site, aiConsent: consent });
                if (handle.current) await remember(project.id, { folder: handle.current, saved: {} });
                if (where.trim()) { keepFolderPath(project.id, where.trim()); window.location.assign(editorLink(where)); }
                setUp(null); setPhase('idle'); setConsent(false); setDevUrl(''); setWhere('');
                await onAdded?.(project);
              } catch (err) { setError(err.message); setUp(null); setPhase('idle'); } finally { setBusy(false); }
            }}>{busy ? 'Adding…' : 'Add project'}</Action>
            <button type="button" className="link-button" onClick={cancel}>Cancel</button>
          </div>
        </>
      )}
      {error && <p className="notice notice--danger">{error}</p>}
    </div>
  );
}
