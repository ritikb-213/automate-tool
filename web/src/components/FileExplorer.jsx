import { useState } from 'react';
import { ChevronDown, ChevronRight, FileText, Folder } from 'lucide-react';
import { api, useApi } from '../api.js';

function tree(paths) {
  const root = { dirs: {}, files: [] };
  for (const path of paths) {
    const parts = path.split('/');
    const name = parts.pop();
    let node = root;
    for (const part of parts) node = node.dirs[part] ??= { dirs: {}, files: [] };
    node.files.push({ name, path });
  }
  return root;
}

function Branch({ node, depth, marked, onOpen }) {
  const [open, setOpen] = useState({});
  return (
    <>
      {Object.keys(node.dirs).sort().map((name) => (
        <div key={name}>
          <button type="button" className="tree__row" style={{ '--depth': depth }} aria-expanded={!!open[name]} onClick={() => setOpen((o) => ({ ...o, [name]: !o[name] }))}>
            {open[name] ? <ChevronDown size={13} /> : <ChevronRight size={13} />} <Folder size={13} /> {name}
          </button>
          {open[name] && <Branch node={node.dirs[name]} depth={depth + 1} marked={marked} onOpen={onOpen} />}
        </div>
      ))}
      {node.files.sort((a, b) => a.name.localeCompare(b.name)).map((f) => (
        <button key={f.path} type="button" className={`tree__row${marked?.includes(f.path) ? ' tree__row--marked' : ''}`} style={{ '--depth': depth }} title={f.path} onClick={() => onOpen(f.path)}>
          <FileText size={13} /> {f.name}
        </button>
      ))}
    </>
  );
}

/** Read-only view of the project's code. `marked` highlights files Claude wants to change. */
export default function FileExplorer({ projectId, marked }) {
  const { data, error } = useApi(`/projects/${projectId}/files`);
  const [file, setFile] = useState(null);
  const [problem, setProblem] = useState('');
  const open = (path) => api(`/projects/${projectId}/file?path=${encodeURIComponent(path)}`).then((f) => { setFile(f); setProblem(''); }).catch((e) => setProblem(e.message));

  if (error) return <div className="notice notice--danger">{error}</div>;
  if (!data) return <p className="muted">Reading files…</p>;
  return (
    <div className="tree">
      {problem && <div className="notice notice--danger">{problem}</div>}
      <Branch node={tree(data.files)} depth={0} marked={marked} onOpen={open} />
      {!data.files.length && <p className="muted">No code files found.</p>}
      {file && (
        <div className="modal" role="dialog" aria-label={file.path}>
          <div className="modal__box">
            <div className="card__head"><h2 className="card__title">{file.path}</h2><button type="button" className="button button--secondary" onClick={() => setFile(null)}>Close</button></div>
            <pre className="code">{file.text}</pre>
          </div>
        </div>
      )}
    </div>
  );
}
