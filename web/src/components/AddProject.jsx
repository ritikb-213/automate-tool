import { useState } from 'react';
import { FolderPlus } from 'lucide-react';
import { api, useApi } from '../api.js';
import { Action, Field } from './ui.jsx';

/** The folder is chosen in the computer's own folder window; there is no path to type. */
export default function AddProject({ onAdded }) {
  const { data: state } = useApi('/state');
  if (state?.hosted) return <AddFromGit onAdded={onAdded} />;
  return <AddFromFolder onAdded={onAdded} />;
}

/** On the website there is no folder window: the project is copied from a public Git repository. */
function AddFromGit({ onAdded }) {
  const [url, setUrl] = useState('');
  const [branch, setBranch] = useState('');
  const [name, setName] = useState('');
  const [devUrl, setDevUrl] = useState('');
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <div className="add-project">
      <Field label="Repository address" hint="A public repository, for example https://github.com/owner/repo. TaskFixer never pushes; you download the changes as a patch.">
        <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://github.com/owner/repo" />
      </Field>
      <Field label="Branch (optional)"><input value={branch} onChange={(e) => setBranch(e.target.value)} placeholder="main" /></Field>
      <Field label="Project name (optional)"><input value={name} onChange={(e) => setName(e.target.value)} /></Field>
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
            const project = await api('/projects/git', { url, branch, name, devUrl: site, aiConsent: consent });
            setUrl(''); setBranch(''); setName(''); setDevUrl(''); setConsent(false);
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
