import { api } from './api.js';

// Online the server cannot start programs here, so VS Code is opened by a link from this browser.
// A web page is never told where a folder is: the person pastes the path once.
const key = (projectId) => `taskfixer-path-${projectId}`;
export const folderPath = (projectId) => window.localStorage.getItem(key(projectId)) || '';
export const keepFolderPath = (projectId, value) => window.localStorage.setItem(key(projectId), value);
export const editorLink = (value) => `vscode://file/${encodeURI(value.trim().replace(/^"|"$/g, '').replace(/\\/g, '/'))}`;

/** `ask`: a button was pressed, so it is fine to ask for the path. Choosing a project in a list never asks. */
export async function openInEditor(projectId, hosted, { ask = false } = {}) {
  if (!(hosted ?? (await api('/state')).hosted)) { await api(`/projects/${projectId}/open`, {}); return; }
  let value = folderPath(projectId);
  if (!value && ask) {
    value = (window.prompt('To open VS Code, paste this project’s folder path once.\nIn File Explorer, open the folder, click the address bar and copy it.') || '').trim();
    if (value) keepFolderPath(projectId, value);
  }
  if (value) window.location.assign(editorLink(value));
}
