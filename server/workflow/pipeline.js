import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { newId } from '../store.js';
import { assertProjectRoot, resolveInside, normalizeRel } from '../safety/pathGuard.js';
import { PLATFORMS, platformName } from '../platforms/platforms.js';
import { redact, isSecretPath } from '../safety/protected.js';
import { saveOriginals, restoreTaskChanges } from '../safety/backup.js';
import { planChanges, applyPlan } from '../safety/editor.js';
import { runScript, listScripts } from '../safety/commands.js';
import { analyzeProject } from '../project/analyzer.js';
import { compareImages, assertWebUrl } from '../browser/capture.js';
import { fetchFigmaFrame } from '../figma/figma.js';
import { SYSTEM, UNDERSTAND, PROPOSE, REVIEW, FOLLOWUP, wrap, parseJson } from '../ai/prompts.js';
import { limit } from '../ai/provider.js';
import { validateFiles, validateScreens } from '../validation/validate.js';
import { shareName } from '../reports.js';
import { diagnose } from '../diagnose/diagnose.js';
import { installPlan, runInstall, isInstalled, existsOnRegistry, liveDependencies } from '../safety/install.js';
import { checkCommand, runChecked } from '../safety/terminal.js';

const list = (v) => (Array.isArray(v) ? v.filter(Boolean).map(String) : []);
const MAX_ATTACHMENT = 4_500_000;
const MAX_SOURCE = 350_000;
const SMALL_PROJECT = 120_000;

