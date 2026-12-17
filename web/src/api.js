import { useCallback, useEffect, useState } from 'react';

export async function api(path, body) {
  const res = await fetch(`/api${path}`, body === undefined ? {} : {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-taskfixer': '1' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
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
