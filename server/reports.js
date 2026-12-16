import fs from 'node:fs';
import path from 'node:path';
import { platformName } from './platforms/platforms.js';

const LIGHTSHOT = ['prnt.sc', 'www.prnt.sc', 'prntscr.com', 'image.prntscr.com'];

export function checkSharedLink(url) {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || !LIGHTSHOT.includes(parsed.hostname) || parsed.pathname.length < 2) throw new Error('Paste a Lightshot link (https://prnt.sc/…)');
  return parsed.href;
}

/** Puts a copy of one screenshot where you can find it and drag it onto prnt.sc. */
export const shareName = (title) => title.replace(/[^\p{L}\p{N} _-]+/gu, '').trim().slice(0, 40) || 'screenshot';

export function saveForSharing(file, folder, title) {
  const name = `${shareName(title)} ${path.basename(file)}`;
  fs.mkdirSync(folder, { recursive: true });
  fs.copyFileSync(file, path.join(folder, name));
  return path.join(folder, name);
}

export const STATUS_LABELS = {
  pending: 'Pending', queued: 'Waiting its turn', analyzing: 'Analyzing', verified: 'Issue Verified', awaiting_approval: 'Waiting for Approval',
  in_progress: 'Changes in Progress', ready_for_push: 'Ready for Push', pushed: 'Changes Pushed', verifying: 'Verification Running',
  verification_passed: 'Verification Passed', verification_failed: 'Verification Failed', completed: 'Completed',
  fixed: 'Fixed', failed: 'Stopped', reverted: 'Reverted',
};

/** What is still left to do on a ticket. */
export function pendingWork(task) {
  const by = {
    pending: task.questions?.length ? 'Answer Claude’s questions' : 'Not started', queued: 'Waiting for a free place', analyzing: 'Being analyzed', in_progress: 'Being changed',
    awaiting_approval: 'Your approval of the proposed change', ready_for_push: 'Push the changes, then press Changes Pushed', pushed: 'Verification', verifying: 'Verification',
    verification_failed: 'Fix the problems and verify again', verification_passed: `Check by hand: ${(task.review?.unconfirmed || []).join('; ') || 'the result'}, then mark completed`,
    fixed: 'Mark completed', verified: 'No code change made', failed: task.error || 'Start again', reverted: 'Changes were undone', completed: 'Nothing',
  };
  return by[task.status] || '';
}

/** One page for a project: every ticket, where it stands and what is left. */
export function projectReport(project, tasks) {
  const cell = (v) => String(v || '-').replace(/\|/g, '/').replace(/\s+/g, ' ');
  const done = tasks.filter((t) => t.status === 'completed').length;
  return [
    `# Project report: ${project.name}`, '',
    `${tasks.length} ticket(s), ${done} completed, ${tasks.length - done} not completed.`, '',
    '| Ticket | Platform | Status | Files changed | Pending |', '| --- | --- | --- | --- | --- |',
    ...tasks.map((t) => `| ${[t.title, platformName(t.platform) || 'By hand', STATUS_LABELS[t.status], (t.changes || []).map((c) => c.path).join(', '), pendingWork(t)].map(cell).join(' | ')} |`),
    '',
    ...tasks.filter((t) => t.issues?.length).flatMap((t) => [`## Open problems: ${t.title}`, '', ...t.issues.map((i) => `- ${i}`), '']),
  ].join('\n');
}

const section = (title, body) => `## ${title}\n\n${body || '_Not available_'}\n`;
const bullets = (items) => (items || []).map((i) => `- ${i}`).join('\n');

export function reportMarkdown(task, project) {
  const f = task.finding || {};
  const rows = [
    ['Platform', platformName(task.platform) || 'Added by hand'], ['Ticket ID', task.externalId], ['Ticket link', task.taskUrl], ['Task created', task.taskCreatedAt || task.createdAt.slice(0, 10)],
    ['Category', f.category && `${f.category[0].toUpperCase()}${f.category.slice(1)} issue`], ['Website', task.pageUrls.join(', ')], ['Affected section', f.affectedSection],
    ['Completion date', task.completedAt?.slice(0, 10)], ['Final status', STATUS_LABELS[task.status] || task.status],
  ];
  return [
    `# ${task.title}`, `Project: ${project.name}`, '',
    '| Field | Value |', '| --- | --- |', ...rows.map(([k, v]) => `| ${k} | ${String(v || '-').replace(/\|/g, '/')} |`), '',
    section('Original issue', task.description),
    section("Claude's analysis", [f.problem, f.cause && `Cause: ${f.cause}`, f.evidence && `Evidence: ${f.evidence}`].filter(Boolean).join('\n\n')),
    section('Files modified', bullets((task.changes || []).map((c) => c.path))),
    section('Changes implemented', bullets((task.changes || []).map((c) => `${c.path}: ${c.reason}`))),
    section('Verification', bullets([...(task.validation || []).map((v) => `${v.status.toUpperCase()} ${v.name} (${v.file}) ${v.detail || ''}`), ...(task.review?.met || []).map((m) => `MET ${m}`), ...(task.review?.notMet || []).map((m) => `NOT MET ${m}`), ...(task.review?.regressions || []).map((m) => `BROKE ${m}`), ...(task.review?.unconfirmed || []).map((m) => `CHECK BY HAND ${m}`)])),
    section('Work completed', bullets((task.history || []).map((h) => `${h.at.slice(0, 16).replace('T', ' ')} ${h.kind}: ${h.summary}${h.files?.length ? ` (${h.files.join(', ')})` : ''}`))),
    section('Errors and unresolved issues', bullets([...(task.issues || []), ...(task.unread || []).map((u) => `Screenshot not read: ${u.url} (${u.reason})`), ...(task.error && !task.issues?.length ? [task.error] : [])])),
    section('Pending tasks', pendingWork(task)),
    section('Completion summary', task.summary),
    section('Screenshot links', bullets((task.shared || []).map((s) => `${s.url} (${s.at.slice(0, 10)})`))),
    `Before and After screenshots are kept in the app (${(task.before || []).length} before, ${(task.after || []).length} after).`,
  ].join('\n');
}
