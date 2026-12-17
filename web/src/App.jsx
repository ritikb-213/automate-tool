import { useEffect, useState } from 'react';
import { ClipboardList, FileCheck2, FolderOpen, Globe, LayoutDashboard, MessageSquare, KeyRound, Moon, Settings as Cog, Sun, Wrench } from 'lucide-react';
import { getCompanionToken, isHostedApp, useApi } from './api.js';
import SignIns from './pages/SignIns.jsx';
import ClaudeButton from './components/ClaudeButton.jsx';
import CompanionConnect from './components/CompanionConnect.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Projects from './pages/Projects.jsx';
import Tasks from './pages/Tasks.jsx';
import Workspace from './pages/Workspace.jsx';
import Chat from './pages/Chat.jsx';
import Inspect from './pages/Inspect.jsx';
import Reports from './pages/Reports.jsx';
import Settings from './pages/Settings.jsx';

const NAV = [
  ['', 'Dashboard', LayoutDashboard], ['projects', 'Projects', FolderOpen], ['tasks', 'Tickets', ClipboardList],
  ['chat', 'Claude Chat', MessageSquare], ['inspect', 'Website Inspection', Globe], ['reports', 'Reports', FileCheck2], ['signins', 'Sign-ins', KeyRound], ['settings', 'Settings', Cog],
];

function useRoute() {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const onChange = () => setHash(window.location.hash);
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return hash.replace(/^#\/?/, '').split('/');
}

export default function App() {
  const [page, id] = useRoute();
  const pageLabel = NAV.find(([path]) => path === page)?.[1] || 'Dashboard';
  const hosted = isHostedApp();
  const [theme, setTheme] = useState(() => window.localStorage.getItem('taskfixer-theme') === 'dark' ? 'dark' : 'light');
  const [companionOpen, setCompanionOpen] = useState(() => hosted && !getCompanionToken());
  // While a sign-in is under way the state is refreshed every second, so it shows as soon as it changes.
  const [fast, setFast] = useState(false);
  const { data: state, error, reload } = useApi('/state', fast ? 1000 : 10000);
  const signing = !!state?.platforms.some((p) => p.signingIn);
  useEffect(() => setFast(signing), [signing]);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    window.localStorage.setItem('taskfixer-theme', theme);
  }, [theme]);
  const shared = { state, reload };
  const views = {
    projects: <Projects />, tasks: id ? <Workspace key={id} id={id} {...shared} /> : <Tasks {...shared} />,
    chat: <Chat />, signins: <SignIns {...shared} />, inspect: <Inspect />, reports: <Reports />, settings: <Settings {...shared} />,
  };

  return (
    <div className="layout">
      <nav className="layout__nav">
        <span className="layout__brand"><Wrench size={18} /> TaskFixer</span>
        {NAV.map(([path, label, Icon]) => (
          <a key={path} aria-label={label} title={label} href={`#/${path}`} className={`layout__link${(page || '') === path ? ' layout__link--active' : ''}`}>
            <Icon size={16} /> <span>{label}</span>
            {path === 'tasks' && state?.newTasks > 0 && <span className="layout__badge">{state.newTasks}</span>}
          </a>
        ))}
        <span className="layout__note">Nothing is changed, uploaded or published without your approval.</span>
      </nav>
      <div className="layout__body">
        <header className="layout__top">
          <div className="layout__context"><strong>TaskFixer</strong>{pageLabel !== 'Dashboard' ? ` / ${pageLabel}` : ''}</div>
          <button type="button" className="theme-toggle" onClick={() => setTheme((current) => current === 'light' ? 'dark' : 'light')}
            aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} mode`} title={`Switch to ${theme === 'light' ? 'dark' : 'light'} mode`}>
            {theme === 'light' ? <Moon size={16} /> : <Sun size={16} />}
            <span>{theme === 'light' ? 'Dark mode' : 'Light mode'}</span>
          </button>
          {hosted && <button type="button" className="button button--secondary companion-trigger" onClick={() => setCompanionOpen(true)}>
            {getCompanionToken() ? 'Manage local app' : 'Connect local app'}
          </button>}
          <ClaudeButton claude={state?.claude} reload={reload} />
        </header>
        <main className={`layout__main layout__main--${page || 'dashboard'}`}>
          {error && <div className="notice notice--danger">{hosted ? 'Cannot reach the TaskFixer app on this computer. Keep its start window open and check the connection.' : 'Cannot reach TaskFixer. Is its window still open?'} ({error})</div>}
          {views[page] || <Dashboard {...shared} />}
        </main>
      </div>
      {hosted && <CompanionConnect open={companionOpen} onClose={() => setCompanionOpen(false)} onConnected={() => window.location.reload()} />}
    </div>
  );
}
