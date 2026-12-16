/*
 * Collects every screenshot on a ticket page: pictures pasted straight into the text (data: and blob:
 * addresses included), attachments, and links to screenshot sites. Pages are only read, never clicked.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const TYPES = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/webp': '.webp' };
const IMAGE_NAME = /\.(png|jpe?g|gif|webp)(\?|#|$)/i;
const SCREENSHOT_SITES = /(^|\.)(prnt\.sc|prntscr\.com|gyazo\.com|snipboard\.io|ibb\.co|imgur\.com|snag\.gy|screencast\.com|screencast-o-matic\.com|monosnap\.com|d\.pr|cleanshot\.com|awesomescreenshot\.com|share\.getcloudapp\.com|cl\.ly)$/i;
// Faces, logos and icons are part of the ticket tool, not of the request.
const DECORATION = /avatar|gravatar|logo|favicon|emoji|icon|spinner|badge/i;
const PRIVATE_HOST = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|\[|0\.)/i;
const MAX_BYTES = 4_500_000;
// A link that looks like it does something is never opened: tickets are only read.
const ACTION_LINK = /(logout|log-out|signout|sign-out|delete|remove|destroy|unsubscribe|approve|token=|action=)/i;
export const MAX_SCREENSHOTS = 12;

const typeOf = (headers) => TYPES[(headers['content-type'] || '').split(';')[0].trim()];

export async function collectScreenshots(context, page, ticketUrl, outDir, openPage) {
  const home = new URL(ticketUrl).hostname;
  const found = [];
  const unread = [];
  const hashes = new Set();
  const handledLinks = new Set();
  const allowed = (url) => /^https?:/.test(url) && (new URL(url).hostname === home || !PRIVATE_HOST.test(new URL(url).hostname));

  const keep = (body, ext, source, from) => {
    const hash = crypto.createHash('sha1').update(body).digest('hex');
    if (hashes.has(hash)) return true;
    if (found.length >= MAX_SCREENSHOTS) { unread.push({ url: from || 'a picture on the page', reason: `only the first ${MAX_SCREENSHOTS} screenshots are read` }); return true; }
    hashes.add(hash);
    const file = path.join(outDir, `task-image-${found.length + 1}${ext}`);
    fs.writeFileSync(file, body);
    found.push({ file, source, from });
    return true;
  };

  /** Downloads one address with this platform's sign-in. Returns why it could not be read, or ''. */
  async function download(url, source) {
    const res = await context.request.get(url, { timeout: 20_000 });
    if (!res.ok()) return `the site answered HTTP ${res.status()}`;
    const ext = typeOf(res.headers());
    if (ext) {
      const body = await res.body();
      if (body.length > MAX_BYTES) return 'the picture is larger than 4.5 MB';
      keep(body, ext, source, url);
      return '';
    }
    return null; // Not a picture itself: it may be a page that shows one.
  }

  /** A screenshot link usually opens a page; the picture is taken from that page. */
  async function followPage(url) {
    const viewer = await openPage();
    await viewer.goto(url, { waitUntil: 'load', timeout: 30_000 });
    const target = await viewer.evaluate(() => {
      if (document.querySelector('input[type=password]')) return { signIn: true };
      const meta = document.querySelector('meta[property="og:image"], meta[name="twitter:image"]')?.content;
      const biggest = [...document.images].sort((a, b) => b.naturalWidth * b.naturalHeight - a.naturalWidth * a.naturalHeight)[0];
      return { src: meta || (biggest?.naturalWidth >= 120 ? biggest.currentSrc || biggest.src : '') };
    });
    if (target.signIn) return 'it asks you to sign in';
    if (!target.src) return 'no picture was found on that page';
    const address = new URL(target.src, viewer.url()).href;
    if (!/^https?:/.test(address)) return 'the link does not lead to a picture';
    if (!allowed(address)) return 'the picture is at an address that is not opened';
    const reason = await download(address, 'linked');
    return reason === null ? 'the link does not lead to a picture' : reason;
  }

  // 1. Links to screenshots (full size, so they come before any thumbnail of the same picture).
  const links = [];
  for (const frame of page.frames()) {
    links.push(...await frame.evaluate(() => [...document.querySelectorAll('a[href]')].map((a) => ({ href: a.href, text: a.innerText.trim() }))).catch(() => []));
  }
  const wanted = links.filter(({ href, text }) => {
    if (!/^https?:/.test(href) || ACTION_LINK.test(href)) return false;
    const url = new URL(href);
    return IMAGE_NAME.test(url.pathname) || IMAGE_NAME.test(text) || (SCREENSHOT_SITES.test(url.hostname) && url.pathname.length > 1);
  });
  for (const href of [...new Set(wanted.map((l) => l.href))].slice(0, 20)) {
    handledLinks.add(href);
    if (!allowed(href)) { unread.push({ url: href, reason: 'it points to a private network address' }); continue; }
    try {
      let reason = await download(href, 'linked');
      if (reason === null) reason = await followPage(href);
      if (reason) unread.push({ url: href, reason });
    } catch (err) {
      unread.push({ url: href, reason: err.message.split('\n')[0].slice(0, 160) });
    }
  }
  const failed = new Set(unread.map((u) => u.url));

  // 2. Pictures shown on the page itself, in the description and the comments.
  for (const frame of page.frames()) {
    const images = await frame.evaluate(() => [...document.images].map((img, index) => ({
      index, src: img.currentSrc || img.src, alt: img.alt || '', className: String(img.className || ''),
      width: img.naturalWidth, height: img.naturalHeight, link: img.closest('a[href]')?.href || '',
    }))).catch(() => []);
    for (const img of images) {
      if (!img.src || DECORATION.test(`${img.className} ${img.alt} ${img.src.startsWith('data:') ? '' : img.src}`)) continue;
      const small = img.width < 120 || img.height < 80;
      const broken = img.width === 0 && !img.src.startsWith('data:');
      if (small && !broken) continue;
      if (img.link && handledLinks.has(img.link) && !failed.has(img.link)) continue; // Already read at full size.
      const pasted = /^(data|blob):/.test(img.src);
      const source = pasted ? 'pasted' : 'attached';
      const from = pasted ? '' : img.src;
      try {
        if (img.src.startsWith('data:')) {
          const match = img.src.match(/^data:(image\/[a-z+]+);base64,(.+)$/i);
          if (match && TYPES[match[1]] && match[2].length < MAX_BYTES * 1.37) { keep(Buffer.from(match[2], 'base64'), TYPES[match[1]], source, from); continue; }
        } else if (img.src.startsWith('blob:')) {
          const data = await frame.evaluate(async (src) => {
            const blob = await (await fetch(src)).blob();
            return new Promise((resolve) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.readAsDataURL(blob); });
          }, img.src);
          const match = String(data).match(/^data:(image\/[a-z+]+);base64,(.+)$/i);
          if (match && TYPES[match[1]] && match[2].length < MAX_BYTES * 1.37) { keep(Buffer.from(match[2], 'base64'), TYPES[match[1]], source, from); continue; }
        } else if (allowed(img.src) && !broken) {
          if ((await download(img.src, source)) === '') continue;
        }
        // Anything else that is visible on screen is photographed where it stands.
        if (broken) throw new Error('the picture did not load on the ticket page');
        const body = await frame.locator('img').nth(img.index).screenshot({ timeout: 5000, animations: 'disabled' });
        keep(body, '.png', source, from);
      } catch (err) {
        unread.push({ url: from || 'a pasted picture', reason: err.message.split('\n')[0].slice(0, 160) });
      }
    }
  }
  return { screenshots: found, unread };
}
