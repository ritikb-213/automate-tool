// The only link between the TaskFixer page and the extension. No sign-in data ever passes through the page.
window.addEventListener('message', (event) => {
  const data = event.data;
  if (event.source !== window || event.origin !== window.location.origin || data?.from !== 'taskfixer-page') return;
  const answer = (body) => window.postMessage({ from: 'taskfixer-extension', id: data.id, ...body }, window.location.origin);
  if (data.type === 'ping') { answer({ status: 'ready' }); return; }
  if (data.type !== 'connect') return;
  chrome.runtime.sendMessage({ code: data.code, openLogin: !!data.openLogin }, (result) => {
    answer(result || { status: 'failed', message: 'The extension did not answer. Reload this page and try again.' });
  });
});
