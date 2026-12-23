import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';
import { redact } from '../safety/protected.js';
import { KEEP_SESSION, openNormalWindow } from './normalWindow.js';
import { collectScreenshots } from './screenshots.js';

export const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'mobile', width: 390, height: 844 },
];
const LIVE = { desktop: { width: 1280, height: 800 }, tablet: { width: 768, height: 1024 }, mobile: { width: 390, height: 780 } };

export function assertWebUrl(url) {
  const parsed = new URL(url);
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error(`Only http/https links are opened: ${url}`);
  return parsed.href;
}

/** "example.com" typed in an address box means https://example.com; local addresses use http. */
export function typedUrl(value) {
  const text = String(value || '').trim();
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) return assertWebUrl(text);
  const local = /^(localhost|127\.|10\.|192\.168\.|[^/]*\.(local|test|localhost)([:/]|$))/i.test(text);
  return assertWebUrl(`${local ? 'http' : 'https'}://${text}`);
}

/** Browsers that are open with nothing to do, on a server. */
const parked = new Set();

/**
 * One private browser profile, shared by the screen shown inside the app and by the automatic
 * screenshots, so a site you sign in to inside the app stays signed in for inspection.
 */
export function createBrowser(dataDir, { profileName = 'browser-profile', headless = true, executablePath = process.env.TASKFIXER_CHROMIUM, signIn, remoteSignIn = false } = {}) {
  const profile = path.join(dataDir, profileName);
  let opening = null;
  // On a server each open browser holds a few hundred MB, so one that is not in use is closed. Its sign-in stays on disk.
  const frees = remoteSignIn || process.env.HOST === '0.0.0.0';
  let idleTimer = null;
  // A profile you sign in to in a normal window is read back with the same browser program, which
  // needs these settings to open the sign-in saved there.
  const launch = () => chromium.launchPersistentContext(profile, {
    headless, acceptDownloads: false, viewport: LIVE.desktop,
    ...(signIn?.channel ? { channel: signIn.channel } : { executablePath: signIn?.executablePath || executablePath }),
    ...(signIn ? { args: [KEEP_SESSION], ignoreDefaultArgs: ['--use-mock-keychain', '--password-store=basic'] } : {}),
    // A container runs as root, which Chromium refuses without these.
    ...(!signIn && process.env.HOST === '0.0.0.0' ? { args: ['--no-sandbox', '--disable-dev-shm-usage'] } : {}),
  });
  // On a server the browser and its profile are lost on every restart, so the sign-in is kept in a file next to the
  // profile: cookies, and the local storage some sites keep their sign-in in. Cookies with no expiry date get a long life.
  const cookieFile = `${profile}.cookies.json`;
  const KEEP_DAYS = 30;
  const logAuth = (msg) => console.log(`[browser:${profileName}] ${msg}`);
  const safeUrl = (u) => { try { const parsed = new URL(u); return `${parsed.origin}${parsed.pathname}`; } catch { return String(u || '').split('?')[0]; } };
  const restoreCookies = async (context) => {
    if (!remoteSignIn) return;
    let saved;
    try { saved = JSON.parse(fs.readFileSync(cookieFile, 'utf8')); } catch { logAuth('no saved session file yet'); return; }
    try {
      // Files written by earlier versions hold just the list of cookies.
      const { cookies = [], origins = [] } = Array.isArray(saved) ? { cookies: saved } : saved;
      const horizon = Math.floor(Date.now() / 1000) + KEEP_DAYS * 86400;
      const fresh = cookies.filter((c) => c.expires === -1 || c.expires > Date.now() / 1000).map((c) => ({ ...c, expires: c.expires === -1 ? horizon : c.expires }));
      if (fresh.length) await context.addCookies(fresh);
      for (const { origin, localStorage: items } of origins) {
        // Local storage can only be written from a page of that site. An empty stand-in page is used, so nothing is requested from it.
        const page = await context.newPage();
        try {
          await page.route('**/*', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title></title>' }));
          await page.goto(`${origin}/`);
          await page.evaluate((list) => { for (const { name, value } of list) if (localStorage.getItem(name) === null) localStorage.setItem(name, value); }, items);
        } catch { /* one site failing must not stop the others */ } finally { await page.close().catch(() => {}); }
      }
      logAuth(`restored session (${fresh.length} cookies, ${origins.length} origins)`);
    } catch (err) { logAuth(`failed to restore session: ${err.message}`); /* a damaged file: the person signs in again */ }
  };
  const saveCookies = async () => {
    if (!remoteSignIn || !opening) return;
    try {
      const context = await opening;
      const state = await context.storageState();
      if (!state.cookies.length && !state.origins.length) return;
      fs.mkdirSync(path.dirname(cookieFile), { recursive: true });
      fs.writeFileSync(cookieFile, JSON.stringify(state), { mode: 0o600 });
      logAuth(`saved session (${state.cookies.length} cookies, ${state.origins.length} origins)`);
    } catch { /* the browser is closing */ }
  };
  const cookieTimer = remoteSignIn ? setInterval(saveCookies, 30_000) : null;
  cookieTimer?.unref();
  const getContext = () => {
    // Opening one browser closes the others that are only waiting.
    if (!opening) for (const other of [...parked]) if (other !== release) { parked.delete(other); other(); }
    opening ??= launch().then(async (context) => {
      await restoreCookies(context);
      context.on('close', () => { opening = null; live.reset(); });
      return context;
    }).catch((err) => { opening = null; throw err; });
    return opening;
  };
  // Several tickets can read pages at the same time. Signing in and signing out need the profile to
  // themselves, so they wait for those reads, and new reads wait for them.
  let gate = Promise.resolve();
  const reading = new Set();
  const release = () => exclusive(async () => {
    if (!opening) return;
    await saveCookies();
    const context = await opening.catch(() => null);
    opening = null;
    await context?.close().catch(() => {});
  }, { closing: true });
  let queued = 0;
  const busy = () => { clearTimeout(idleTimer); parked.delete(release); };
  const rest = () => {
    if (!frees || !opening || reading.size || queued) return;
    parked.add(release);
    idleTimer = setTimeout(() => { parked.delete(release); release(); }, Number(process.env.BROWSER_IDLE_MS) || 20_000);
    idleTimer.unref?.();
  };
  const shared = async (fn) => {
    busy();
    let turn;
    do { turn = gate; await turn; } while (turn !== gate);
    const job = fn();
    const tracked = job.catch(() => {});
    reading.add(tracked);
    tracked.then(() => { reading.delete(tracked); rest(); });
    return job;
  };
  const exclusive = (fn, { closing = false } = {}) => {
    if (!closing) { busy(); queued += 1; }
    const job = gate.then(async () => { await Promise.all(reading); return fn(); });
    gate = job.catch(() => {}).then(() => { if (!closing) { queued -= 1; rest(); } });
    return job;
  };
  const withPages = (fn) => shared(async () => {
    const context = await getContext();
    const pages = [];
    try {
      return await fn(context, async () => { const page = await context.newPage(); pages.push(page); return page; });
    } finally {
      await Promise.all(pages.map((p) => p.close().catch(() => {})));
      await saveCookies();
    }
  });

  async function goto(page, url, { quick = false } = {}) {
    // A sign-in check waits for the initial load and any quick client-side auth redirect, without scrolling or animations.
    if (quick) {
      const first = await page.goto(assertWebUrl(url), { waitUntil: 'domcontentloaded', timeout: 30_000 });
      await page.waitForLoadState('networkidle', { timeout: 6_000 }).catch(() => {});
      // Give SPAs like Asana / OpusMaker a brief window if an auth redirect just started.
      const before = page.url();
      if (/\/(log-?in|sign-?in|sso|auth|oauth|callback)(\/|\.|$)/i.test(before) || before.includes('accounts.google.com')) {
        await page.waitForURL((u) => !/\/(log-?in|sign-?in|sso|auth|oauth|callback)(\/|\.|$)/i.test(u.pathname) && u.hostname !== 'accounts.google.com', { timeout: 5_000 }).catch(() => {});
        await page.waitForLoadState('networkidle', { timeout: 3_000 }).catch(() => {});
      }
      logAuth(`quick nav ${safeUrl(url)} -> ${safeUrl(page.url())}`);
      return first;
    }
    const response = await page.goto(assertWebUrl(url), { waitUntil: 'load', timeout: 45_000 });
    await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => {});
    // Scroll through once so lazy images load and scroll-triggered animations play. The jumps are
    // instant because sites with smooth scrolling would otherwise never get past the first screen.
    await page.evaluate(async () => {
      const jump = (top) => window.scrollTo({ top, behavior: 'instant' });
      const step = Math.round(window.innerHeight / 2);
      for (let y = 0; y < Math.min(document.documentElement.scrollHeight, 30000); y += step) {
        jump(y);
        await new Promise((r) => setTimeout(r, 120));
      }
      jump(0);
    });
    // Time for counters and fades started by the scroll to finish.
    await page.waitForTimeout(2000);
    return response;
  }

  const readPage = async (page) => {
    const info = await page.evaluate(() => ({
      title: document.title,
      text: document.body?.innerText || '',
      // Some login pages ask for an email first, so the address is checked as well as the password box.
      hasPasswordBox: [...document.querySelectorAll('input[type=password]')].some((el) => { const r = el.getBoundingClientRect(); const st = getComputedStyle(el); return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none'; }),
      googleLogin: location.hostname === 'accounts.google.com',
      needsSignIn: [...document.querySelectorAll('input[type=password]')].some((el) => { const r = el.getBoundingClientRect(); const st = getComputedStyle(el); return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none'; }) || /\/(log-?in|sign-?in|sso)(\/|\.|$)/i.test(location.pathname) || location.hostname === 'accounts.google.com',
      links: [...document.querySelectorAll('a[href]')].map((a) => ({ href: a.href, text: a.innerText.trim().slice(0, 120) })),
    }));
    // Says why a page was taken for a login page, so a wrong guess can be seen instead of guessed at.
    const signInWhy = !info.needsSignIn ? '' : info.hasPasswordBox ? 'a visible password box' : info.googleLogin ? 'a Google sign-in page' : 'a sign-in address';
    return { ...info, signInWhy, url: page.url(), text: redact(info.text).slice(0, 60_000), links: info.links.filter((l) => /^https?:/.test(l.href)).slice(0, 300) };
  };

  const live = createLiveView(getContext, readPage);

  return {
    live,

    /** Reads a page in a background tab. Nothing is clicked or typed. */
    readUrl(url, options) {
      return withPages(async (context, newPage) => {
        const page = await newPage();
        await goto(page, url, options);
        return readPage(page);
      });
    },

    readTaskPage(url, outDir) {
      return withPages(async (context, newPage) => {
        fs.mkdirSync(outDir, { recursive: true });
        const page = await newPage();
        const response = await goto(page, url);
        const info = await readPage(page);
        if (response && response.status() >= 400) throw new Error(`The task page returned HTTP ${response.status()}`);
        // The page is photographed first: reading the screenshots must not change what it shows.
        const screenshot = path.join(outDir, 'task-page.png');
        await page.screenshot({ path: screenshot, fullPage: true, mask: [page.locator('input[type=password]')] });
        const { screenshots, unread } = info.needsSignIn ? { screenshots: [], unread: [] } : await collectScreenshots(context, page, url, outDir, newPage);
        return { ...info, links: info.links.slice(0, 100), images: screenshots.map((s) => s.file), screenshots, unread, screenshot };
      });
    },

    capture(urls, outDir, label, selector) {
      return withPages(async (context, newPage) => {
        fs.mkdirSync(outDir, { recursive: true });
        // The three screen sizes are photographed side by side, which takes a third of the time.
        const one = async (index, url, viewport) => {
          const page = await newPage();
          const consoleErrors = [];
          page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(redact(m.text()).slice(0, 500)); });
          page.on('pageerror', (e) => consoleErrors.push(redact(e.message).slice(0, 500)));
          const shot = { url, viewport: viewport.name, file: null, section: null, consoleErrors, overlay: '', culprits: [], overlaps: [], clipped: [], overflow: false, brokenImages: [], error: null };
          try {
            await page.setViewportSize(viewport);
            const response = await goto(page, url);
            if (response && response.status() >= 400) shot.error = `HTTP ${response.status()}`;
            // A dev server shows build errors on top of the page. Its text says what is really wrong.
            if (consoleErrors.length || shot.error) await page.waitForSelector('vite-error-overlay, #webpack-dev-server-client-overlay', { state: 'attached', timeout: 1200 }).catch(() => {});
            shot.overlay = redact(await page.evaluate(() => {
              const words = (nodes) => [...nodes].filter((n) => !['STYLE', 'SCRIPT'].includes(n.tagName)).map((n) => n.textContent || '').join(' ').replace(/\s+/g, ' ').trim();
              const vite = document.querySelector('vite-error-overlay')?.shadowRoot;
              if (vite) return words(vite.querySelector('.window') ? [vite.querySelector('.window')] : vite.children).slice(0, 1500);
              const wds = document.querySelector('#webpack-dev-server-client-overlay');
              try { if (wds?.contentDocument?.body) return words([wds.contentDocument.body]).slice(0, 1500); } catch { /* another site */ }
              const next = document.querySelector('nextjs-portal')?.shadowRoot;
              return next ? words(next.children).slice(0, 1500) : '';
            }).catch(() => ''));
            shot.overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
            // What exactly breaks the layout: the elements that stick out, text that overlaps, text that is cut off.
            Object.assign(shot, await page.evaluate(() => {
              const name = (el) => {
                const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((c) => `.${c}`).join('') : '';
                return `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${cls}`;
              };
              const width = window.innerWidth;
              const all = [...document.body.querySelectorAll('*')].slice(0, 1500).filter((el) => {
                const s = getComputedStyle(el);
                return s.display !== 'none' && s.visibility !== 'hidden' && el.getClientRects().length;
              });
              const culprits = [];
              if (document.documentElement.scrollWidth > width + 1) {
                for (const el of all) {
                  const r = el.getBoundingClientRect();
                  if (r.width && (r.right > width + 1 || r.left < -1) && !el.closest('[style*="overflow"], .slick-list, .swiper')) {
                    const parentOut = el.parentElement && el.parentElement.getBoundingClientRect().right > width + 1;
                    if (!parentOut) culprits.push(`${name(el)} (${Math.round(r.left)}px to ${Math.round(r.right)}px on a ${width}px screen)`);
                  }
                  if (culprits.length >= 5) break;
                }
              }
              const leaves = all.filter((el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && !['SCRIPT', 'STYLE', 'OPTION'].includes(el.tagName)).slice(0, 250);
              const overlaps = [];
              for (let i = 0; i < leaves.length && overlaps.length < 3; i += 1) {
                const a = leaves[i].getBoundingClientRect();
                for (let j = i + 1; j < leaves.length && overlaps.length < 3; j += 1) {
                  if (leaves[i].contains(leaves[j]) || leaves[j].contains(leaves[i])) continue;
                  const b = leaves[j].getBoundingClientRect();
                  const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
                  const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
                  if (w > 8 && h > 8 && (w * h) / Math.min(a.width * a.height, b.width * b.height) > 0.3) overlaps.push(`${name(leaves[i])} over ${name(leaves[j])}`);
                }
              }
              const clipped = leaves.filter((el) => {
                const s = getComputedStyle(el);
                return ['hidden', 'clip'].includes(s.overflowX) && s.textOverflow !== 'ellipsis' && el.scrollWidth > el.clientWidth + 2 && el.clientWidth > 0;
              }).slice(0, 3).map(name);
              return { culprits, overlaps, clipped };
            }).catch(() => ({ culprits: [], overlaps: [], clipped: [] })));
            shot.brokenImages = await page.evaluate(() => [...document.images].filter((i) => i.getAttribute('src') && i.complete && !i.naturalWidth).map((i) => i.src.slice(0, 200)).slice(0, 10));
            shot.file = path.join(outDir, `${label}-${index + 1}-${viewport.name}.png`);
            const options = { mask: [page.locator('input[type=password]')], animations: 'disabled' };
            await page.screenshot({ ...options, path: shot.file, fullPage: true });
            if (selector) {
              // The affected block on its own. A selector that matches nothing is simply skipped.
              const section = path.join(outDir, `${label}-${index + 1}-${viewport.name}-section.png`);
              await page.locator(selector).first().screenshot({ ...options, path: section, timeout: 3000 })
                .then(() => { shot.section = section; }).catch(() => {});
            }
          } catch (err) {
            shot.error = err.message.split('\n')[0];
            shot.file = null;
          }
          await page.close();
          return shot;
        };
        const shots = [];
        for (const [index, url] of urls.entries()) {
          shots.push(...await Promise.all(VIEWPORTS.map((viewport) => one(index, url, viewport))));
        }
        return shots;
      });
    },

    /** Opens the website's real sign-in page in a normal window; resolves when you close it. */
    /** Lets a platform reader walk through several pages of the signed-in site, then closes them. */
    visit: (fn) => withPages((context, newPage) => fn(newPage)),
    /** Lets a platform reader walk through several pages of the signed-in site, then closes them. */
    visit: (fn) => withPages((context, newPage) => fn(newPage)),
    openSignIn(url, signal, onOpen, { sessionUrl = '', every = 2_000 } = {}) {
      const target = assertWebUrl(url);
      if (remoteSignIn) {
        // On a server there is no window to open: the login page is shown on the app's own browser screen,
        // and this waits until "I've signed in" (or the time limit) ends it. The same profile keeps the sign-in.
        return exclusive(async () => {
          logAuth(`opening remote sign-in screen: ${safeUrl(target)}`);
          onOpen?.();
          await live.open(target);
          // While the screen is open: leave Google's page (it refuses this browser), and finish as soon as the site
          // says the person is signed in. Without a session address, "I've signed in" ends it.
          let google = false;
          const pause = () => new Promise((resolve) => {
            const done = () => { clearTimeout(timer); signal.removeEventListener('abort', done); resolve(); };
            const timer = setTimeout(done, every);
            signal.addEventListener('abort', done);
          });
          while (!signal.aborted) {
            await pause();
            if (signal.aborted) break;
            try {
              if (/^https:\/\/accounts\.google\.com\//.test((await live.info()).url || '')) {
                google = true;
                logAuth('Google refuses sign-in in a server browser: returning to the login page');
                await live.leave(target);
              } else if (sessionUrl) {
                const res = await (await getContext()).request.get(sessionUrl, { timeout: 10_000 });
                const body = res.ok() ? await res.json() : null;
                if (body?.user || body?.session) { logAuth('signed in: closing the screen'); break; }
              }
            } catch { /* the page is between two addresses: look again */ }
          }
          // Let any in-flight redirect or cookie write finish before persisting session state.
          await live.settle?.().catch(() => {});
          await saveCookies();
          return { google };
        });
      }
      return exclusive(async () => {
        if (!signIn) throw new Error('Install Google Chrome or Microsoft Edge, then try again.');
        // Only one program can use a profile at a time.
        if (opening) await (await opening).close();
        fs.mkdirSync(profile, { recursive: true });
        logAuth(`opening local sign-in window (${signIn.channel || 'browser'}): ${safeUrl(target)}`);
        onOpen?.();
        await (signIn.open || openNormalWindow)({ executablePath: signIn.executablePath, dir: profile, url: target, signal });
        // Give Chrome a brief moment to flush SQLite cookie DB and release profile lock on exit.
        await new Promise((r) => setTimeout(r, 400));
      });
    },

    /** Signs this browser out of every site by deleting its stored profile. */
    forget() {
      return exclusive(async () => {
        if (opening) await (await opening).close().catch(() => {});
        fs.rmSync(profile, { recursive: true, force: true });
        fs.rmSync(cookieFile, { force: true });
      });
    },

    saveCookies,

    /** Asks the site itself whether this browser is signed in: 'signed_in', 'signed_out', or 'unknown'. */
    sessionState(url) {
      return withPages(async (context) => {
        try {
          const res = await context.request.get(url, { timeout: 30_000, maxRedirects: 2 });
          const status = res.status();
          // Only 401 means signed out. A 403 can be bot protection, so the page itself is checked instead.
          if (status === 401) {
            logAuth(`session check ${safeUrl(url)} -> HTTP ${status} (signed_out)`);
            return 'signed_out';
          }
          if (status !== 200 || !/json/.test(res.headers()['content-type'] || '')) {
            logAuth(`session check ${safeUrl(url)} -> HTTP ${status} (unknown)`);
            return 'unknown';
          }
          const body = await res.json();
          if (body === null) {
            logAuth(`session check ${safeUrl(url)} -> null (signed_out)`);
            return 'signed_out';
          }
          const signedIn = !!(body.user || body.session || body.authenticated === true || body.data?.user || body.data?.session);
          const result = signedIn ? 'signed_in' : 'unknown';
          logAuth(`session check ${safeUrl(url)} -> ${result}`);
          return result;
        } catch (err) {
          logAuth(`session check ${safeUrl(url)} error: ${err.message}`);
          return 'unknown';
        }
      });
    },

    /** Whether a browser is open right now. */
    isOpen: () => !!opening,
    async close() {
      busy();
      clearInterval(cookieTimer);
      await saveCookies();
      if (opening) await (await opening).close().catch(() => {});
    },
  };
}

/** The browser screen shown inside the app: pictures go to the page, your clicks and keys come back. */
function createLiveView(getContext, readPage) {
  const listeners = new Set();
  let page = null;
  let cast = null;
  let frame = null;
  let size = 'desktop';

  const send = (data) => listeners.forEach((fn) => fn(data));
  const info = async () => ({ open: !!page, url: page?.url() || '', title: page ? await page.title().catch(() => '') : '', size, ...LIVE[size] });
  const announce = async () => send({ type: 'info', ...(await info()) });

  async function stream(target) {
    await cast?.detach().catch(() => {});
    cast = await target.context().newCDPSession(target);
    const session = cast;
    session.on('Page.screencastFrame', ({ data, sessionId }) => {
      frame = data;
      send({ type: 'frame', data });
      session.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
    });
    await session.send('Page.startScreencast', { format: 'jpeg', quality: 70, maxWidth: LIVE[size].width, maxHeight: LIVE[size].height });
    frame = (await target.screenshot({ type: 'jpeg', quality: 70 })).toString('base64');
    send({ type: 'frame', data: frame });
  }

  async function attach(target) {
    page = target;
    target.on('dialog', (d) => d.dismiss().catch(() => {}));
    target.on('framenavigated', (f) => { if (f === target.mainFrame() && page === target) announce(); });
    target.on('load', () => { if (page === target) announce(); });
    // Sign-in popups appear on the same screen, then the screen returns to the page that opened them.
    target.on('popup', async (popup) => {
      popup.on('close', () => { page = target; stream(target).then(announce).catch(() => {}); });
      await attach(popup);
    });
    await target.setViewportSize(LIVE[size]);
    await stream(target);
    await announce();
  }

  const current = () => {
    if (!page) throw new Error('Open a website first');
    return page;
  };

  return {
    info,
    reset() { page = null; cast = null; frame = null; send({ type: 'info', open: false, url: '', title: '', size, ...LIVE[size] }); },
    async settle() {
      if (!page) return;
      await page.waitForLoadState('domcontentloaded', { timeout: 4_000 }).catch(() => {});
      await page.waitForLoadState('networkidle', { timeout: 4_000 }).catch(() => {});
    },
    subscribe(fn) {
      listeners.add(fn);
      info().then((i) => { fn({ type: 'info', ...i }); if (frame) fn({ type: 'frame', data: frame }); });
      return () => listeners.delete(fn);
    },
    async open(url) {
      const target = assertWebUrl(url);
      if (!page) await attach(await (await getContext()).newPage());
      await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 45_000 });
      return info();
    },
    /** Goes back to an address. A pop-up window is simply closed. */
    async leave(url) {
      const shown = current();
      if (await shown.opener()) await shown.close();
      else await shown.goto(assertWebUrl(url), { waitUntil: 'domcontentloaded', timeout: 45_000 });
    },
    async navigate(action) {
      const run = { back: () => current().goBack(), forward: () => current().goForward(), reload: () => current().reload() }[action];
      if (!run) throw new Error('Unknown navigation');
      await run();
      return info();
    },
    async resize(name) {
      if (!LIVE[name]) throw new Error('Unknown screen size');
      size = name;
      if (page) {
        await page.setViewportSize(LIVE[size]);
        await stream(page);
      }
      await announce();
    },
    /** Only ever driven by your mouse and keyboard. Claude has no way to call this. */
    async input({ type, x, y, dx, dy, key, text }) {
      const target = current();
      if (type === 'click') await target.mouse.click(Number(x), Number(y));
      else if (type === 'scroll') {
        await target.mouse.move(Number(x) || 1, Number(y) || 1);
        await target.mouse.wheel(Number(dx) || 0, Number(dy) || 0);
      } else if (type === 'key') await target.keyboard.press(String(key));
      else if (type === 'text') await target.keyboard.insertText(String(text));
      else throw new Error('Unknown input');
    },
    read: () => readPage(current()),
    async screenshot(file) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      await current().screenshot({ path: file, mask: [current().locator('input[type=password]')] });
      return file;
    },
  };
}

/** Percentage of pixels that differ; also writes a highlighted diff image. */
export function compareImages(beforeFile, afterFile, diffFile) {
  const a = PNG.sync.read(fs.readFileSync(beforeFile));
  const b = PNG.sync.read(fs.readFileSync(afterFile));
  const width = Math.max(a.width, b.width);
  const height = Math.max(a.height, b.height);
  const pad = (img) => {
    const out = new PNG({ width, height });
    PNG.bitblt(img, out, 0, 0, img.width, img.height, 0, 0);
    return out;
  };
  const diff = new PNG({ width, height });
  const changed = pixelmatch(pad(a).data, pad(b).data, diff.data, width, height, { threshold: 0.1 });
  fs.writeFileSync(diffFile, PNG.sync.write(diff));
  return Math.round((changed / (width * height)) * 10000) / 100;
}
