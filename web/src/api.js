import { useCallback, useEffect, useState } from 'react';

const localHosts = ['localhost', '127.0.0.1'];
export const isHostedApp = () => !localHosts.includes(window.location.hostname);
const companionBase = (import.meta.env.VITE_TASKFIXER_COMPANION_URL || 'http://127.0.0.1:4317').replace(/\/$/, '');
const tokenKey = 'taskfixer-companion-token';

export const getCompanionToken = () => window.localStorage.getItem(tokenKey) || '';
export const setCompanionToken = (token) => window.localStorage.setItem(tokenKey, token);
export const clearCompanionToken = () => window.localStorage.removeItem(tokenKey);

export async function apiFetch(path, options = {}) {
  const hosted = isHostedApp();
  const token = getCompanionToken();
  if (hosted && !token && !path.endsWith('/companion/pair')) {
    throw new Error('Connect this browser to the TaskFixer app running on your computer.');
  }
  const headers = new Headers(options.headers || {});
  headers.set('x-taskfixer', '1');
  if (hosted && token) headers.set('authorization', `Bearer ${token}`);
  const url = `${hosted ? companionBase : ''}${path}`;
  return fetch(url, { ...options, headers, mode: hosted ? 'cors' : 'same-origin' });
}

export async function api(path, body) {
  const res = await apiFetch(`/api${path}`, body === undefined ? {} : {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

export async function pairWithCompanion(code) {
  const res = await apiFetch('/api/companion/pair', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Pairing failed (${res.status})`);
  setCompanionToken(data.token);
  return data;
}

export async function unpairCompanion() {
  try {
    await api('/companion/unpair', {});
  } finally {
    clearCompanionToken();
  }
}

export async function fetchAsset(path) {
  const res = await apiFetch(path);
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || `Could not load file (${res.status})`);
  }
  return URL.createObjectURL(await res.blob());
}

/** Loads a GET endpoint and optionally refreshes it on an interval. */
export function useApi(path, interval) {
  const [state, setState] = useState({ data: null, error: null });
  const reload = useCallback(
    () => (path ? api(path).then((data) => setState({ data, error: null })).catch((e) => setState((s) => ({ ...s, error: e.message }))) : Promise.resolve()),
    [path],
  );
  useEffect(() => {
    setState({ data: null, error: null });
    reload();
  }, [reload]);
  useEffect(() => {
    if (!interval) return undefined;
    const timer = setInterval(reload, interval);
    return () => clearInterval(timer);
  }, [reload, interval]);
  return { ...state, reload };
}

export const readFile = (file, kind) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ name: file.name, kind, base64: reader.result.split(',')[1] });
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
