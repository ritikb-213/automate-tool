import { CheckCircle2, Download, FolderCheck, Globe, KeyRound, ShieldCheck, Terminal, Wrench, ArrowRight } from 'lucide-react';

export default function Landing({ onSignIn }) {
  return (
    <div className="landing">
      <header className="landing__nav">
        <div className="landing__brand">
          <Wrench size={20} />
          <span>TaskFixer</span>
        </div>
        <div className="landing__nav-actions">
          <a href="#features" className="landing__nav-link">Features</a>
          <a href="#install" className="landing__nav-link">Install Guide</a>
          <button type="button" className="button button--secondary" onClick={onSignIn}>
            Web Sign In
          </button>
          <a href="/download/windows" className="button button--primary">
            <Download size={16} /> Download for Windows
          </a>
        </div>
      </header>

      <main>
        <section className="landing__hero">
          <div className="landing__badge">Windows Desktop App • v1.0.0</div>
          <h1 className="landing__title">
            Automate your dev tasks &amp; browser workflows locally
          </h1>
          <p className="landing__subtitle">
            TaskFixer runs directly on your Windows PC—connecting to your existing Chrome/Edge session,
            Claude Code, VS Code, and local project folders with automatic backups and zero cloud lock-in.
          </p>
          <div className="landing__cta">
            <a href="/download/windows" className="button button--primary landing__download-btn">
              <Download size={18} /> Download for Windows (.zip)
            </a>
            <button type="button" className="button button--secondary" onClick={onSignIn}>
              Open Web Workspace <ArrowRight size={16} />
            </button>
          </div>
          <p className="landing__meta">
            Windows 10 / 11 • Node.js 22.12+ • Free &amp; Local-First
          </p>

          <div className="landing__preview">
            <div className="landing__preview-bar">
              <span /><span /><span />
              <small>TaskFixer Desktop — http://127.0.0.1:4317</small>
            </div>
            <div className="landing__preview-body">
              <div className="landing__preview-stat">
                <strong>Existing Browser</strong>
                <span>Uses your active Chrome/Edge &amp; Google/Claude logins</span>
              </div>
              <div className="landing__preview-stat">
                <strong>Safe Edits</strong>
                <span>Automatic Desktop backups before any file change</span>
              </div>
              <div className="landing__preview-stat">
                <strong>Ticket Sync</strong>
                <span>OpusMaker, Asana &amp; DD Ticket integration</span>
              </div>
            </div>
          </div>
        </section>

        <section id="features" className="landing__section">
          <h2 className="landing__h2">Everything you need, running on your own machine</h2>
          <div className="landing__grid">
            <div className="landing__feature">
              <Globe size={22} className="landing__icon" />
              <h3>Existing Browser Session</h3>
              <p>Connects to your local Google Chrome or Microsoft Edge so you can use your existing Google, Claude, and tracker logins without re-authenticating.</p>
            </div>
            <div className="landing__feature">
              <ShieldCheck size={22} className="landing__icon" />
              <h3>Automatic Desktop Backups</h3>
              <p>Every approved fix creates a timestamped backup on your Desktop first, with one-click undo and diff inspection.</p>
            </div>
            <div className="landing__feature">
              <FolderCheck size={22} className="landing__icon" />
              <h3>Direct Project &amp; VS Code Access</h3>
              <p>Reads and edits your local project folders directly, runs tests, and opens files in VS Code automatically.</p>
            </div>
            <div className="landing__feature">
              <KeyRound size={22} className="landing__icon" />
              <h3>100% Private &amp; Local</h3>
              <p>Your code, credentials, and task history stay on your PC—nothing is shared with third-party servers.</p>
            </div>
          </div>
        </section>

        <section id="install" className="landing__section landing__section--alt">
          <h2 className="landing__h2">Simple 3-Step Windows Installation</h2>
          <div className="landing__steps">
            <div className="landing__step">
              <span className="landing__step-num">1</span>
              <div>
                <h3>Download &amp; Extract</h3>
                <p>Click <strong>Download for Windows</strong> above and extract the ZIP folder anywhere on your PC.</p>
              </div>
            </div>
            <div className="landing__step">
              <span className="landing__step-num">2</span>
              <div>
                <h3>Double-click <code>start.bat</code></h3>
                <p>It automatically installs dependencies, sets up Chromium, builds the UI, and opens TaskFixer.</p>
              </div>
            </div>
            <div className="landing__step">
              <span className="landing__step-num">3</span>
              <div>
                <h3>Connect &amp; Automate</h3>
                <p>Click <strong>Connect Claude</strong> in the top bar and pick your project folder to start fixing tasks.</p>
              </div>
            </div>
          </div>

          <div className="landing__reqs">
            <h3><Terminal size={16} /> System Requirements</h3>
            <ul>
              <li><CheckCircle2 size={15} /> Windows 10 or Windows 11 (64-bit)</li>
              <li><CheckCircle2 size={15} /> Node.js 22.12 or newer (<a href="https://nodejs.org" target="_blank" rel="noreferrer">nodejs.org</a>)</li>
              <li><CheckCircle2 size={15} /> Google Chrome or Microsoft Edge installed</li>
            </ul>
          </div>
        </section>
      </main>
    </div>
  );
}
