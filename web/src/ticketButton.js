// The "Send to TaskFixer" bookmark: it runs on the person's own OpusMaker page, where they are already signed in, and
// passes only the ticket text shown there. No password or cookie is read. The text travels after the # of the address,
// which a browser never sends to a server, and nothing is added until the person presses the button in TaskFixer.
const KEY = 'taskfixer-import';

export function bookmarklet(origin) {
  const code = `(()=>{if(!/(^|\\.)opusmarker\\.com$/.test(location.hostname))return alert('Open your OpusMaker Tasks page first, then click this.');
const t=[...document.querySelectorAll('tr a [class*="table-task-title"]')].slice(0,50).map(s=>{const a=s.closest('a'),c=a.closest('td'),p=c&&[...c.querySelectorAll('a')].find(x=>x!==a);return{title:s.textContent.trim(),description:[...a.children].filter(x=>x!==s).map(x=>x.textContent.trim()).join('\\n'),project:p?p.textContent.trim():'',url:a.href}});
if(!t.length)return alert('No tickets found on this page. Open Tasks in OpusMaker and click again.');
window.open(${JSON.stringify(`${origin}/#import=`)}+encodeURIComponent(JSON.stringify(t)),'_blank')})()`;
  return `javascript:${encodeURIComponent(code)}`;
}

/** Keeps the tickets through a TaskFixer sign-in and takes them out of the address bar. */
export function keepImport() {
  const found = window.location.hash.match(/^#import=(.*)$/s);
  if (!found) return;
  try { window.sessionStorage.setItem(KEY, decodeURIComponent(found[1])); } catch { /* a damaged address: nothing to keep */ }
  window.history.replaceState(null, '', `${window.location.pathname}#/import`);
}

export function readImport() {
  try {
    const list = JSON.parse(window.sessionStorage.getItem(KEY) || '[]');
    const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
    return list.slice(0, 50)
      .map((t) => ({ title: text(t?.title, 200), description: text(t?.description, 5000), project: text(t?.project, 200), url: /^https:\/\/([\w-]+\.)*opusmarker\.com\//.test(t?.url) ? text(t.url, 500) : '' }))
      .filter((t) => t.title);
  } catch { return []; }
}

export const hasImport = () => readImport().length > 0;
export const clearImport = () => window.sessionStorage.removeItem(KEY);
