import { CheckCircle2, Circle, ShieldCheck, Sparkles, Zap } from 'lucide-react';
import { useApi } from '../api.js';
import { Card } from '../components/ui.jsx';
import QuickTicket from '../components/QuickTicket.jsx';
import TaskTable from '../components/TaskTable.jsx';
import Running from '../components/Running.jsx';

export default function Dashboard({ state, reload: reloadState }) {
  const { data: tasks, reload } = useApi('/tasks', 2000);
  const { data: projects, reload: reloadProjects } = useApi('/projects');
  if (!tasks || !projects) return <p className="muted">Loading…</p>;
  const count = (...s) => tasks.filter((t) => s.includes(t.status)).length;
  const stats = [
    ['Total Tasks', tasks.length], ['Pending Tasks', count('pending', 'reverted')], ['Under Analysis', count('analyzing')],
    ['Ready for Push', count('ready_for_push')], ['Completed Tasks', count('completed')], ['Failed Verification', count('verification_failed', 'failed')],
  ];
  const steps = [
    [state?.ai?.ready, 'AI engine ready', state?.ai?.ready ? `${state.ai.active} answers by default${state.ai.backup ? `, ${state.ai.backup} is the backup` : ''}.` : 'Add GEMINI_API_KEY (a free Google Gemini key) on the server. Claude is optional.', '#/settings'],
    [projects.length > 0, state?.hosted ? 'Add your project from its repository' : 'Add your project folder and website', state?.hosted ? 'Paste a public Git repository address.' : 'Pick the folder; no paths to type.', '#/projects'],
    [tasks.length > 0, 'Give it a client ticket', 'Paste its link above, or read a task list under Tickets.', '#/tasks'],
  ];

  return (
    <>
      <section className="dashboard-hero">
        <div className="dashboard-hero__copy">
          <span className="dashboard-hero__eyebrow"><Sparkles size={13} /> Automation workspace</span>
          <h1>Turn feedback into fixes.</h1>
          <p>Bring a ticket, choose a project, and keep every change under your control.</p>
        </div>
        <div className="dashboard-hero__status">
          <div className="dashboard-hero__metric">
            <span className="dashboard-hero__icon"><Zap size={16} /></span>
            <div><strong>{count('analyzing', 'in_progress', 'verifying')}</strong><small>In progress</small></div>
          </div>
          <div className="dashboard-hero__metric">
            <span className="dashboard-hero__icon dashboard-hero__icon--success"><ShieldCheck size={16} /></span>
            <div><strong>{count('completed', 'verification_passed')}</strong><small>Verified</small></div>
          </div>
        </div>
      </section>
      <QuickTicket projects={projects} platforms={state?.platforms || []} reloadState={reloadState} reload={async () => { await reloadProjects(); }} onStarted={reload} />
      <Running tasks={tasks} projects={projects} platforms={state?.platforms || []} />
      {steps.some(([done]) => !done) && (
        <Card title="Get started">
          <ol className="steps">
            {steps.map(([done, title, hint, link]) => (
              <li key={title} className="steps__item">
                {done ? <CheckCircle2 size={18} className="steps__done" /> : <Circle size={18} />}
                <span>{link ? <a href={link}>{title}</a> : <strong>{title}</strong>}<br /><span className="muted">{hint}</span></span>
              </li>
            ))}
          </ol>
        </Card>
      )}
      <div className="stats">
        {stats.map(([label, value]) => <div key={label} className="stats__item"><strong className="stats__value">{value}</strong>{label}</div>)}
      </div>
      <Card title="Tasks"><TaskTable tasks={tasks} projects={projects} reload={reload} /></Card>
    </>
  );
}
