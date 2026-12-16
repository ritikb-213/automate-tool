import { useState } from 'react';
import { api } from '../api.js';
import { Action, Field } from './ui.jsx';

const EMPTY = { name: '', folder: '', devUrl: '', aiConsent: false, includeNodeModules: false };

export default function AddProjectForm({ onAdded }) {
  const [form, setForm] = useState(EMPTY);
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  return (
    <>
      <Field label="Folder">
        <div className="row">
          <input value={form.folder} onChange={set('folder')} placeholder="C:\path\to\project" />
          <Action variant="secondary" onClick={async () => {
            const { folder } = await api('/pick-folder', {});
            if (folder) setForm((f) => ({ ...f, folder }));
          }}>Browse…</Action>
        </div>
      </Field>
      <Field label="Name (optional)"><input value={form.name} onChange={set('name')} /></Field>
      <Field label="Local page URL" hint="Used for Before and After screenshots. Your dev server or local site must be running.">
        <input value={form.devUrl} onChange={set('devUrl')} placeholder="http://localhost:3000" />
      </Field>
      <label className="check">
        <input type="checkbox" checked={form.aiConsent} onChange={set('aiConsent')} />
        I allow task text, screenshots and relevant source files from this project to be sent to Claude. Secret files are never sent.
      </label>
      <label className="check">
        <input type="checkbox" checked={form.includeNodeModules} onChange={set('includeNodeModules')} />
        Include node_modules in backups (much slower; normally reinstallable)
      </label>
      <Action onClick={async () => {
        const project = await api('/projects', form);
        setForm(EMPTY);
        await onAdded(project);
      }}>Add project</Action>
    </>
  );
}
