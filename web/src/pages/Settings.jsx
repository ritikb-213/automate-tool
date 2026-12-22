import { useState } from 'react';
import { api } from '../api.js';
import { Action, Card, Notice } from '../components/ui.jsx';

export default function Settings({ state, reload }) {
  if (!state) return <p className="muted">Loading…</p>;
  const { claude, settings } = state;
  const save = async (body) => { await api('/settings', body); await reload(); };

  return (
    <>
      <div className="settings-heading">
        <div>
          <h1 className="page-title">Settings</h1>
          <p>Configure how TaskFixer works and protects your projects.</p>
        </div>
        <span className="settings-heading__badge">Local control</span>
      </div>
      <Card title="AI engine">
        <p><strong>Google Gemini</strong> is the default engine for reading tickets, analysis, troubleshooting, replies and fixes. It {state.ai?.gemini?.configured ? <>is ready{state.ai.gemini.model ? ` (model ${state.ai.gemini.model}, with automatic fall-back to other free Gemini models)` : ''}.</> : <>is <strong>not set up</strong>. Add <code>GEMINI_API_KEY</code> (a free key from Google AI Studio) in the server’s environment variables.</>}</p>
        <p className="muted">Claude is optional. When it is connected it is used as the backup, or first if you choose it below. If an engine is missing or fails, the other one answers automatically.</p>
        <div className="row">
          <Action variant={state.ai?.preferred === 'claude' ? 'secondary' : 'primary'} onClick={async () => { await api('/ai/preferred', { engine: 'gemini' }); await reload(); }}>Gemini first</Action>
          <Action variant={state.ai?.preferred === 'claude' ? 'primary' : 'secondary'} disabled={!claude.connected} onClick={async () => { await api('/ai/preferred', { engine: 'claude' }); await reload(); }}>Claude first</Action>
        </div>
        {state.ai?.fellBack && <Notice tone="warn">The last request used {state.ai.last} because the first engine failed: {state.ai.lastError}</Notice>}
        {!state.ai?.ready && <Notice tone="danger">No AI engine is ready yet.</Notice>}
      </Card>
      <Card title="Claude (optional)">
        {!claude.installed && (
          <Notice tone="warn">
            Claude Code (Anthropic’s official program, used for sign-in) is not installed. Open Windows PowerShell, paste this line, press Enter, then restart TaskFixer:
            <pre className="code">irm https://claude.ai/install.ps1 | iex</pre>
          </Notice>
        )}
        <p>{claude.connected ? `Connected${claude.email ? ` as ${claude.email}` : ''}${claude.plan ? ` (${claude.plan} plan)` : ''}.` : 'Not connected. Press Connect Claude at the top; sign in on Claude’s own page (“Continue with Google” works there).'}</p>
        <p className="muted">TaskFixer never sees your Google or Claude password. <strong>Disconnect</strong> stops TaskFixer using Claude. <strong>Log out</strong> removes TaskFixer’s own Claude sign-in; your other Claude sign-ins are not affected.</p>
        {claude.signedIn && (
          <Action variant="secondary" confirm="Log TaskFixer out of Claude?" onClick={async () => { await api('/claude/logout', { approved: true }); await reload(); }}>Log out of Claude</Action>
        )}
      </Card>
      <Card title="AI model">
        <p>When Claude is used it is always <strong>Claude Sonnet 5.5</strong>, medium thinking; TaskFixer never swaps it for another Claude model. If it is not available, the request goes to Gemini instead.</p>
        {state.model.ignored && <Notice tone="warn">AI_MODEL={state.model.ignored} in your .env file is not used.</Notice>}
      </Card>
      <Card title="Tickets">
        <label className="check"><input type="checkbox" checked={settings.autoCheck} onChange={(e) => save({ autoCheck: e.target.checked })} /> Check for new tasks every 15 minutes while TaskFixer is open, on each platform you are logged in to (uses the AI engine). Turn this on only if the platform allows automated reading</label>
        <label className="check"><input type="checkbox" checked={settings.autonomous !== false} onChange={(e) => save({ autonomous: e.target.checked })} /> Autonomous mode: when a ticket has an error, the tool installs the packages it needs (only ones the ticket names or the project lists), fixes the code, and checks again by itself, for up to 10 minutes. It never commits or pushes. Turn this off if you want to press every button yourself.</label>
        <p className="muted">Self-check runs every 5 minutes: it reopens a ticket marked Resolved that still has problems, finishes a verification that was cut off, and retries a stopped repair (at most twice).</p>
        <SelfCheck />
        <label className="check"><input type="checkbox" checked={settings.autoAnalyze} onChange={(e) => save({ autoAnalyze: e.target.checked })} /> Tick “Analyze them now” when importing. Analysis never changes anything.</label>
      </Card>
      <Card title="Screenshot links">
        <p>Screenshot links come from <a href="https://prnt.sc/" target="_blank" rel="noreferrer">prnt.sc</a> (Lightshot). Press <strong>Share on prnt.sc</strong> on a task, drag the saved picture onto that page and paste the link back.</p>
      </Card>
      <Card title="Your data">
        <p className="muted">No copy of your whole project folder is made. Only the original of each file a ticket changes is kept (in {state.dataDir}), so Undo can put it back. If your project uses Git, you can also review and restore there.</p>
        <p className="muted">Screenshots saved for sharing: <strong>{state.backupDir}</strong>.</p>
        <p className="muted">Projects, tasks, reports and sign-ins stay in {state.dataDir}.</p>
      </Card>
    </>
  );
}

function SelfCheck() {
  const [notes, setNotes] = useState(null);
  return (
    <>
      <Action variant="secondary" onClick={async () => setNotes((await api('/selfcheck', {})).notes)}>Run self-check now</Action>
      {notes && <p className="muted">{notes.length ? notes.join('. ') : 'Every ticket is consistent. Nothing needed healing.'}</p>}
    </>
  );
}
