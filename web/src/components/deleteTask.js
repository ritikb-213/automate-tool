import { api } from '../api.js';

/** What will happen, said before anything is deleted. */
export function deleteWarning(tasks) {
  const what = tasks.length === 1 ? `Delete “${tasks[0].title}”?` : `Delete ${tasks.length} tasks?`;
  const changed = tasks.some((t) => (t.hasChanges ?? t.changes?.length) && !t.restored);
  return [
    what,
    'Everything TaskFixer saved for it is removed: chat, report, screenshots and kept originals. This cannot be undone.',
    'Your project files and the original ticket are not changed.',
    changed ? 'The code changes stay in your project, and “Undo changes” will no longer be possible here. To remove the changes first, press Cancel and use “Undo changes”.' : '',
  ].filter(Boolean).join('\n\n');
}

export async function deleteTasks(ids) {
  for (const id of ids) {
    await api(`/tasks/${id}/delete`, { approved: true });
    forget(id);
  }
}

/** Questions asked on the chat pages are kept in this browser; they go with what they were about. */
export function forget(id) {
  try { localStorage.removeItem(`chat:${id}`); } catch { /* private browsing */ }
}
