'use client';
import { useEffect, useState } from 'react';
import { MessageSquare, X } from 'lucide-react';
import { getFile, readText } from '@/lib/project/fs';
import { isSecretPath } from '@/lib/project/protected';

export default function FileViewer({ project, path, onClose, onAsk }) {
  const [state, setState] = useState({ loading: true });

  useEffect(() => {
    let url;
    let alive = true;
    (async () => {
      if (isSecretPath(path)) return { message: 'This file may hold passwords or keys, so it is not shown and never sent to Claude.' };
      if (/\.(png|jpe?g|gif|webp|ico|svg)$/i.test(path)) {
        const file = await getFile(project, path);
        url = URL.createObjectURL(file);
        return { image: url };
      }
      return { text: await readText(project, path) };
    })()
      .catch((err) => ({ message: err.message }))
      .then((next) => alive && setState(next));
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [project, path]);

  return (
    <section className="viewer">
      <div className="viewer__bar">
        <span className="viewer__path">{path}</span>
        {!isSecretPath(path) && <button type="button" className="button" onClick={() => onAsk(`Please check ${path} for problems.`)}><MessageSquare size={15} /> Ask Claude about this</button>}
        <button type="button" className="icon-button" onClick={onClose} aria-label="Close file"><X size={18} /></button>
      </div>
      {state.loading && <p className="muted viewer__body">Opening…</p>}
      {state.message && <p className="muted viewer__body">{state.message}</p>}
      {state.image && <div className="viewer__body"><img className="viewer__image" src={state.image} alt={path} /></div>}
      {state.text !== undefined && (
        <pre className="viewer__body viewer__code">
          {state.text.split(/\r?\n/).map((line, i) => <span key={i} className="viewer__line">{line || ' '}</span>)}
        </pre>
      )}
    </section>
  );
}
