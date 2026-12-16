'use client';
import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, FileText, Folder, Lock, Search } from 'lucide-react';
import { isSecretPath } from '@/lib/project/protected';

function buildTree(paths) {
  const root = { dirs: new Map(), files: [] };
  for (const path of paths) {
    const parts = path.split('/');
    const name = parts.pop();
    let node = root;
    for (const part of parts) {
      if (!node.dirs.has(part)) node.dirs.set(part, { dirs: new Map(), files: [] });
      node = node.dirs.get(part);
    }
    node.files.push({ name, path });
  }
  return root;
}

function File({ file, label, active, depth, onOpen }) {
  const secret = isSecretPath(file.path);
  return (
    <button type="button" className={`tree__row${active === file.path ? ' tree__row--active' : ''}`} style={{ '--depth': depth }} onClick={() => onOpen(file.path)} title={secret ? 'Private file: never sent to Claude' : file.path}>
      {secret ? <Lock size={14} /> : <FileText size={14} />} <span className="tree__name">{label || file.name}</span>
    </button>
  );
}

function Branch({ node, depth, active, onOpen }) {
  const [open, setOpen] = useState({});
  return (
    <>
      {[...node.dirs.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([name, child]) => (
        <div key={name}>
          <button type="button" className="tree__row" style={{ '--depth': depth }} onClick={() => setOpen((o) => ({ ...o, [name]: !o[name] }))} aria-expanded={!!open[name]}>
            {open[name] ? <ChevronDown size={14} /> : <ChevronRight size={14} />} <Folder size={14} /> <span className="tree__name">{name}</span>
          </button>
          {open[name] && <Branch node={child} depth={depth + 1} active={active} onOpen={onOpen} />}
        </div>
      ))}
      {[...node.files].sort((a, b) => a.name.localeCompare(b.name)).map((file) => <File key={file.path} file={file} depth={depth} active={active} onOpen={onOpen} />)}
    </>
  );
}

export default function FileTree({ paths, active, onOpen }) {
  const [query, setQuery] = useState('');
  const tree = useMemo(() => buildTree(paths), [paths]);
  const matches = query && paths.filter((p) => p.toLowerCase().includes(query.toLowerCase())).slice(0, 100);
  return (
    <div className="tree">
      <label className="tree__search">
        <Search size={14} />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search files" aria-label="Search files" />
      </label>
      <div className="tree__list">
        {matches ? matches.map((path) => <File key={path} file={{ path }} label={path} depth={0} active={active} onOpen={onOpen} />) : <Branch node={tree} depth={0} active={active} onOpen={onOpen} />}
        {query && matches.length === 0 && <p className="muted">No matching files</p>}
        {!paths.length && <p className="muted">This folder has no files.</p>}
      </div>
    </div>
  );
}
