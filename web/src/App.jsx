import { useEffect, useState } from 'react';
import { CalendarCheck, ClipboardList, FileCheck2, FolderOpen, Globe, LayoutDashboard, LogOut, MessageSquare, KeyRound, Moon, Settings as Cog, Sun, UserRound } from 'lucide-react';
import Logo from './components/Logo.jsx';
import { api, useApi } from './api.js';
import Auth from './pages/Auth.jsx';
import Account from './pages/Account.jsx';
import SignIns from './pages/SignIns.jsx';
import ClaudeButton from './components/ClaudeButton.jsx';
import Today from './pages/Today.jsx';
import PlatformSignIn from './pages/PlatformSignIn.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Projects from './pages/Projects.jsx';
import Tasks from './pages/Tasks.jsx';
import Workspace from './pages/Workspace.jsx';
import Chat from './pages/Chat.jsx';
import Inspect from './pages/Inspect.jsx';
import Reports from './pages/Reports.jsx';
import Settings from './pages/Settings.jsx';

const NAV = [
  ['', 'Today', CalendarCheck], ['dashboard', 'Dashboard', LayoutDashboard], ['projects', 'Projects', FolderOpen], ['tasks', 'Tickets', ClipboardList],
  ['chat', 'AI Chat', MessageSquare], ['inspect', 'Website Inspection', Globe], ['reports', 'Reports', FileCheck2], ['signins', 'Sign-ins', KeyRound], ['settings', 'Settings', Cog],
];
const NAV_GROUPS = [['Workspace', ['', 'dashboard', 'projects', 'tasks', 'chat']], ['Review', ['inspect', 'reports']], ['Setup', ['signins', 'settings', 'account']]];
const ACCOUNT_NAV = ['account', 'Account', UserRound];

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
  const [auth, setAuth] = useState({ checked: false, authRequired: false, user: null });
  const loadMe = () => fetch('/api/auth/me')
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error('auth check failed'))))
    .then((res) => setAuth((a) => ({ ...a, checked: true, authRequired: !!res.authRequired, user: res.user || null, config: { storageWarning: res.storageWarning, inviteRequired: res.inviteRequired, mailEnabled: res.mailEnabled, googleEnabled: res.googleEnabled } })))
    .catch(() => setAuth({ checked: true, authRequired: false, user: null }));
  useEffect(() => { loadMe(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (!auth.checked) return <div className="muted" style={{ padding: 48, textAlign: 'center' }}>Loading TaskFixer...</div>;
  if (auth.authRequired && !auth.user) {
    return <Auth config={auth.config} onDone={(user) => { window.location.hash = ''; setAuth((a) => ({ ...a, checked: true, authRequired: true, user })); loadMe(); }} />;
  }
  return <MainApp auth={auth} refreshProfile={loadMe} onLogout={async () => { await fetch('/api/auth/logout', { method: 'POST', headers: { 'x-taskfixer': '1' } }); window.location.hash = ''; setAuth((a) => ({ ...a, user: null })); loadMe(); }} />;
}

function MainApp(props) {
  const [page, id] = useRoute();
  // A platform's login tab shows that login page and nothing else.
  return page === 'signin' && id ? <PlatformSignIn platformKey={id} /> : <Screens {...props} page={page} id={id} />;
}

function Screens({ auth, onLogout, refreshProfile, page, id }) {
  const pageLabel = [...NAV, ACCOUNT_NAV].find(([path]) => path === page)?.[1] || 'Today';
  const [theme, setTheme] = useState(() => window.localStorage.getItem('taskfixer-theme') === 'dark' ? 'dark' : 'light');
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
  // Nothing is ever locked. When a platform is not signed in yet, a reminder is shown above the page.
  const missing = state?.hosted && state.platformsReady === false ? state.missingPlatforms : [];
  const views = {
    dashboard: <Dashboard {...shared} />, projects: <Projects />, tasks: id ? <Workspace key={id} id={id} {...shared} /> : <Tasks {...shared} />,
    account: <Account onLogout={onLogout} onProfile={refreshProfile} />, chat: <Chat />, signins: <SignIns {...shared} />, inspect: <Inspect />, reports: <Reports />, settings: <Settings {...shared} />,
  };

  return (
    <div className="layout">
      <nav className="layout__nav">
        <a className="layout__brand" href="#/" aria-label="TaskFixer home"><Logo size={32} className="logo--nav" /></a>
        {NAV_GROUPS.map(([group, paths]) => (
          <div key={group} className="layout__group">
            <span className="layout__label">{group}</span>
            {[...NAV, ACCOUNT_NAV].filter(([path]) => paths.includes(path) && (path !== 'account' || auth?.authRequired)).map(([path, label, Icon]) => (
              <a key={path} aria-label={label} title={label} href={`#/${path}`} aria-current={(page || '') === path ? 'page' : undefined} className={`layout__link${(page || '') === path ? ' layout__link--active' : ''}`}>
                <Icon size={17} strokeWidth={1.9} /> <span>{label}</span>
                {path === 'tasks' && state?.newTasks > 0 && <span className="layout__badge">{state.newTasks}</span>}
              </a>
            ))}
          </div>
        ))}
        <span className="layout__note">Nothing is changed, uploaded or published without your approval.</span>
      </nav>
      <div className="layout__body">
        <header className="layout__top">
          <div className="layout__context"><strong>TaskFixer</strong>{pageLabel !== 'Today' ? <><span className="layout__sep">/</span><span className="layout__page">{pageLabel}</span></> : null}</div>
          <div className="layout__actions">
            <button type="button" className="theme-toggle" onClick={() => setTheme((current) => current === 'light' ? 'dark' : 'light')}
              aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} mode`} title={`Switch to ${theme === 'light' ? 'dark' : 'light'} mode`}>
              {theme === 'light' ? <Moon size={16} /> : <Sun size={16} />}
              <span>{theme === 'light' ? 'Dark' : 'Light'}</span>
            </button>
            <ClaudeButton claude={state?.claude} ai={state?.ai} reload={reload} />
            {auth?.authRequired && auth?.user && (
              <>
                <a className="usermenu" href="#/account" title="Your account"><span className="usermenu__avatar" aria-hidden="true">{(auth.user.name || auth.user.email || auth.user.username || '?').trim()[0].toUpperCase()}</span><span className="usermenu__name">{auth.user.name || auth.user.email || auth.user.username}</span></a>
                <button type="button" className="icon-button" title="Log out" aria-label="Log out" onClick={onLogout}><LogOut size={16} /></button>
              </>
            )}
          </div>
        </header>
        <main className={`layout__main layout__main--${page || 'today'}`}>
          {missing.length > 0 && page !== 'signins' && <div className="notice notice--warn" role="status"><div>Not signed in yet: <strong>{missing.join(', ')}</strong>. <a href="#/signins">Open Sign-ins</a> to read tickets from them. Everything else works meanwhile.</div></div>}
          {state?.storage?.warning && <div className="notice notice--warn" role="alert"><strong>Your data is not being kept.</strong> {state.storage.warning}</div>}
          {error && <div className="notice notice--danger">Cannot reach TaskFixer. Is its window still open? ({error})</div>}
          {views[page] || <Today />}
        </main>
      </div>
    </div>
  );
}
