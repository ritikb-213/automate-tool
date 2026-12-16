import { useState } from 'react';
import { Upload } from 'lucide-react';
import { api } from '../api.js';
import { Notice } from './ui.jsx';

/** Google only signs people in for apps it knows, so it needs the key file Google issues for this copy. */
export default function GoogleSetup({ onSaved }) {
  const [error, setError] = useState('');
  const useFile = async (file) => {
    setError('');
    try {
      let data;
      try { data = JSON.parse(await file.text()); } catch { data = null; }
      if (data?.web) throw new Error('That key is for a “Web application”. Create one of type “Desktop app” instead.');
      if (!data?.installed?.client_id) throw new Error('That is not the file Google gave you. Its name starts with “client_secret”.');
      await api('/auth/setup', { clientId: data.installed.client_id, clientSecret: data.installed.client_secret });
      await onSaved();
    } catch (e) {
      setError(e.message);
    }
  };
  return (
    <div className="login__setup">
      <p className="muted">Google needs a key file for your copy of TaskFixer. <a href="https://console.cloud.google.com/auth/clients/create" target="_blank" rel="noreferrer">Create one in Google Cloud</a> (type “Desktop app”), download the JSON file and choose it here.</p>
      <label className="button button--secondary login__file">
        <Upload size={15} /> Choose the downloaded file
        <input type="file" accept=".json,application/json" onChange={(e) => { const file = e.target.files[0]; e.target.value = ''; if (file) useFile(file); }} />
      </label>
      {error && <Notice tone="danger">{error}</Notice>}
    </div>
  );
}
