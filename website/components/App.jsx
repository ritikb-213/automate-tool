'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Archive, FolderOpen, LayoutDashboard, MessageSquare, PanelLeft, Wrench } from 'lucide-react';
import * as db from '@/lib/db';
import { canPickFolder, fromFileList, loadFolder, pickFolder } from '@/lib/project/fs';
import { inspectProject } from '@/lib/project/checks';
import ClaudeStatus from './ClaudeStatus';
import ConnectDialog from './ConnectDialog';
import FileTree from './FileTree';
import FileViewer from './FileViewer';
import Chat from './Chat';
import Overview from './Overview';
import Backups from './Backups';

const TABS = [['chat', 'Chat', MessageSquare], ['overview', 'Overview', LayoutDashboard], ['backups', 'Backups', Archive]];

export default function App() {
  const [project, setProject] = useState(null);
  const [info, setInfo] = useState(null);
  const [recent, setRecent] = useState(null);
  const [connected, setConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [tab, setTab] = useState('chat');
  const [openPath, setOpenPath] = useState(null);
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState('');
  const [error, setError] = useState('');
  const [sidebar, setSidebar] = useState(false);
  const [version, setVersion] = useState(0); // bumps when files on disk change
  const fallbackInput = useRef(null);

  useEffect(() => {
    fetch('/api/session').then((r) => r.json()).then((d) => setConnected(!!d.connected)).catch(() => {});
    db.get('recent', 'folder').then((h) => setRecent(h || null)).catch(() => {});
  }, []);

  const show = useCallback(async (load) => {
    setError('');
    setLoading('Reading your folder…');
    try {
      const next = await load();
      setProject(next);
      setOpenPath(null);
      setInfo(null);
      setTab('chat');
      if (next.handle) await db.put('recent', 'folder', next.handle).then(() => setRecent(next.handle)).catch(() => {});
      inspectProject(next).then(setInfo).catch(() => {});
    } catch (err) {
      if (err.name !== 'AbortError') setError(err.name === 'SecurityError' ? 'The browser blocks this folder. Choose a normal project folder.' : err.message);
    } finally {
      setLoading('');
    }
  }, []);

  const addFolder = () => (canPickFolder() ? show(pickFolder) : fallbackInput.current.click());
  const reopen = () => show(async () => {
    if ((await recent.requestPermission?.({ mode: 'read' })) === 'denied') throw new Error('Permission was not given');
    return loadFolder(recent);
  });

  const refresh = useCallback(async () => {
    if (!project?.handle) return;
    const next = await loadFolder(project.handle);
    project.files = next.files;
    setVersion((v) => v + 1);
    setInfo(await inspectProject(project));
  }, [project]);

  const ask = (text) => {
    setDraft(text);
    setOpenPath(null);
    setTab('chat');
  };

  return (
    <div className="app">
      <header className="app__header">
        {project && (
          <button type="button" className="icon-button app__menu" onClick={() => setSidebar((s) => !s)} aria-label="Show files"><PanelLeft size={18} /></button>
        )}
        <span className="app__brand"><Wrench size={18} /> TaskFixer</span>
        <span className="app__spacer" />
        <button
          type="button"
          className="button"
          onClick={addFolder}
          aria-label={project ? 'Change folder' : 'Choose folder'}
          title={project ? 'Change folder' : 'Choose folder'}
        >
          <FolderOpen size={16} /> <span className="button__label">{project ? 'Change folder' : 'Choose folder'}</span>
        </button>
        <ClaudeStatus connected={connected} onConnect={() => setConnecting(true)} onDisconnected={() => setConnected(false)} />
      </header>

      <input
        ref={fallbackInput}
        type="file"
        hidden
        webkitdirectory=""
        onChange={(e) => {
          const files = [...e.target.files];
          e.target.value = '';
          if (files.length) show(async () => fromFileList(files));
        }}
      />

      {error && <div className="banner banner--error" role="alert">{error}</div>}

      <div className="workspace">
        <aside className={`workspace__sidebar${sidebar ? ' workspace__sidebar--open' : ''}`}>
          {project ? (
            <div className="workspace__project" title={project.name}><FolderOpen size={16} /> {project.name}</div>
          ) : (
            <div className="workspace__project"><FolderOpen size={16} /> Project files</div>
          )}
          {project ? (
            <FileTree key={`${project.name}-${version}`} paths={[...project.files.keys()]} active={openPath} onOpen={(p) => { setOpenPath(p); setSidebar(false); }} />
          ) : (
            <div className="workspace__empty-files">
              <p>Choose a project folder to see its files here.</p>
              {recent && <button type="button" className="link-button" onClick={reopen}>Reopen “{recent.name}”</button>}
            </div>
          )}
        </aside>
        <main className="workspace__main">
          <nav className="tabs">
            {TABS.map(([id, label, Icon]) => (
              <button key={id} type="button" className={`tabs__item${tab === id && !openPath ? ' tabs__item--active' : ''}`} onClick={() => { setTab(id); setOpenPath(null); }}>
                <Icon size={15} /> {label}
              </button>
            ))}
            {loading && <span className="tabs__note">{loading}</span>}
          </nav>
          {project && !project.writable && <div className="banner banner--warn">This browser can only read your folder. Use Chrome or Edge to apply fixes directly; here you can download changed files instead.</div>}
          {openPath && <FileViewer key={`${openPath}-${version}`} project={project} path={openPath} onClose={() => setOpenPath(null)} onAsk={ask} />}
          <div className="workspace__panel" hidden={!!openPath || tab !== 'chat'}>
            <Chat
              key={project?.id || 'empty-workspace'}
              project={project}
              info={info}
              connected={connected}
              draft={draft}
              setDraft={setDraft}
              onConnect={() => setConnecting(true)}
              onChooseFolder={addFolder}
              onExpired={() => setConnected(false)}
              onFilesChanged={refresh}
            />
          </div>
          {!openPath && tab === 'overview' && (project ? (
            <Overview project={project} info={info} onAsk={ask} onOpen={setOpenPath} />
          ) : (
            <div className="workspace__empty-state">
              <h2>Choose a project folder</h2>
              <p>TaskFixer needs your permission to read the project before it can show an overview.</p>
              <button type="button" className="button button--primary" onClick={addFolder}><FolderOpen size={16} /> Choose folder</button>
            </div>
          ))}
          {!openPath && tab === 'backups' && (project ? (
            <Backups project={project} />
          ) : (
            <div className="workspace__empty-state">
              <h2>Choose a project folder</h2>
              <p>Backups are kept in this browser for each project you open.</p>
              <button type="button" className="button button--primary" onClick={addFolder}><FolderOpen size={16} /> Choose folder</button>
            </div>
          ))}
        </main>
      </div>

      {connecting && <ConnectDialog onClose={() => setConnecting(false)} onConnected={() => { setConnected(true); setConnecting(false); }} />}
    </div>
  );
}