const CATEGORIES = ['design', 'development', 'content', 'other'];
const VERDICTS = ['verified', 'not_reproduced', 'cannot_verify'];
const cleanFinding = (f = {}) => {
  const str = (v) => String(v || '').slice(0, 2000);
  return {
    category: CATEGORIES.includes(f.category) ? f.category : 'other',
    verdict: VERDICTS.includes(f.verdict) ? f.verdict : 'cannot_verify',
    evidence: str(f.evidence), problem: str(f.problem), affectedSection: str(f.affectedSection), cause: str(f.cause),
    plan: str(f.plan), cssOnly: f.cssOnly === true, selector: str(f.selector).slice(0, 300),
  };
};
const STYLE_FILE = /\.(s?css|sass|less)$/i;
const FIGMA_LINK = /https:\/\/(?:www\.)?figma\.com\/(?:design|file)\/[^\s"'<>)\]]+/i;
// The first six run on Start Fixes Now. Then the ticket waits for you; the rest run only after you confirm the push.
const BUILD_STEPS = [
  ['vscode', 'Opening Project in VS Code'], ['ticket', 'Reading Client Ticket'], ['files', 'Analyzing Project Files'],
  ['issues', 'Identifying Issues'], ['implement', 'Implementing Fixes'], ['style', 'Updating CSS and UI'],
];
const CHECK_STEPS = [
  ['tests', 'Running Tests'], ['verify', 'Verifying Changes'], ['desktop', 'Checking Desktop Responsiveness'], ['tablet', 'Checking Tablet Responsiveness'],
  ['mobile', 'Checking Mobile Responsiveness'], ['ui', 'Checking UI and Functionality'], ['status', 'Updating Ticket Status'],
];
const STEPS = [...BUILD_STEPS, ['push', 'Waiting for your confirmation'], ...CHECK_STEPS];
const freshSteps = (done = []) => STEPS.map(([key, label]) => ({ key, label, state: done.includes(key) ? 'done' : 'pending', detail: '' }));
/** How many tickets are worked on at the same time. The rest wait their turn. */
export const MAX_TICKETS = 3;
const sectionOf = (task) => task.selector || task.finding?.selector || '';
export const touchedPaths = (task) => [...new Set((task.changes?.length ? task.changes : task.plan || []).map((c) => c.path))];
const OPEN = (task) => !['completed', 'reverted'].includes(task.status) && !task.restored;

class Conflict extends Error { }

// Online, the server cannot open a page that only runs on the person's computer.
const LOCAL_PAGE = /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?=[:/?#]|$)/i;

export function createPipeline({ config, store, browser, provider, requireClaude = async () => { }, openEditor = async () => { }, autonomous = () => false }) {
  const busy = new Set();
  const outOfReach = (task) => !!config.hosted && task.pageUrls.length > 0 && task.pageUrls.every((u) => LOCAL_PAGE.test(u));
  const autoRunning = new Set();
  const slot = limit(MAX_TICKETS);
  let active = 0;
  const artifacts = (taskId) => path.join(config.dataDir, 'artifacts', taskId);
  const rel = (taskId, file) => (file ? path.relative(artifacts(taskId), file).replace(/\\/g, '/') : null);
  const abs = (taskId, file) => path.join(artifacts(taskId), file);

  // Files of one project are written (and its scripts run) by one ticket at a time, so tickets cannot overwrite each other.
  const queues = new Map();
  const lastWrite = new Map();
  const withProject = (projectId, work) => {
    const job = (queues.get(projectId) || Promise.resolve()).then(work);
    queues.set(projectId, job.catch(() => { }));
    return job;
  };
  const mustGet = (kind, id) => {
    const record = store.get(kind, id);
    if (!record) throw new Error(`${kind === 'tasks' ? 'Task' : 'Project'} not found`);
    return record;
  };
  const log = (task, message) => {
    task.log.push({ at: new Date().toISOString(), message: redact(message) });
    store.save('tasks', task);
  };

  /**
   * Autonomous mode: when a ticket is left with a problem the tool can solve, it starts the repair itself.
   * It does this once per run of the ticket, so a fix that does not work cannot loop forever.
   */
  function autoNext(task) {
    try {
      if (!autonomous() || autoRunning.has(task.id) || task.autoSpent || !store.get('tasks', task.id) || !applied(task)) return;
      const preFiles = task.status === 'ready_for_push' && !task.pushedAt && (task.fileChecks || []).some((c) => c.status === 'fail' || (c.name === 'Dependency' && c.status === 'warn'));
      if (!preFiles && task.status !== 'verification_failed') return;
      task.autoSpent = true;
      launchRepair(task, 'Autonomous mode: the tool is repairing this by itself');
    } catch { /* never breaks the run that just ended */ }
  }

  /** Starts the whole repair in the background: installs, code fixes, checks, again. */
  function launchRepair(task, note) {
    autoRunning.add(task.id);
    log(task, note);
    setTimeout(async () => {
      try {
        for (let n = 0; n < 150 && busy.has(task.id); n += 1) await new Promise((r) => setTimeout(r, 200));
        await autoRepair(task.id);
      } catch { /* the reason is saved on the ticket */ } finally { autoRunning.delete(task.id); }
    }, 300);
  }

  /** The person asked for the repair (in the chat or with a button): it runs now. */
  function kickRepair(taskId) {
    const task = mustGet('tasks', taskId);
    if (!applied(task)) throw new Error('There are no changes to repair yet.');
    if (autoRunning.has(taskId)) throw new Error('The repair is already running.');
    launchRepair(task, 'Repair started from your request');
  }

  /** One operation per ticket at a time; different tickets run side by side. */
  function locked(task, work) {
    if (busy.has(task.id)) throw new Error('This ticket is already being worked on. Wait for it to finish.');
    busy.add(task.id);
    if (active >= MAX_TICKETS) {
      task.status = 'queued';
      log(task, 'Waiting for a free place; it starts by itself');
    }
    return slot(async () => {
      active += 1;
      try {
        await work();
      } catch (err) {
        // With files already written, the ticket stays one that can be verified, fixed or undone.
        const written = task.changes?.length && !task.restored;
        task.status = !written ? 'failed' : task.pushedAt ? 'verification_failed' : 'ready_for_push';
        if (written && task.pushedAt) task.issues = [redact(err.message)];
        task.error = redact(err.message);
        log(task, `Stopped: ${err.message}`);
      } finally {
        active -= 1;
        busy.delete(task.id);
        store.save('tasks', task);
        autoNext(task);
      }
      return task;
    });
  }

  function addProject({ name, folder, devUrl, aiConsent, includeNodeModules }) {
    const root = assertProjectRoot(folder, config.dataDir, config.backupDir);
    const existing = store.list('projects').find((p) => p.folder === root);
    if (existing) return existing;
    if (!aiConsent) throw new Error('Confirm that selected code, screenshots and task text may be sent to Claude for analysis');
    return store.save('projects', {
      id: newId(), name: String(name || path.basename(root)), folder: root, devUrl: devUrl ? assertWebUrl(devUrl) : '',
      includeNodeModules: !!includeNodeModules, createdAt: new Date().toISOString(), profile: analyzeProject(root),
    });
  }

  function createTask({ projectId, taskUrl, description, figmaUrl, pageUrls, selector, attachments, title, platform, readId, external = {} }) {
    const project = mustGet('projects', projectId);
    const from = platform || external.platform || '';
    if (from && !PLATFORMS.some((p) => p.key === from)) throw new Error('Unknown platform');
    if (!taskUrl && !description) throw new Error('Add a task URL or describe the task');
    const id = newId();
    const urls = list(pageUrls).map((u) => u.trim()).filter(Boolean).map(assertWebUrl).slice(0, 4);
    const saved = [];
    for (const [i, a] of (attachments || []).slice(0, 8).entries()) {
      const ext = path.extname(String(a.name)).toLowerCase();
      if (!['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext)) throw new Error('Attach images only (export Figma frames as PNG)');
      const data = Buffer.from(String(a.base64), 'base64');
      if (data.length > MAX_ATTACHMENT) throw new Error(`${a.name} is larger than 4.5 MB`);
      const file = `inputs/${a.kind === 'figma' ? 'design' : 'screenshot'}-${i + 1}${ext}`;
      fs.mkdirSync(path.dirname(abs(id, file)), { recursive: true });
      fs.writeFileSync(abs(id, file), data);
      saved.push({ file, kind: a.kind === 'figma' ? 'figma' : 'screenshot' });
    }
    return store.save('tasks', {
      id, projectId: project.id, createdAt: new Date().toISOString(), status: 'pending',
      taskUrl: taskUrl ? assertWebUrl(taskUrl) : '', description: String(description || ''),
      figmaUrl: String(figmaUrl || ''), pageUrls: urls.length ? urls : project.devUrl ? [project.devUrl] : [],
      selector: String(selector || ''), attachments: saved, log: [], shared: [], title: String(title || description?.slice(0, 80) || taskUrl),
      platform: from, source: from || 'manual', externalKey: external.key || '', externalId: external.id || '',
      externalStatus: external.status || '',
      readId: /^[a-f0-9]{16}$/.test(readId || '') ? readId : '', history: [], backups: [], externalProject: external.project || '', taskCreatedAt: external.created || '', sourceUrl: external.sourceUrl || '',
    });
  }

  /** The style and component files that use the named classes, so a layout bug is fixed where its rule lives. */
  function filesUsing(project, names) {
    const hits = [];
    for (const rel of (project?.profile?.files || []).filter((f) => /\.(s?css|less|jsx|tsx|vue|html)$/i.test(f) && !/node_modules|dist|build|\.min\./.test(f)).slice(0, 600)) {
      try {
        const full = resolveInside(project.folder, rel);
        if (fs.statSync(full).size > 200_000) continue;
        const text = fs.readFileSync(full, 'utf8');
        const score = names.filter((n) => text.includes(`.${n}`) || text.includes(n)).length;
        if (score) hits.push([score, rel]);
      } catch { /* unreadable files are skipped */ }
    }
    return hits.sort((a, b) => b[0] - a[0]).slice(0, 6).map(([, rel]) => rel);
  }

  function readSources(project, paths, sources) {
    const available = new Set(project.profile.files);
    let size = Object.values(sources).reduce((n, s) => n + s.length, 0);
    for (const requested of list(paths).slice(0, 25)) {
      let file;
      try { file = normalizeRel(requested); } catch { continue; }
      if (sources[file] || !available.has(file) || isSecretPath(file)) continue;
      const text = fs.readFileSync(resolveInside(project.folder, file), 'utf8');
      if (size + text.length > MAX_SOURCE) continue;
      size += text.length;
      sources[file] = redact(text);
    }
    return sources;
  }

  /** A small project is sent whole the first time, so the AI never has to ask for more files and start over. */
  function readSmallProject(project, sources) {
    const code = project.profile.files.filter((f) => /\.(html?|s?css|less|jsx?|tsx?|mjs|vue|svelte|php|twig|liquid|py|rb)$/i.test(f) && !/(\.min\.|(^|\/)(dist|build|vendor|node_modules)\/)/i.test(f) && !isSecretPath(f));
    if (code.length > 60) return;
    let size = 0;
    for (const f of code) {
      try { size += fs.statSync(resolveInside(project.folder, f)).size; } catch { return; }
      if (size > SMALL_PROJECT) return;
    }
    for (let i = 0; i < code.length; i += 25) readSources(project, code.slice(i, i + 25), sources);
  }

  /** Tells every ticket which other unfinished tickets of the project touch the same files. */
  function noteOverlaps(task) {
    const mine = new Set(touchedPaths(task));
    task.overlaps = store.list('tasks')
      .filter((t) => t.id !== task.id && t.projectId === task.projectId && OPEN(t))
      .map((t) => ({ taskId: t.id, title: t.title, files: touchedPaths(t).filter((f) => mine.has(f)) }))
      .filter((o) => o.files.length);
  }

  const remember = (task, kind, summary, files = []) => {
    task.history = [...(task.history || []), { at: new Date().toISOString(), kind, summary: redact(summary).slice(0, 2000), files }];
  };

  function analyze(taskId, answers = '') {
    const task = mustGet('tasks', taskId);
    if (task.changes?.length && !task.restored) throw new Error('This task already changed files. Ask for more changes in its chat, or undo them first.');
    const project = mustGet('projects', task.projectId);
    if (answers) task.answers = `${task.answers || ''}\n${answers}`.trim();
    task.steps = null;
    return locked(task, () => analyzeBody(task, project));
  }

  /** A ticket already read with "Copy request only" is not opened a second time. */
  function cachedRead(task, dir) {
    if (!task.readId) return null;
    const from = path.join(config.dataDir, 'reads', task.readId);
    try {
      const saved = JSON.parse(fs.readFileSync(path.join(from, 'read.json'), 'utf8'));
      if (saved.url !== task.taskUrl || Date.now() - saved.at > 60 * 60_000) return null;
      fs.mkdirSync(dir, { recursive: true });
      const move = (name) => { fs.copyFileSync(path.join(from, name), path.join(dir, name)); return path.join(dir, name); };
      return { ...saved.page, screenshot: move('task-page.png'), screenshots: saved.page.screenshots.map((s) => ({ ...s, file: move(s.file) })) };
    } catch {
      return null;
    }
  }

  /** Reads the ticket: its text, every screenshot on it or linked from it, and any Figma design it names. */
  async function readTicket(task) {
    const ticket = { text: task.description, pageShot: null, shots: [], figma: null, figmaText: '', external: [] };
    task.screenshots = [];
    task.unread = [];
    let links = [];
    if (task.taskUrl) {
      log(task, 'Reading the ticket and its screenshots');
      const dir = path.join(artifacts(task.id), 'task');
      fs.rmSync(dir, { recursive: true, force: true });
      const page = cachedRead(task, dir) || await browser.readTaskPage(task.taskUrl, dir, task.platform);
      if (page.needsSignIn) throw new Error(`The ticket link asks you to sign in. Open Sign-ins, log in to ${platformName(task.platform) || 'that website'}, then try again.${page.url ? ` (The server's browser landed on ${String(page.url).split('?')[0]}${page.signInWhy ? ` and found ${page.signInWhy}` : ''}.)` : ''}`);
      if (page.text.trim().length < 20) throw new Error('The ticket link shows no readable text. Open it yourself and check the link.');
      task.ticketText = page.text.slice(0, 20_000);
      if (page.title && (!task.title || task.title === task.taskUrl)) task.title = page.title;
      ticket.text = `${page.title}\n${page.text}${task.description ? `\n\nRequest copied into the tool, with any notes from the developer:\n${task.description}` : ''}`;
      ticket.pageShot = page.screenshot;
      ticket.shots = page.screenshots.map((s) => ({ ...s }));
      task.unread = page.unread || [];
      links = page.links.map((l) => l.href);
      const skip = /(logout|log-out|signout|sign-out|delete|remove|unsubscribe|token=|action=)/i;
      const host = new URL(task.taskUrl).hostname;
      ticket.external = links
        .filter((h) => /^https?:/.test(h) && !skip.test(h) && new URL(h).hostname !== host && !/figma\.com|prnt\.sc|gyazo|imgur|\.(png|jpe?g|gif|webp|pdf|zip)(\?|$)/i.test(h))
        .filter((h) => !/^https?:\/\/(localhost|127\.|10\.|192\.168\.|169\.254\.|\[)/i.test(h))
        .slice(0, 2);
      task.linkedPages = ticket.external;
    }
    task.attachments.forEach((a) => ticket.shots.push({ file: abs(task.id, a.file), source: a.kind === 'figma' ? 'design reference' : 'added by you' }));
    task.screenshots = ticket.shots.map((s) => ({ file: rel(task.id, s.file), source: s.source, from: s.from || '' }));
    task.unread.forEach((u) => log(task, `Screenshot not read: ${u.url} (${u.reason})`));
    if (task.screenshots.length) log(task, `${task.screenshots.length} screenshot(s) found and attached to this ticket`);

    if (!task.figmaUrl && !task.figmaRemoved) task.figmaUrl = `${ticket.text}\n${links.join('\n')}`.match(FIGMA_LINK)?.[0] || '';
    const figma = await readFigma(task);
    ticket.figma = figma.image;
    ticket.figmaText = figma.text;
    return ticket;
  }

  /** The ticket's Figma frame, read fresh each time. Reading is all it can do. */
  async function readFigma(task) {
    const dir = path.join(artifacts(task.id), 'figma');
    fs.rmSync(dir, { recursive: true, force: true });
    if (!task.figmaUrl) return { image: null, text: '' };
    log(task, 'Reading the Figma frame (read-only)');
    try {
      const figma = await fetchFigmaFrame(task.figmaUrl, config.figmaToken, dir);
      return { image: figma.image, text: JSON.stringify(figma.spec).slice(0, 40_000) };
    } catch (err) {
      task.unread = [...(task.unread || []).filter((u) => u.url !== task.figmaUrl), { url: task.figmaUrl, reason: redact(err.message) }];
      log(task, `Figma not read: ${err.message}`);
      return { image: null, text: '' };
    }
  }

  async function analyzeBody(task, project, step = () => { }) {
    Object.assign(task, {
      status: 'analyzing', completedAt: null, pushedAt: null, ticketText: '', finding: null, error: null, plan: null, analysis: null, restored: false,
      backup: null, backups: [], validation: [], review: null, summary: null, before: [], after: [], changes: [], issues: [], questions: [], overlaps: [],
    });
    log(task, 'Inspecting the project');
    project.folder = assertProjectRoot(project.folder, config.dataDir, config.backupDir);
    project.profile = analyzeProject(project.folder, project.profile);
    store.save('projects', project);
    await requireClaude();

    // The website is photographed while the ticket is being read.
    const capturedAt = Date.now();
    const currentJob = task.pageUrls.length && !outOfReach(task)
      ? browser.capture(task.pageUrls, path.join(artifacts(task.id), 'current'), 'current', task.selector).catch((err) => [{ url: task.pageUrls[0], viewport: 'desktop', file: null, consoleErrors: [], error: err.message.split('\n')[0] }])
      : Promise.resolve([]);
    step('ticket');
    const ticket = await readTicket(task);

    step('files');
    const pictures = ticket.shots.slice(0, 12).map((s, i) => ({ file: s.file, label: `screenshot ${i + 1} of the ticket (${s.source})` }));
    if (ticket.figma) pictures.push({ file: ticket.figma, label: 'Figma reference frame' });
    const context = [
      wrap('task', ticket.text.slice(0, 30_000)),
      task.unread.length ? `These could not be read: ${task.unread.map((u) => `${u.url} (${u.reason})`).join('; ')}` : '',
      task.answers ? `Developer's answers to your questions:\n${task.answers}` : '',
      ticket.figmaText ? wrap('figma frame data', ticket.figmaText) : '',
      wrap('project profile', JSON.stringify({ ...project.profile, files: undefined, fingerprint: undefined })),
    ].filter(Boolean).join('\n\n');

    log(task, `Understanding the ticket with ${provider.name}`);
    const understood = parseJson(await provider.complete({
      system: SYSTEM,
      images: [...(ticket.pageShot ? [{ file: ticket.pageShot, label: 'the whole ticket page' }] : []), ...pictures],
      prompt: `${UNDERSTAND}\n\n${context}\n\n${wrap('file list', project.profile.files.slice(0, 4000).join('\n'))}`,
    }));
    task.analysis = {
      currentBehaviour: String(understood.currentBehaviour || ''), expectedOutcome: String(understood.expectedOutcome || ''),
      requirements: list(understood.requirements), affected: list(understood.affected), design: list(understood.design),
      dependencies: list(understood.dependencies), plan: list(understood.plan), types: list(understood.types), issues: list(understood.issues),
      screenshots: (Array.isArray(understood.screenshots) ? understood.screenshots : []).slice(0, 12)
        .map((s) => ({ name: String(s.name || ''), shows: String(s.shows || ''), current: String(s.current || ''), wanted: String(s.wanted || '') })),
    };
    if (understood.title) task.title = String(understood.title).slice(0, 200);
    if (!task.description && understood.request) task.description = redact(String(understood.request)).slice(0, 12_000);

    const current = await currentJob;
    const failed = current.find((s) => s.error);
    if (failed) log(task, `Could not fully load ${failed.url}: ${failed.error}`);

    // Anything unclear is asked before a single file is planned.
    task.questions = list(understood.questions);
    if (task.questions.length) {
      task.status = 'pending';
      log(task, 'Waiting for your answers before planning any change');
      return;
    }

    step('issues');
    const images = [...pictures];
    current.filter((s) => s.file && s.viewport !== 'tablet').forEach((s) => images.push({ file: s.file, label: `current ${s.viewport} view of ${s.url}` }));
    if (ticket.external.length) {
      const linked = await browser.capture(ticket.external, path.join(artifacts(task.id), 'linked'), 'linked');
      linked.filter((s) => s.file && s.viewport === 'desktop').forEach((s) => images.push({ file: s.file, label: `page linked from the task: ${s.url}` }));
    }
    const sources = readSources(project, understood.filesToRead, {});
    readSmallProject(project, sources);
    let proposal;
    for (let round = 0; round < 3; round += 1) {
      log(task, `Reading ${Object.keys(sources).length} file(s) and preparing the change list`);
      proposal = parseJson(await provider.complete({
        system: SYSTEM, images: images.slice(0, 16),
        prompt: `${PROPOSE}\n\n${context}\n\nYour analysis: ${JSON.stringify(task.analysis)}\n\n${Object.entries(sources).map(([f, s]) => wrap(`file ${f}`, s)).join('\n\n')}`,
      }));
      const before = Object.keys(sources).length;
      readSources(project, proposal.needMoreFiles, sources);
      if (Object.keys(sources).length === before) break;
    }

    // "Make it look better" is not a bug to reproduce: an answer that changes nothing is asked again, once.
    const wish = /\b(better|improve\w*|redesign|unique|modern\w*|attractive|not (looking )?good|look(s|ing)? (bad|good))\b/i.test(`${task.title} ${task.description} ${task.analysis.expectedOutcome}`);
    if (wish && !proposal.changes?.length && !list(proposal.questions).length) {
      log(task, 'This is a design request: asking for a new design');
      proposal = parseJson(await provider.complete({
        system: SYSTEM, images: images.slice(0, 16),
        prompt: `${PROPOSE}\n\nThis is a design request. The client wants it to look different and better, so you must propose changes that are clearly visible.\n\n${context}\n\nYour analysis: ${JSON.stringify(task.analysis)}\n\n${Object.entries(sources).map(([f, s]) => wrap(`file ${f}`, s)).join('\n\n')}`,
      }));
    }

    task.questions = list(proposal.questions);
    task.risks = list(proposal.risks);
    task.headline = String(proposal.headline || task.title);
    task.filesRead = Object.keys(sources);
    task.finding = cleanFinding(proposal.finding);
    // These screenshots serve as the "Before" pictures unless files change in the meantime.
    task.currentShots = { at: capturedAt, shots: current.map((s) => ({ ...s, file: rel(task.id, s.file), section: rel(task.id, s.section) })) };
    if (task.finding.verdict === 'not_reproduced') {
      task.status = 'pending';
      task.questions = [`The AI could not find this problem: ${task.finding.evidence || 'the page looks correct'}. Add detail about where you see it, then analyze again.`];
      log(task, 'Issue not reproduced. No change proposed.');
      return;
    }
    if (!proposal.changes?.length) {
      task.status = task.finding.verdict === 'verified' ? 'verified' : 'pending';
      log(task, task.questions.length ? 'Waiting for your answers' : 'No change proposed');
      if (!task.questions.length) task.questions = ['No code change was proposed. Add more detail about what should be different.'];
      return;
    }
    // Editing a file the model never saw would be guesswork.
    const unseen = proposal.changes.find((c) => c.action === 'modify' && !sources[normalizeRel(c.path)]);
    if (unseen) throw new Error(`Proposal edits ${unseen.path} without having read it`);
    let planned;
    try {
      planned = planChanges(project.folder, proposal.changes);
    } catch (err) {
      // Another ticket may have written to a file while Claude was reading it.
      const moved = Object.entries(sources).some(([f, text]) => redact(fs.readFileSync(resolveInside(project.folder, f), 'utf8')) !== text);
      throw moved ? new Conflict(`${err.message} — a file changed while this ticket was being planned.`) : err;
    }
    task.plan = planned.map(({ before, after, ...item }) => item);
    task.status = 'awaiting_approval';
    noteOverlaps(task);
    log(task, 'Change list ready. Nothing has been modified yet.');
  }

  function approve(taskId, { allowRisky = false } = {}) {
    const task = mustGet('tasks', taskId);
    const project = mustGet('projects', task.projectId);
    if (task.status !== 'awaiting_approval') throw new Error('This task is not waiting for approval');
    if (task.questions?.length) throw new Error('Answer the open questions and analyze again before approving');
    if (!task.pageUrls.length) throw new Error('Add a page URL first: Before and After screenshots are mandatory');
    if (!allowRisky && task.plan.some((p) => p.risks.length)) throw new Error('This plan has risky changes. Review them and tick the approval box.');

    if (!task.steps?.some((x) => x.key === 'status')) task.steps = freshSteps(['vscode', 'ticket', 'files', 'issues']);
    task.steps = task.steps.map((x) => (['implement', 'style'].includes(x.key) || x.state === 'skipped' || x.state === 'failed' ? { ...x, state: 'pending', detail: '' } : x));
    task.error = null;
    return locked(task, () => implement(task, project, tracking(task)));
  }

  async function takeBefore(task) {
    if (task.before?.length || !task.pageUrls.length || outOfReach(task)) return; // The first "Before" stays the original look.
    const seen = task.currentShots;
    // Reused only when no ticket has written to this project since they were taken.
    if (!sectionOf(task) && seen?.shots.length && seen.shots.every((s) => s.file && !s.error) && (lastWrite.get(task.projectId) || 0) < seen.at && Date.now() - seen.at < 15 * 60_000) {
      task.before = seen.shots;
      return;
    }
    log(task, 'Capturing Before screenshots');
    const before = await browser.capture(task.pageUrls, path.join(artifacts(task.id), 'before'), 'before', sectionOf(task));
    const unusable = before.find((s) => !s.file || s.error);
    if (unusable) {
      log(task, `The website could not be opened (${unusable.error}), so there is no Before picture`);
      return;
    }
    task.before = before.map((s) => ({ ...s, file: rel(task.id, s.file), section: rel(task.id, s.section) }));
  }

  /** Writes a planned set and keeps the originals. Edits go on top of other tickets' work, or are refused. */
  function write(task, project, root, changes) {
    let planned;
    try {
      planned = planChanges(root, changes);
    } catch (err) {
      throw new Conflict(`${err.message} — the file is no longer as it was when the change was planned. Nothing was overwritten.`);
    }
    const moved = planned.filter((p) => changes.find((c) => c.path === p.path)?.beforeHash && changes.find((c) => c.path === p.path).beforeHash !== p.beforeHash);
    if (moved.length) log(task, `${moved.map((p) => p.path).join(', ')} changed since the plan was made (another ticket or you). The edits still fit and were added on top.`);
    const saved = saveOriginals(root, path.join(config.dataDir, 'originals', `${task.id}-${newId()}`), planned);
    task.backups = [...(task.backups || []), { ...saved, changes: planned.map((p) => ({ path: p.path, action: p.action, afterHash: p.afterHash })) }];
    task.backup = task.backups[0];
    store.save('tasks', task);
    applyPlan(root, planned);
    lastWrite.set(project.id, Date.now());
    for (const { before, after, edits, content, ...item } of planned) {
      const earlier = task.changes.find((c) => c.path === item.path);
      if (earlier) Object.assign(earlier, { afterHash: item.afterHash, reason: item.reason || earlier.reason, diff: `${earlier.diff}\n${item.diff}` });
      else task.changes.push(item);
    }
    noteOverlaps(task);
    store.save('tasks', task);
    return planned;
  }

  // Risks that stop an automatic run until you say yes. Adding a new file is not one of them.
  const needsOk = (plan) => plan.flatMap((p) => p.risks.filter((r) => r !== 'adds a new file').map((r) => `${p.path}: ${r}`));

  async function runChecks(task, root, names) {
    const results = [];
    for (const name of names) {
      log(task, `Running "npm run ${name}"`);
      const result = await runScript(root, name);
      task.commands = [...(task.commands || []), result].slice(-12);
      results.push(result);
    }
    return results;
  }

  const asChecks = (results) => results.map((r) => ({ name: 'Project command', status: r.ok ? 'pass' : 'fail', file: `npm run ${r.name}`, detail: r.ok ? '' : r.output.slice(-600) }));

  /** Reads the changed files for broken syntax or imports. Nothing is run. */
  function checkFiles(task, project, root) {
    const original = (file) => {
      for (const backup of task.backups?.length ? task.backups : [task.backup].filter(Boolean)) {
        const copy = path.join(backup.dir, 'files', file);
        if (fs.existsSync(copy)) return fs.readFileSync(copy, 'utf8');
      }
      return '';
    };
    const changed = task.changes.filter((c) => fs.existsSync(path.join(root, c.path)))
      .map((c) => ({ path: c.path, action: c.action, before: original(c.path), after: fs.readFileSync(resolveInside(root, c.path), 'utf8') }));
    return validateFiles(root, changed, liveDependencies(root, project.profile.dependencies));
  }

  /** Writes the planned changes, then stops. Tests and verification wait for your confirmation. */
  async function implement(task, project, { step, mark, running }, { changes = task.plan, kind = 'implement', headline = task.headline } = {}) {
    task.status = 'in_progress';
    task.error = null;
    task.pushedAt = null;
    await takeBefore(task);
    await withProject(project.id, async () => {
      step('implement');
      const root = assertProjectRoot(project.folder, config.dataDir, config.backupDir);
      const planned = write(task, project, root, changes);
      const files = planned.map((p) => p.path);
      mark('implement', 'done', `${planned.length} file(s) written`);
      step('style');
      const styles = files.filter((f) => STYLE_FILE.test(f));
      mark('style', styles.length ? 'done' : 'skipped', styles.join(', ') || 'No style change was needed');
      running().forEach((x) => mark(x.key, 'done'));
      task.fileChecks = checkFiles(task, project, root);
      Object.assign(task, { plan: null, issues: [], validation: [], commandChecks: [], after: [], review: null, completedAt: null, autoSpent: false, status: 'ready_for_push' });
      remember(task, kind, headline || task.title, files);
      mark('push', 'running', 'Push your changes, then confirm below');
      log(task, 'Changes are ready. Nothing is tested until you confirm that you have pushed them.');
      summarize(task);
    });
  }

  /** Looks at the live website and compares it with the Before screenshots and the requirements. */
  async function inspectResult(task, project, { mark }) {
    task.issues = [];
    task.review = null;
    mark('tests', 'running');
    const root = assertProjectRoot(project.folder, config.dataDir, config.backupDir);
    // The online copy of a project has no installed packages, so its scripts cannot run there; "not found" would mean nothing.
    const noPackages = !!config.hosted && fs.existsSync(path.join(root, 'package.json')) && !fs.existsSync(path.join(root, 'node_modules'));
    const names = noPackages ? [] : listScripts(root).filter((s) => !s.blocked).map((s) => s.name);
    const results = await withProject(project.id, async () => {
      task.fileChecks = checkFiles(task, project, root);
      return runChecks(task, root, names);
    });
    task.commandChecks = asChecks(results);
    let checks = [...task.fileChecks, ...task.commandChecks];
    const broken = checks.filter((c) => c.status === 'fail').length;
    mark('tests', broken ? 'failed' : 'done', names.length ? `${results.filter((r) => r.ok).length}/${names.length} project script(s) passed` : noPackages ? 'Code checks only. Run the build on your computer.' : 'Code checks only (this project has no test or build script)');
    mark('verify', 'running');
    const sizes = ['desktop', 'tablet', 'mobile'];
    const skip = (keys, why) => keys.forEach((key) => mark(key, 'skipped', why));
    if (!task.pageUrls.length) {
      checks.push({ name: 'Website check', status: 'fail', file: 'not run', detail: 'No website address is set for this ticket, so the result cannot be checked on screen. Add it and verify again.' });
      task.after = [];
      task.validation = checks;
      mark('verify', 'failed', 'No website address');
      skip([...sizes, 'ui'], 'No website address');
      return conclude(task, mark);
    }
    if (outOfReach(task)) {
      const why = 'The page runs on your computer, so look at it in the panel';
      task.after = [];
      task.validation = checks;
      skip(['verify', ...sizes, 'ui'], why);
      if (!broken) task.review = { met: [], notMet: [], regressions: [], unconfirmed: [why], notes: '', manual: true };
      return conclude(task, mark);
    }
    const before = (task.before || []).map((s) => ({ ...s, file: s.file && abs(task.id, s.file) }));
    log(task, 'Checking the live website on desktop, tablet and mobile');
    const after = await browser.capture(task.pageUrls, path.join(artifacts(task.id), 'after'), 'after', sectionOf(task));
    const screens = validateScreens(before, after);
    checks = [...checks, ...screens];
    task.after = after.map((shot) => {
      const result = { ...shot, file: rel(task.id, shot.file), section: rel(task.id, shot.section) };
      const old = before.find((b) => b.url === shot.url && b.viewport === shot.viewport);
      if (shot.file && old?.file) {
        const diffFile = path.join(artifacts(task.id), 'after', `diff-${shot.viewport}-${after.indexOf(shot) + 1}.png`);
        result.changedPercent = compareImages(old.file, shot.file, diffFile);
        result.diffFile = rel(task.id, diffFile);
      }
      return result;
    });
    task.validation = checks;
    // A visual request that left the page identical is almost always a push or deployment that has not arrived.
    const visual = !task.analysis?.types.length || task.analysis.types.some((t) => ['ui', 'responsive'].includes(t)) || task.finding?.category === 'design';
    if (visual && task.after.length && task.after.every((s) => s.changedPercent === 0)) {
      task.validation.push({ name: 'Visible change', status: 'fail', file: 'all pages', detail: 'The website looks exactly as before. If your push is still deploying (or a cache holds the old page), wait a moment and verify again.' });
    }
    const unchanged = task.validation.some((c) => c.name === 'Visible change');
    mark('verify', unchanged ? 'failed' : 'done', unchanged ? 'The website looks exactly as before' : 'Live pages opened');
    for (const size of sizes) {
      const bad = screens.filter((c) => c.status === 'fail' && c.file.startsWith(`${size} `));
      mark(size, bad.length ? 'failed' : 'done', bad.map((c) => c.detail).join(' | ') || 'Page loads, no new errors or sideways scrolling');
    }
    mark('ui', 'running');
    if (!task.validation.some((c) => c.status === 'fail')) {
      log(task, 'Checking the result against the requirements');
      try {
        await requireClaude();
        const pick = (shots, label) => shots.filter((s) => s.file).slice(0, 6).map((s) => ({ file: abs(task.id, s.file), label: `${label} ${s.viewport}` }));
        const refs = (task.screenshots || []).slice(0, 6).map((s, i) => ({ file: abs(task.id, s.file), label: `ticket screenshot ${i + 1}` }));
        const frame = abs(task.id, 'figma/figma-frame.png');
        if (fs.existsSync(frame)) refs.push({ file: frame, label: 'Figma reference' });
        const review = parseJson(await provider.complete({
          light: true,
          system: SYSTEM, images: [...pick(task.before || [], 'BEFORE'), ...pick(task.after, 'AFTER'), ...refs],
          prompt: `${REVIEW}\n\nRequirements:\n${wrap('requirements', (task.analysis?.requirements || [task.description]).join('\n'))}\n\nCode that was changed:\n${wrap('diff', task.changes.map((c) => c.diff).join('\n').slice(0, 30_000))}`,
        }));
        task.review = { met: list(review.met), notMet: list(review.notMet), regressions: list(review.regressions), unconfirmed: list(review.unconfirmed), notes: String(review.notes || '') };
      } catch (err) {
        task.review = { met: [], notMet: [], regressions: [], unconfirmed: [], notes: `Visual review did not run: ${err.message}`, failedToRun: true };
      }
      const wrong = task.review.notMet.length + task.review.regressions.length;
      if (task.review.failedToRun) mark('ui', 'failed', 'The review did not run');
      else mark('ui', wrong ? 'failed' : task.review.unconfirmed.length ? 'warn' : 'done', wrong ? `${wrong} problem(s)` : task.review.unconfirmed.length ? 'Some points need your check' : 'Matches the requirements');
    } else {
      skip(['ui'], 'Fix the problems above first');
    }
    return conclude(task, mark);
  }

  /** The status follows from the results: only a clean check completes a ticket. */
  /** Works out the real cause of what failed, from the build output, the browser's error screen and the console. */
  function diagnoseTask(task) {
    const project = store.get('projects', task.projectId);
    if (!project) return [];
    const root = assertProjectRoot(project.folder, config.dataDir, config.backupDir);
    const failing = [...(task.validation || []), ...(task.fileChecks || [])].filter((c) => c.status === 'fail' || (c.name === 'Dependency' && c.status === 'warn'));
    const added = (task.changes || []).flatMap((c) => String(c.diff || '').split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++'))).join('\n');
    const texts = [...failing.map((c) => c.detail), ...(task.after || []).map((s) => s.overlay), ...(task.after || []).flatMap((s) => s.consoleErrors || [])];
    const seen = task.diagnosisSeen || {};
    const found = diagnose({ root, texts, added, ticket: [task.description, task.ticketText, ...(task.analysis?.requirements || [])].filter(Boolean).join('\n') }).map((f) => ({ ...f, seen: (seen[f.key] || 0) + 1 }));
    task.diagnosisSeen = Object.fromEntries(found.map((f) => [f.key, f.seen]));
    return found;
  }

  /** A failed check whose text a diagnosis already explains is not listed a second time. */
  const coveredBy = (task, check) => (task.diagnosis || []).some((f) => (f.package && String(check.detail).includes(f.package)) || (f.evidence && f.evidence.length > 15 && String(check.detail).includes(f.evidence.slice(0, 60))) || (/^layout-/.test(f.kind) && ['Responsive', 'Layout'].includes(check.name) && String(check.detail).includes(f.evidence.split(' (')[0].split(' over ')[0])));

  /** The report: each problem as first seen, its cause, what was done, and whether it is gone. */
  /** A fixed root cause is kept with the project, so the same problem is recognised and not repeated on later tickets. */
  function learn(task, p) {
    const project = store.get('projects', task.projectId);
    if (!project || !p.key || /^(Syntax|Console|Page error)/.test(p.key)) return;
    const lessons = (project.lessons || []).filter((l) => l.key !== p.key);
    lessons.push({ key: p.key, problem: String(p.title).slice(0, 200), cause: String(p.cause || '').slice(0, 300), solution: String(p.solution || '').slice(0, 300), at: new Date().toISOString() });
    project.lessons = lessons.slice(-20);
    store.save('projects', project);
  }

  function recordProblems(task) {
    const now = [
      ...task.diagnosis.map((f) => ({ key: f.key, title: f.title, cause: f.cause, evidence: f.evidence })),
      ...task.validation.filter((c) => c.status === 'fail' && !['Page error', 'Console'].includes(c.name) && !coveredBy(task, c))
        .map((c) => ({ key: `${c.name}:${String(c.detail).slice(0, 80)}`, title: `${c.name}: ${String(c.detail).slice(0, 160)}`, cause: '', evidence: String(c.detail).slice(0, 300) })),
      ...(task.review?.notMet || []).map((n) => ({ key: `req:${String(n).slice(0, 80)}`, title: `Requirement not met: ${String(n).slice(0, 160)}`, cause: '', evidence: '' })),
    ];
    const log2 = task.problemLog || [];
    const last = (task.history || []).filter((h) => /fix|follow|change/i.test(h.kind)).at(-1)?.summary || '';
    for (const p of log2) {
      if (p.status === 'open' && !now.some((n) => n.key === p.key)) {
        Object.assign(p, { status: 'resolved', solution: p.solution || last || 'Resolved', verified: new Date().toISOString() });
        learn(task, p);
      }
    }
    for (const n of now) {
      const old = log2.find((p) => p.key === n.key);
      if (old) { old.status = 'open'; old.attempts = (task.fixRounds || 0); if (last) old.solution = last; }
      else log2.push({ ...n, status: 'open', firstSeen: new Date().toISOString(), attempts: task.fixRounds || 0, solution: '' });
    }
    task.problemLog = log2.slice(-30);
  }

  function conclude(task, mark) {
    mark('status', 'running');
    const review = task.review;
    task.diagnosis = task.validation.some((c) => c.status === 'fail') ? diagnoseTask(task) : [];
    // A symptom that a diagnosis explains is not listed a second time.
    const explained = (c) => task.diagnosis.length && (['Page error', 'Console'].includes(c.name) || coveredBy(task, c));
    if (review?.manual) task.problemLog = [];
    else recordProblems(task);
    task.issues = [
      ...task.diagnosis.map((f) => `${f.title}. ${f.cause}`),
      ...task.validation.filter((c) => c.status === 'fail' && !explained(c)).map((c) => `${c.name} (${c.file}): ${c.detail || 'failed'}`),
      ...(review?.notMet || []).map((m) => `Requirement not met: ${m}`),
      ...(review?.regressions || []).map((m) => `Something else broke: ${m}`),
      ...(review?.failedToRun ? [review.notes] : []),
    ];
    if (task.issues.length || !review) {
      task.status = 'verification_failed';
      task.error = `${task.issues.length} problem(s) found. See the list below.`;
      log(task, task.diagnosis.length ? `Verification failed. Cause found: ${task.diagnosis.map((f) => f.title).join('; ')}` : 'Verification failed. Press Fix these problems, or fix them yourself and verify again.');
    } else if (review.manual) {
      task.status = 'fixed';
      task.error = null;
      log(task, 'The change is in your files. Check the page in the panel, then press Mark Completed.');
    } else if (review.unconfirmed.length) {
      task.status = 'verification_passed';
      task.error = null;
      if (autonomous()) {
        task.status = 'completed';
        task.completedAt = new Date().toISOString();
        log(task, `Verification passed. Ticket resolved. Not confirmable by pictures: ${review.unconfirmed.join('; ')}`);
      } else log(task, 'Verification passed. Check the points that pictures cannot show, then mark it completed.');
    } else {
      task.status = 'completed';
      task.error = null;
      task.completedAt = new Date().toISOString();
      log(task, 'Verification passed on desktop, tablet and mobile. Ticket completed.');
    }
    mark('status', 'done', { completed: 'Resolved', fixed: 'Check your page', verification_passed: 'Verification Passed', verification_failed: 'Verification Failed' }[task.status]);
    summarize(task);
    remember(task, 'verify', task.issues.length ? `Failed: ${task.issues.join(' | ')}` : 'Passed', []);
  }

  /** "Start Fixes Now": one click up to the push. It stops, and says why, on anything it should not decide alone. */
  function autofix(taskId, answers = '') {
    const task = mustGet('tasks', taskId);
    const project = mustGet('projects', task.projectId);
    if (task.changes?.length && !task.restored) throw new Error('This task already changed files. Ask for more changes in its chat, or undo them first.');
    if (answers) task.answers = `${task.answers || ''}\n${answers}`.trim();
    task.steps = freshSteps();
    const tracker = tracking(task);
    const { mark, step, blocked, running } = tracker;

    const job = locked(task, async () => {
      task.status = 'analyzing';
      task.error = null;
      step('vscode');
      const root = assertProjectRoot(project.folder, config.dataDir, config.backupDir);
      try {
        await openEditor(root);
        mark('vscode', 'done', root);
      } catch (err) {
        mark('vscode', 'warn', err.message);
      }

      // If another ticket changed the same lines while this one was being planned, it is planned once more.
      for (let attempt = 0; ; attempt += 1) {
        try {
          await analyzeBody(task, project, step);
        } catch (err) {
          if (!(err instanceof Conflict) || attempt > 1) throw err;
          log(task, `${err.message} Planning again with the latest files.`);
          continue;
        }
        if (task.status !== 'awaiting_approval') {
          return blocked(task.questions?.[0] || (task.finding?.verdict === 'verified' ? 'No code change was needed.' : 'No change could be proposed. Add more detail to the ticket.'));
        }
        if (task.questions.length) return blocked(`Claude needs an answer first: ${task.questions.join(' ')}`);
        const risks = needsOk(task.plan);
        if (risks.length) return blocked(`These changes need your OK before they are made (see Proposed fix): ${risks.join('; ')}`);
        try {
          await implement(task, project, tracker);
          break;
        } catch (err) {
          if (!(err instanceof Conflict) || attempt > 1) throw err;
          log(task, `${err.message} Planning again with the latest files.`);
        }
      }
      return undefined;
    });
    // An unexpected error is shown on the step where it happened.
    return job.then((done) => {
      if (done.error && running().length) blocked(done.error);
      return done;
    });
  }

  function tracking(task) {
    const mark = (key, state, detail = '') => {
      const found = task.steps?.find((s) => s.key === key);
      if (!found) return;
      Object.assign(found, { state, detail: redact(detail) });
      store.save('tasks', task);
    };
    const running = () => (task.steps || []).filter((s) => s.state === 'running');
    const step = (key) => { running().forEach((s) => mark(s.key, 'done')); mark(key, 'running'); };
    const blocked = (message) => {
      running().forEach((s) => mark(s.key, 'failed', message));
      (task.steps || []).filter((s) => s.state === 'pending').forEach((s) => mark(s.key, 'skipped'));
      task.error = message;
      log(task, `Stopped: ${message}`);
    };
    return { mark, step, blocked, running };
  }

  const applied = (task) => task.changes?.length && !task.restored;

  /** The "Changes Pushed" button: you confirm the push, then the live result is checked. */
  function verify(taskId, { auto = false } = {}) {
    if (busy.has(taskId)) throw new Error('This ticket is already being worked on. Wait for it to finish.');
    const task = mustGet('tasks', taskId);
    const project = mustGet('projects', task.projectId);
    if (!applied(task)) throw new Error('Apply a fix before verifying it');
    // Tickets from an earlier version have an older list of stages.
    if (!task.steps?.some((x) => x.key === 'status')) task.steps = freshSteps(BUILD_STEPS.map(([key]) => key));
    const afterPush = new Set(CHECK_STEPS.map(([key]) => key));
    task.steps = task.steps.map((x) => (afterPush.has(x.key) ? { ...x, state: 'pending', detail: '' } : x));
    const tracker = tracking(task);
    if (!auto) { task.autoSpent = false; task.selfHeals = 0; }
    task.pushedAt = new Date().toISOString();
    task.pushConfirmedAt = task.pushedAt;
    task.status = 'pushed';
    tracker.mark('push', 'done', 'You confirmed the changes are pushed');
    log(task, 'You confirmed the changes are pushed');
    return locked(task, async () => {
      task.status = 'verifying';
      task.completedAt = null;
      task.error = null;
      store.save('tasks', task);
      await inspectResult(task, project, tracker);
    }).then((done) => {
      if (tracker.running().length) tracker.blocked(done.error || 'Verification stopped');
      store.save('tasks', done);
      return done;
    });
  }

  /** More work on a ticket that was already done: it continues from what is there. */
  /**
   * A change made from the chat: once you have confirmed a push for this ticket, the tool checks the new change itself
   * (as the repair loop does), so the ticket never sits waiting for a button press and is Resolved only after it passes.
   */
  async function followupAndVerify(taskId, instruction, opts = {}) {
    await followup(taskId, instruction, opts);
    const task = store.get('tasks', taskId);
    if (task && autonomous() && task.status === 'ready_for_push' && (task.pushConfirmedAt || task.pushedAt) && !busy.has(taskId)) {
      log(task, 'The change is checked automatically, because you already confirmed a push for this ticket');
      store.save('tasks', task);
      await verify(taskId, { auto: true });
    }
  }

  function followup(taskId, instruction, opts = {}) {
    const task = mustGet('tasks', taskId);
    const project = mustGet('projects', task.projectId);
    const wanted = String(instruction || '').trim().slice(0, 4000);
    if (!wanted) throw new Error('Say what should change');
    if (!applied(task)) return autofix(taskId, wanted);
    const previous = task.status;
    const previousSteps = task.steps;
    task.steps = freshSteps(['vscode', 'ticket']);
    const tracker = tracking(task);
    return locked(task, async () => {
      tracker.step('files');
      task.status = 'in_progress';
      task.pushedAt = null;
      task.error = null;
      task.plan = null;
      log(task, `Continuing this ticket: ${wanted.slice(0, 300)}`);
      await requireClaude();
      project.folder = assertProjectRoot(project.folder, config.dataDir, config.backupDir);
      project.profile = analyzeProject(project.folder, project.profile);
      const sources = readSources(project, [...task.changes.map((c) => c.path), ...(opts.files || [])], {});
      const ticket = JSON.stringify({ title: task.title, request: task.description?.slice(0, 6000), requirements: task.analysis?.requirements, done: (task.history || []).map((h) => `${h.kind}: ${h.summary}`).slice(-8) });
      const pictures = (task.screenshots || []).slice(0, 6).map((s, i) => ({ file: abs(task.id, s.file), label: `ticket screenshot ${i + 1}` }));
      // With a Figma design, the current website is compared with it before anything is changed.
      if (task.figmaUrl) {
        const figma = await readFigma(task);
        if (figma.image) pictures.push({ file: figma.image, label: 'Figma reference frame' });
        if (figma.text) sources.__figma = figma.text;
        if (task.pageUrls.length) {
          const now = await browser.capture(task.pageUrls.slice(0, 1), path.join(artifacts(task.id), 'current'), 'current', sectionOf(task));
          now.filter((x) => x.file && x.viewport !== 'tablet').forEach((x) => pictures.push({ file: x.file, label: `current ${x.viewport} view` }));
        }
      }
      const frameData = sources.__figma ? wrap('figma frame data', sources.__figma) : '';
      delete sources.__figma;
      tracker.step('issues');
      let answer;
      const decide = opts.decide ? '\n\nDo not ask questions. Pick the most reasonable option yourself, say what you assumed in the headline, and return the changes. Find the root cause before you change anything, and change the files where the cause is, not only where the symptom shows.' : '';
      for (let round = 0; round < (opts.decide ? 5 : 3); round += 1) {
        answer = parseJson(await provider.complete({
          system: SYSTEM, images: pictures,
          prompt: `${FOLLOWUP}${decide}\n\n${wrap('ticket so far', ticket)}\n\nNew instruction from the developer:\n${wanted}\n\n${frameData}\n\n${wrap('file list', project.profile.files.slice(0, 2000).join('\n'))}\n\n${Object.entries(sources).map(([f, s]) => wrap(`file ${f}`, s)).join('\n\n')}`,
        }));
        const count = Object.keys(sources).length;
        readSources(project, answer.needMoreFiles, sources);
        if (Object.keys(sources).length === count) break;
      }
      if (opts.decide && !answer.changes?.length) {
        // The tool is asked to repair, not to ask: one more try that must end in changes.
        answer = parseJson(await provider.complete({
          system: SYSTEM, images: pictures,
          prompt: `${FOLLOWUP}${decide}\n\nYour last answer had no changes. Answer again with the changes that fix this.\n\n${wrap('ticket so far', ticket)}\n\nInstruction:\n${wanted}\n\n${Object.entries(sources).map(([f, s]) => wrap(`file ${f}`, s)).join('\n\n')}`,
        }));
      }
      task.questions = opts.decide ? [] : list(answer.questions);
      if (task.questions.length || !answer.changes?.length) {
        task.status = previous;
        task.steps = previousSteps;
        task.error = task.questions[0] || 'Claude proposed no change for that instruction. Say it in more detail.';
        log(task, task.error);
        return;
      }
      const unseen = answer.changes.find((c) => c.action === 'modify' && !sources[normalizeRel(c.path)]);
      if (unseen) throw new Error(`Proposal edits ${unseen.path} without having read it`);
      const planned = planChanges(project.folder, answer.changes);
      task.headline = String(answer.headline || wanted).slice(0, 300);
      const risks = needsOk(planned);
      if (risks.length) {
        task.plan = planned.map(({ before, after, ...item }) => item);
        task.status = 'awaiting_approval';
        tracker.running().forEach((x) => tracker.mark(x.key, 'done'));
        log(task, `These changes need your OK: ${risks.join('; ')}`);
        return;
      }
      await implement(task, project, tracker, { changes: planned.map(({ before, after, ...item }) => item), kind: 'follow-up' });
    });
  }

  function reject(taskId) {
    const task = mustGet('tasks', taskId);
    if (task.status !== 'awaiting_approval') throw new Error('There is no proposed fix to reject');
    task.plan = null;
    task.status = applied(task) ? 'ready_for_push' : task.finding?.verdict === 'verified' ? 'verified' : 'pending';
    log(task, 'You rejected the proposed changes. Nothing was modified.');
    return task;
  }

  /** Restores specific out-of-scope files from task backups so the AI never has to guess how to revert them. */
  function revertOutOfScopeFiles(task, scopeMessages) {
    const backups = task.backups?.length ? task.backups : task.backup ? [{ ...task.backup, changes: task.changes || [] }] : [];
    if (!backups.length || !scopeMessages.length) return [];
    const text = scopeMessages.join('\n').replace(/\\/g, '/');
    const targets = new Set((task.changes || []).map((c) => c.path).filter((p) => text.includes(p.replace(/\\/g, '/'))));
    if (!targets.size) return [];
    const project = mustGet('projects', task.projectId);
    const root = assertProjectRoot(project.folder, config.dataDir, config.backupDir);
    const reverted = new Set();
    for (const backup of [...backups].reverse()) {
      const matched = (backup.changes || []).filter((c) => targets.has(c.path) && !reverted.has(c.path));
      if (!matched.length) continue;
      const done = restoreTaskChanges(backup.dir, root, matched, { force: true });
      for (const p of [...done.restored, ...done.removed]) reverted.add(p);
    }
    if (reverted.size) {
      task.changes = (task.changes || []).filter((c) => !reverted.has(c.path));
      log(task, `Restored out-of-scope file(s) from backup: ${[...reverted].join(', ')}`);
      store.save('tasks', task);
    }
    return [...reverted];
  }

  /** "Fix these problems": the AI is given the diagnosed causes, and only the ones code can fix. */
  function fixProblems(taskId) {
    const task = mustGet('tasks', taskId);
    const scopeMessages = [
      ...(task.review?.notMet || []),
      ...(task.diagnosis || []).filter((f) => !f.resolved && /^Requirement not met/i.test(f.title || '')).map((f) => `${f.title} ${f.cause || ''} ${f.evidence || ''}`),
    ].filter((m) => /no other (?:files|sections)|outside.*scope|not part of/i.test(m));
    const reverted = revertOutOfScopeFiles(task, scopeMessages);
    const found = (task.diagnosis || []).filter((f) => !f.resolved);
    const code = found.filter((f) => f.fix.type === 'code');
    const other = found.filter((f) => f.fix.type !== 'code');
    const loose = (task.issues || []).filter((issue) => !(task.diagnosis || []).some((f) => issue.startsWith(f.title)));
    if (!code.length && !loose.length) {
      if (reverted.length) return task;
      if (other.length) throw new Error(`These problems are not in the code, so changing code cannot fix them: ${other.map((f) => f.title).join('; ')}. Use the button under each problem, then verify again.`);
      throw new Error('There is nothing to fix. Run verification again.');
    }
    const remainingCode = reverted.length
      ? code.filter((f) => !(/^Requirement not met/i.test(f.title || '') && /no other (?:files|sections)|outside.*scope|not part of/i.test(`${f.cause || ''} ${f.evidence || ''}`)))
      : code;
    if (reverted.length && !remainingCode.length && !loose.length) return task;
    const repeated = remainingCode.filter((f) => f.seen > 1);
    const instruction = [
      'Fix these verification failures. Change only what is needed.',
      'Rules: follow the ticket exactly. Keep changes strictly within the ticket\'s scope: do NOT edit unrelated files or sections. If the ticket asks for a library or component (for example react-slick), keep using it with the settings the ticket gives. Never replace a requested library with hand-made code, and never drop, shorten or simplify what the ticket asked for. Keep every existing feature and the existing design; change only what the cause requires, in the place where the cause is (the rule or component that creates the problem), not with workarounds such as extra !important, hiding overflow, or fixed pixel hacks. For layout problems it must work on desktop, tablet and phone widths. Do not edit package.json or lock files; missing packages are installed by the developer.',
      ...remainingCode.filter((f) => f.package && f.kind === 'package-added-by-change').map((f) => `Only for “${f.package}”, which the ticket does not ask for: do not use it; use what the project already has.`),
      ...remainingCode.map((f) => `- ${f.title}. ${f.cause} Evidence: ${f.evidence}`),
      ...loose.map((issue) => `- ${issue.slice(0, 500)}`),
      other.length ? `Not for you to fix (the developer handles these): ${other.map((f) => f.title).join('; ')}.` : '',
      repeated.length ? `The same problem came back after an earlier fix (${repeated.map((f) => f.title).join('; ')}). Do not repeat that fix. Take a different approach.` : '',
    ].filter(Boolean).join('\n').slice(0, 3900);
    // Everything the failure shows goes to Claude, with the files the errors point at and what already failed.
    const evidence = [
      ...(task.validation || []).filter((c) => c.status === 'fail').map((c) => `${c.name} (${c.file}): ${String(c.detail).slice(0, 700)}`),
      ...(task.after || []).flatMap((s) => [s.overlay, ...(s.consoleErrors || []).slice(0, 4)]).filter(Boolean).map((e) => String(e).slice(0, 500)),
    ].join('\n').slice(0, 2500);
    const pointed = [...new Set([...evidence.matchAll(/([A-Za-z0-9_@./\\-]+\.(?:jsx?|tsx?|mjs|cjs|vue|scss|sass|css|php|html|json))(?::\d+)?/g)].map((m) => m[1].replace(/\\/g, '/')))]
      .map((p) => { const parts = p.split('/'); return parts.map((_, i) => parts.slice(i).join('/')).find((tail) => store.get('projects', task.projectId)?.profile?.files?.includes(tail)); })
      .filter(Boolean);
    const selectors = [...new Set([...evidence.matchAll(/\.([A-Za-z_][\w-]{2,})/g)].map((m) => m[1]).filter((c) => !/^(jsx?|tsx?|scss|css|html|json|mjs)$/.test(c)))].slice(0, 8);
    const related = selectors.length ? filesUsing(store.get('projects', task.projectId), selectors) : [];
    const round = (task.fixRounds = (task.fixRounds || 0) + 1);
    const strategy = round > 1 ? `\n\nThis is attempt ${round}. The previous approach did not work. Investigate further: look at the related files, question your first explanation, and try a different solution.` : '';
    const tried = (task.history || []).filter((h) => /fix|follow|change/i.test(h.kind)).slice(-3).map((h) => `- ${h.summary.slice(0, 200)}`);
    const lessons = (store.get('projects', task.projectId)?.lessons || []).slice(-6).map((l) => `- ${l.problem}${l.cause ? ` (cause: ${l.cause})` : ''}${l.solution ? ` fixed by: ${l.solution}` : ''}`);
    const full = [instruction + strategy, lessons.length ? `Problems already solved earlier in this project (do not bring them back):\n${lessons.join('\n')}` : '', evidence ? `Raw evidence from the checks:\n${evidence}` : '', tried.length ? `Earlier attempts on this ticket (verification still failed, so do not just repeat them):\n${tried.join('\n')}` : ''].filter(Boolean).join('\n\n').slice(0, 3990);
    return followup(taskId, full, { decide: true, files: [...pointed, ...related] });
  }

  /**
   * Installs the one package a diagnosis named, after you pressed its button. Only a name found in the
   * diagnosis is accepted, and it runs without a shell and without any package scripts.
   */
  async function installDependency(taskId, findingId, option = 'fix') {
    const task = mustGet('tasks', taskId);
    const project = mustGet('projects', task.projectId);
    const finding = (task.diagnosis || []).find((f) => f.id === findingId);
    const choice = option === 'alt' ? finding?.alt : finding?.fix;
    if (!finding || choice?.type !== 'install') throw new Error('That problem has no install step. Run verification again.');
    if (busy.has(task.id) || ['queued', 'analyzing', 'in_progress', 'pushed', 'verifying'].includes(task.status)) throw new Error('This ticket is still working. Wait for it to finish.');
    busy.add(task.id);
    try {
      const root = assertProjectRoot(project.folder, config.dataDir, config.backupDir);
      const plan = installPlan(root, finding.package, choice.mode);
      if (plan.manual && plan.saves) throw new Error(`This project uses another package manager. Run this yourself in the project folder: ${plan.manual}`);
      const files = ['package.json', 'package-lock.json'].map((f) => [f, path.join(root, f)]);
      const before = Object.fromEntries(files.map(([f, p]) => [f, fs.existsSync(p) ? fs.readFileSync(p) : null]));
      if (plan.saves && !(await existsOnRegistry(finding.package))) throw new Error(`“${finding.package}” does not exist on npm, so it was not installed. Check the name in the ticket.`);
      log(task, `Installing ${finding.package}: ${plan.command}`);
      const result = await withProject(project.id, () => runInstall(root, plan));
      const changed = files.filter(([f, p]) => (fs.existsSync(p) ? fs.readFileSync(p) : null)?.toString() !== before[f]?.toString()).map(([f]) => f);
      if (!plan.saves && changed.length) {
        // This kind of install must leave package.json and the lock file alone.
        for (const f of changed) if (before[f]) fs.writeFileSync(path.join(root, f), before[f]);
        log(task, `Put back ${changed.join(' and ')}, which the install had changed`);
      }
      const installed = isInstalled(root, finding.package);
      if (!result.ok || !installed) {
        log(task, `Install did not work: ${result.output.slice(-600)}`);
        throw new Error(`The install did not work. ${result.output.split('\n').filter(Boolean).slice(-4).join(' ').slice(0, 500) || 'npm gave no message.'}`);
      }
      finding.resolved = true;
      finding.resolvedNote = `${plan.saves ? `${finding.package} was added to package.json and installed.` : `${finding.package} was installed.`} Run verification again. If the page still shows the old error, stop and start your dev server.`;
      task.installs = [...(task.installs || []), { at: new Date().toISOString(), package: finding.package, command: plan.command, changed: plan.saves ? changed : [] }];
      remember(task, 'install', `Installed ${finding.package} (${plan.command})`, plan.saves ? changed : []);
      log(task, finding.resolvedNote);
      store.save('tasks', task);
    } finally {
      busy.delete(task.id);
    }
  }

  /**
   * One approval, then the tool does the whole repair itself: install what the diagnosis found,
   * fix the code, verify, and repeat for up to 10 minutes. It stops early only when two rounds in a row change nothing.
   */
  async function autoRepair(taskId) {
    const owner = autoRunning.has(taskId);
    autoRunning.add(taskId);
    try {
      await repairRounds(taskId);
      const done = mustGet('tasks', taskId);
      done.repairStop = null;
      store.save('tasks', done);
    } catch (err) {
      const task = store.get('tasks', taskId);
      if (task) { task.repairStop = redact(err.message); task.repairStoppedAt = new Date().toISOString(); store.save('tasks', task); }
      throw err;
    } finally {
      if (!owner) autoRunning.delete(taskId);
    }
  }

  async function repairRounds(taskId) {
    const first = mustGet('tasks', taskId);
    if (!applied(first)) throw new Error('There are no changes to repair yet. Start the ticket first.');
    if (busy.has(taskId)) throw new Error('This ticket is already being worked on. Wait for it to finish.');
    const signature = (t) => JSON.stringify([...(t.diagnosis || []).map((f) => f.key), ...(t.issues || []).map((i) => i.slice(0, 120))].sort());
    // A repair gets up to 10 minutes. It stops early only when two rounds in a row change nothing about the problems.
    const started = Date.now();
    const budget = config.repairBudgetMs ?? 10 * 60_000;
    const maxRounds = config.repairRounds ?? 8;
    let stuck = 0;
    for (let round = 1; round <= maxRounds; round += 1) {
      if (round > 1 && Date.now() - started > budget) break;
      let task = mustGet('tasks', taskId);
      if (['verification_passed', 'completed'].includes(task.status)) return;
      // You confirmed a push once: from then on the tool re-verifies by itself. Before that it only repairs.
      const confirmed = !!(task.pushConfirmedAt || task.pushedAt);
      if (!confirmed) {
        const project = mustGet('projects', task.projectId);
        const root = assertProjectRoot(project.folder, config.dataDir, config.backupDir);
        task.fileChecks = checkFiles(task, project, root);
        task.diagnosis = diagnoseTask(task);
        task.issues = task.fileChecks.filter((c) => c.status === 'fail' && !coveredBy(task, c)).map((c) => `${c.name} (${c.file}): ${c.detail}`);
        store.save('tasks', task);
      }
      const before = signature(task);
      log(task, `Automatic repair, round ${round} of ${maxRounds}`);
      const found = (task.diagnosis || []).filter((f) => !f.resolved);
      const installs = found.filter((f) => f.fix.type === 'install');
      const loose = (task.issues || []).filter((issue) => !(task.diagnosis || []).some((f) => issue.startsWith(f.title)));
      const codeWork = found.some((f) => f.fix.type === 'code') || loose.length > 0;
      if (!installs.length && !codeWork) {
        if (!confirmed) { log(task, 'Automatic repair finished: nothing is wrong in the files. Push, then press the verification button.'); return; }
        const why = found.map((f) => `${f.title}: ${f.fix.effect || f.cause}`).join(' ') || 'No problem was found to repair.';
        log(task, `Automatic repair stopped. ${why}`);
        throw new Error(`Stopped: ${why}`);
      }
      for (const f of installs) await installDependency(taskId, f.id, 'fix');
      if (codeWork) await fixProblems(taskId);
      task = mustGet('tasks', taskId);
      if (task.status === 'failed' || (codeWork && task.error && !task.changes?.length)) throw new Error(task.error || 'The fix could not be applied');
      if (!confirmed) {
        const project = mustGet('projects', task.projectId);
        task.fileChecks = checkFiles(task, project, assertProjectRoot(project.folder, config.dataDir, config.backupDir));
        task.diagnosis = diagnoseTask(task);
        store.save('tasks', task);
        if (!task.fileChecks.some((c) => c.status === 'fail') && !task.diagnosis.some((f) => !f.resolved)) {
          log(task, 'Automatic repair finished. The files are fixed. Push the changes, then press the verification button.');
          return;
        }
        if (signature(task) === before && !installs.length) {
          stuck += 1;
          if (stuck >= 2) throw new Error('The same problems are still there after two different fixes. Open the problems above.');
          log(task, 'Same problems after that fix. Trying a different approach.');
        } else stuck = 0;
        continue;
      }
      await verify(taskId, { auto: true });
      task = mustGet('tasks', taskId);
      if (['verification_passed', 'completed'].includes(task.status)) {
        log(task, `Automatic repair worked after ${round} round(s)`);
        return;
      }
      if (!installs.length && signature(task) === before) {
        stuck += 1;
        if (stuck >= 2) {
          log(task, 'Automatic repair stopped: the same problems are still there after two different fixes');
          throw new Error('The same problems are still there after two different fixes. Open the problems above; they need your decision.');
        }
        log(task, 'Same problems after that fix. Trying a different approach.');
      } else stuck = 0;
    }
    const left = mustGet('tasks', taskId);
    const minutes = Math.round((Date.now() - started) / 60_000);
    log(left, `Automatic repair stopped after ${minutes} minute(s); problems remain`);
    throw new Error(`Problems remain after ${minutes} minute(s) of repair: ${(left.issues || []).slice(0, 3).join(' | ') || 'see the list above'}`);
  }

  /** Installs everything the diagnosis says is missing, in one go. */
  async function installAll(taskId) {
    const task = mustGet('tasks', taskId);
    const todo = (task.diagnosis || []).filter((f) => !f.resolved && f.fix.type === 'install');
    if (!todo.length) throw new Error('Nothing needs installing.');
    for (const f of todo) await installDependency(taskId, f.id, 'fix');
  }

  /**
   * Terminal: a command is only ever PROPOSED here. It runs after you approve that exact command, and every
   * command needs its own approval (there is no "always allow").
   */
  function isRoutine(root, check) {
    if (['reads only', 'runs a project script', 'runs a tool', 'runs an installed tool'].includes(check.risk)) return true;
    if (!/dependenc/.test(check.risk) || !['install', 'i', 'ci'].includes(check.args[0])) return false;
    const names = check.args.slice(1).filter((a) => !a.startsWith('-')).map((a) => a.replace(/(?<=.)@[\w.^~<>=*-]+$/, ''));
    if (check.args.some((a) => ['--save-dev', '-D', '--save', '-S', '--save-exact', '-E'].includes(a))) return false;
    let declared = {};
    try { const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')); declared = { ...pkg.dependencies, ...pkg.devDependencies }; } catch { return false; }
    return names.every((n) => n in declared);
  }

  function proposeCommand(taskId, text, source = 'you') {
    const task = mustGet('tasks', taskId);
    const project = mustGet('projects', task.projectId);
    const root = assertProjectRoot(project.folder, config.dataDir, config.backupDir);
    const check = checkCommand(root, text);
    if (!check.ok) throw new Error(check.reason);
    const list = task.terminal || [];
    if (list.filter((e) => e.status === 'pending').length >= 5) throw new Error('Five commands are already waiting for your approval. Run or cancel some first.');
    const entry = { id: crypto.randomBytes(4).toString('hex'), entered: String(text).trim(), command: check.shown, risk: check.risk, notes: check.notes, source, status: 'pending', at: new Date().toISOString() };
    task.terminal = [...list, entry].slice(-30);
    // Autonomous mode: routine, safe project commands run by themselves. Anything that adds a new package,
    // runs a project file, or could change dependencies beyond what the project already lists still waits for you.
    if (autonomous() && isRoutine(root, check)) {
      entry.auto = true;
      log(task, `Running a routine command by itself (${source}): ${check.shown}`);
      store.save('tasks', task);
      runTerminal(task.id, entry.id).catch(() => { });
    } else log(task, `Command waiting for your approval (${source}): ${check.shown}`);
    return entry;
  }

  async function runTerminal(taskId, entryId) {
    const task = mustGet('tasks', taskId);
    const project = mustGet('projects', task.projectId);
    const entry = (task.terminal || []).find((e) => e.id === entryId);
    if (!entry) throw new Error('That command is not in the list any more');
    if (entry.status !== 'pending') throw new Error('That command was already handled. Ask for it again if you want to run it again.');
    const root = assertProjectRoot(project.folder, config.dataDir, config.backupDir);
    const check = checkCommand(root, entry.entered);
    // What you approved is what runs: if the checked command differs from the one you were shown, nothing runs.
    if (!check.ok || check.shown !== entry.command) throw new Error(check.ok ? 'The command changed since you were shown it. Ask for it again.' : check.reason);
    if (/dependenc/.test(check.risk) && (busy.has(task.id) || working(task))) throw new Error('This ticket is still working. Wait for it to finish, then run this.');
    entry.status = 'running';
    store.save('tasks', task);
    const files = ['package.json', 'package-lock.json'].map((f) => [f, path.join(root, f)]);
    const read = (p) => (fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null);
    const before = Object.fromEntries(files.map(([f, p]) => [f, read(p)]));
    try {
      const result = await withProject(project.id, () => runChecked(root, check));
      Object.assign(entry, { status: result.ok ? 'done' : 'failed', code: result.code, output: result.output.slice(-8000), ranAt: new Date().toISOString(), changed: files.filter(([f, p]) => read(p) !== before[f]).map(([f]) => f) });
    } catch (err) {
      Object.assign(entry, { status: 'failed', code: 1, output: redact(err.message), ranAt: new Date().toISOString(), changed: [] });
    }
    log(task, `Ran (you approved): ${entry.command} → ${entry.status === 'done' ? 'finished' : `stopped with code ${entry.code}`}`);
    store.save('tasks', task);
    return entry;
  }

  function cancelCommand(taskId, entryId) {
    const task = mustGet('tasks', taskId);
    const entry = (task.terminal || []).find((e) => e.id === entryId);
    if (!entry || entry.status !== 'pending') throw new Error('Only a waiting command can be cancelled');
    entry.status = 'cancelled';
    store.save('tasks', task);
  }

  function summarize(task) {
    const files = task.changes.map((c) => c.path);
    const failed = task.validation.filter((c) => c.status === 'fail').length;
    const warned = task.validation.filter((c) => c.status === 'warn').length;
    const state = {
      ready_for_push: 'not started; waiting for you to push and confirm', verification_failed: `failed (${task.issues?.length || failed} problem(s))`,
      verification_passed: 'passed; some points need your check', completed: 'passed',
    }[task.status] || task.status;
    task.summary = [
      task.headline,
      `Changed ${files.length} file(s): ${files.join(', ')}.`,
      `Verification: ${state}${warned ? `, ${warned} warning(s)` : ''}. TaskFixer never commits or pushes.`,
    ].join('\n');
  }

  /** Marking a ticket completed needs a passed verification. */
  function complete(taskId) {
    const task = mustGet('tasks', taskId);
    if (!['verification_passed', 'fixed'].includes(task.status)) throw new Error('A ticket can be completed only after verification has passed');
    task.status = 'completed';
    task.completedAt = new Date().toISOString();
    log(task, 'You marked the ticket completed');
    return task;
  }

  function restore(taskId, { force = false } = {}) {
    const task = mustGet('tasks', taskId);
    const project = mustGet('projects', task.projectId);
    const backups = task.backups?.length ? task.backups : task.backup ? [{ ...task.backup, changes: task.changes }] : [];
    if (!backups.length) throw new Error('This task has no saved originals');
    return locked(task, () => withProject(project.id, async () => {
      const root = assertProjectRoot(project.folder, config.dataDir, config.backupDir);
      task.completedAt = null;
      const result = { restored: new Set(), removed: new Set(), conflicts: new Set() };
      // Newest first: each step puts back what that step found.
      for (const backup of [...backups].reverse()) {
        const done = restoreTaskChanges(backup.dir, root, (backup.changes || []).filter((c) => !result.conflicts.has(c.path)), { force });
        for (const key of Object.keys(result)) done[key].forEach((f) => result[key].add(f));
      }
      lastWrite.set(project.id, Date.now());
      task.restoreConflicts = [...result.conflicts];
      log(task, `Restored ${result.restored.size}, removed ${result.removed.size} file(s) created by this ticket`);
      if (result.conflicts.size) {
        log(task, `Left untouched because they were edited afterwards (by you or another ticket): ${task.restoreConflicts.join(', ')}`);
        return;
      }
      Object.assign(task, { restored: true, status: 'reverted', overlaps: [], issues: [], error: null, steps: null });
      remember(task, 'undo', 'Changes undone', []);
    }));
  }

  async function runCommand(taskId, name) {
    const task = mustGet('tasks', taskId);
    const project = mustGet('projects', task.projectId);
    if (!applied(task)) throw new Error('Run project commands after changes have been applied');
    const previous = task.status;
    return locked(task, () => withProject(project.id, async () => {
      task.status = 'in_progress';
      log(task, `Running "npm run ${name}"`);
      const result = await runScript(assertProjectRoot(project.folder, config.dataDir, config.backupDir), name);
      task.commands = [...(task.commands || []), result].slice(-12);
      const check = { name: 'Project command', status: result.ok ? 'pass' : 'fail', file: `npm run ${name}`, detail: result.ok ? '' : result.output.slice(-600) };
      task.commandChecks = [...(task.commandChecks || []).filter((c) => c.file !== check.file), check];
      task.validation = [...task.validation.filter((c) => c.file !== check.file), check];
      if (result.ok) {
        task.status = previous;
      } else {
        task.status = 'verification_failed';
        task.completedAt = null;
        task.issues = [`npm run ${name}: ${check.detail}`];
        task.error = `"npm run ${name}" failed. It may have failed before this task too — check the output.`;
      }
      summarize(task);
      log(task, `"npm run ${name}" ${result.ok ? 'passed' : 'failed'}`);
    }));
  }

  const WORKING = ['queued', 'analyzing', 'in_progress', 'pushed', 'verifying'];
  const working = (task) => busy.has(task.id) || WORKING.includes(task.status);
  const within = (child, parent) => {
    const r = path.relative(path.resolve(parent), path.resolve(child));
    return !!r && !r.startsWith('..') && !path.isAbsolute(r);
  };
  const wipe = (target) => fs.rmSync(target, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
  const originalsDir = () => path.join(config.dataDir, 'originals');

  /** The kept copies of this ticket's files, including full folder backups made by earlier versions. */
  function removeCopies(task) {
    const homes = [originalsDir(), path.join(config.dataDir, 'backups'), config.backupDir];
    for (const dir of [...(task.backups || []), task.backup].filter(Boolean).map((b) => b.dir)) {
      // Only a folder this tool made: in one of its own places and carrying its manifest.
      if (dir && homes.some((home) => within(dir, home)) && fs.existsSync(path.join(dir, 'manifest.json'))) wipe(dir);
    }
    if (fs.existsSync(originalsDir())) {
      for (const name of fs.readdirSync(originalsDir()).filter((n) => n.startsWith(`${task.id}-`))) wipe(path.join(originalsDir(), name));
    }
  }

  /** Screenshot copies saved for prnt.sc. */
  function removeSharedCopies(task) {
    const folder = path.join(config.backupDir, 'Screenshots');
    for (const file of task.savedCopies || []) if (within(file, folder)) fs.rmSync(file, { force: true });
    // Copies made before they were remembered carry the ticket's short number in their name.
    const prefix = shareName(`${task.title} ${task.id.slice(0, 4)}`);
    if (!prefix.includes(task.id.slice(0, 4)) || !fs.existsSync(folder)) return;
    for (const name of fs.readdirSync(folder).filter((n) => n.startsWith(`${prefix} `))) fs.rmSync(path.join(folder, name), { force: true });
  }

  /**
   * Removes everything this tool saved for a ticket. The project's files and the original ticket on its
   * platform are left as they are. A picture you uploaded to prnt.sc yourself stays online.
   */
  function remove(taskId) {
    const task = mustGet('tasks', taskId);
    if (working(task)) throw new Error('This ticket is still being worked on. Wait for it to finish, then delete it.');
    removeCopies(task);
    removeSharedCopies(task);
    if (/^[a-f0-9]{16}$/.test(task.readId || '')) wipe(path.join(config.dataDir, 'reads', task.readId));
    wipe(artifacts(task.id));
    store.remove('chats', task.id);
    // Last, so a delete that was interrupted can simply be pressed again.
    store.remove('tasks', task.id);
    for (const other of store.list('tasks')) {
      if (!other.overlaps?.some((o) => o.taskId === task.id)) continue;
      other.overlaps = other.overlaps.filter((o) => o.taskId !== task.id);
      store.save('tasks', other);
    }
  }

  function removeProject(projectId) {
    const mine = store.list('tasks').filter((t) => t.projectId === projectId);
    if (mine.some(working)) throw new Error('A ticket of this project is still being worked on. Wait for it to finish.');
    mine.forEach((t) => remove(t.id));
    for (const home of [config.backupDir, path.join(config.dataDir, 'backups')]) {
      const dir = path.join(home, projectId);
      if (within(dir, home)) wipe(dir);
    }
    store.remove('projects', projectId);
  }

  /** Deleting a project only puts it aside: the project, its tickets and every file stay until "Delete forever". */
  function trashProject(projectId) {
    const project = mustGet('projects', projectId);
    const mine = store.list('tasks').filter((t) => t.projectId === projectId);
    if (mine.some(working)) throw new Error('A ticket of this project is still being worked on. Wait for it to finish.');
    // Saved aside before the live record goes, so an interrupted delete loses nothing.
    for (const t of mine) { store.save('deletedTasks', t); store.remove('tasks', t.id); }
    store.save('deletedProjects', { ...project, deletedAt: new Date().toISOString() });
    store.remove('projects', projectId);
  }

  function restoreProject(projectId) {
    const { deletedAt, ...project } = mustGet('deletedProjects', projectId);
    store.save('projects', project);
    for (const t of store.list('deletedTasks').filter((x) => x.projectId === projectId)) { store.save('tasks', t); store.remove('deletedTasks', t.id); }
    store.remove('deletedProjects', projectId);
    return project;
  }

  /** Originals left behind by tickets deleted before deleting removed them. */
  function removeLeftovers() {
    if (!fs.existsSync(originalsDir()) || !fs.existsSync(path.join(config.dataDir, 'tasks'))) return;
    for (const name of fs.readdirSync(originalsDir())) {
      const owner = name.match(/^([a-f0-9]{16})-[a-f0-9]{16}$/)?.[1];
      if (owner && !store.get('tasks', owner) && !store.get('deletedTasks', owner)) wipe(path.join(originalsDir(), name));
    }
  }

  /** What a crash or restart interrupted is marked, so it can be started again. */
  /**
   * Looks after every ticket by itself. It never touches your files directly: it only reopens, re-verifies or repairs
   * tickets through the normal, checked paths. Each ticket is healed at most twice, so it can never loop forever.
   */
  function selfCheck({ now = Date.now() } = {}) {
    const notes = [];
    const auto = autonomous();
    for (const task of store.list('tasks')) {
      if (busy.has(task.id) || autoRunning.has(task.id)) continue;
      const open = (task.issues || []).length || (task.diagnosis || []).some((f) => !f.resolved) || (task.review?.notMet || []).length || (task.review?.regressions || []).length || (task.validation || []).some((c) => c.status === 'fail');
      // 1. Resolved means verified. A ticket whose own record still shows problems is reopened, with the reason.
      if (['completed', 'verification_passed'].includes(task.status) && open) {
        task.status = 'verification_failed';
        task.completedAt = null;
        task.error = 'Reopened by the self-check: this ticket was marked resolved but still has open problems.';
        log(task, task.error);
        store.save('tasks', task);
        notes.push(`Reopened “${task.title}”: it still had open problems`);
        continue;
      }
      if (!auto) continue;
      // 2. A verification that was cut off (tool closed) after you confirmed the push is simply run again.
      if (task.status === 'ready_for_push' && (task.pushedAt || task.pushConfirmedAt) && /interrupted/i.test(task.error || '') && !task.selfVerified) {
        task.selfVerified = true;
        log(task, 'Self-check: verification was interrupted, running it again');
        store.save('tasks', task);
        verify(task.id, { auto: true }).catch(() => {});
        notes.push(`Resumed verification of “${task.title}”`);
        continue;
      }
      // 3. A repair that stopped is tried again once the situation may have changed (new tool version, package installed,
      // dev server started), at most twice, and never sooner than ten minutes after it stopped.
      const stoppedAt = Date.parse(task.repairStoppedAt || 0) || 0;
      if (task.status === 'verification_failed' && task.repairStop && (task.selfHeals || 0) < 2 && now - stoppedAt > 10 * 60_000 && task.changes?.length) {
        task.selfHeals = (task.selfHeals || 0) + 1;
        log(task, `Self-check: trying the repair again (${task.selfHeals} of 2)`);
        store.save('tasks', task);
        kickRepair(task.id);
        notes.push(`Retried the repair of “${task.title}”`);
      }
    }
    return notes;
  }

  function recover() {
    for (const task of store.list('tasks').filter((t) => ['queued', 'analyzing', 'in_progress', 'pushed', 'verifying'].includes(t.status))) {
      if (['pushed', 'verifying'].includes(task.status)) {
        task.status = 'ready_for_push';
        task.error = 'Verification was interrupted. Press "Changes Pushed" again.';
      } else if (task.status === 'queued' && !task.changes?.length) {
        task.status = 'pending';
        task.error = 'The tool closed while this ticket was waiting. Press Start Fixes Now.';
      } else if (task.changes?.length && !task.pushedAt) {
        task.status = 'ready_for_push';
        task.error = 'The tool stopped while writing this change. Check the files before you push; Undo changes puts the originals back.';
      } else {
        if (task.backups?.length && !task.changes?.length) task.changes = task.backups.flatMap((b) => b.changes.map((c) => ({ ...c, reason: '', diff: '', risks: [] })));
        task.status = task.changes?.length ? 'verification_failed' : 'failed';
        task.error = 'The tool stopped while working on this task. Check your files; Undo changes puts the originals back.';
        task.issues = [task.error];
      }
      task.steps?.forEach((s) => { if (s.state === 'running') s.state = 'failed'; });
      store.save('tasks', task);
    }
  }

  return { addProject, createTask, analyze, autofix, followup, fixProblems, installDependency, installAll, autoRepair, autoNext, kickRepair, followupAndVerify, proposeCommand, runTerminal, cancelCommand, diagnoseTask, recordProblems, approve, reject, verify, complete, restore, remove, removeProject, trashProject, restoreProject, removeLeftovers, runCommand, recover, selfCheck, artifacts, log };
}
