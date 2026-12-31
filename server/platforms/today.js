// Today's tickets. "Today" is the person's own day (their time zone), and a ticket counts only when the date the
// platform shows for its creation is that day, so an older ticket is never presented as today's.
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

export function safeZone(zone) {
  try { new Intl.DateTimeFormat('en', { timeZone: zone }); return zone || 'UTC'; } catch { return 'UTC'; }
}
export const dayKey = (now, timeZone) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

/** The day written in a date as a platform shows it, as YYYY-MM-DD, or '' when it cannot be told. */
export function shownDay(text, today) {
  const value = String(text || '').trim();
  const pad = (n) => String(n).padStart(2, '0');
  const build = (year, month, day) => (month >= 1 && month <= 12 && day >= 1 && day <= 31 ? `${year || today.slice(0, 4)}-${pad(month)}-${pad(day)}` : '');
  const month = (name) => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;
  let m = value.match(/\b(\d{4})-(\d{2})-(\d{2})/);
  if (m) return build(m[1], Number(m[2]), Number(m[3]));
  m = value.match(/\b([A-Za-z]{3,9})\.? (\d{1,2})(?!\d)(?:,? (\d{4}))?/);
  if (m && month(m[1])) return build(m[3], month(m[1]), Number(m[2]));
  m = value.match(/\b(\d{1,2}) ([A-Za-z]{3,9})\.?,?(?: (\d{4}))?/);
  if (m && month(m[2])) return build(m[3], month(m[2]), Number(m[1]));
  m = value.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/);
  if (m) return build(m[3], Number(m[1]), Number(m[2]));
  return /^today\b/i.test(value) ? today : '';
}

const signInError = () => Object.assign(new Error('Your OpusMaker sign-in has ended. Log in once on the Sign-ins page.'), { needsSignIn: true });

/** Opens a page and waits until what is wanted is on it (it is filled in by the site's own scripts). */
async function open(page, url, wanted, emptyText, wait) {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.waitForSelector(`${wanted}, input[type="password"]`, { timeout: wait }).catch(() => {});
  if (await page.locator('input[type="password"]').count()) throw signInError();
  if (await page.locator(wanted).count()) { await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {}); return true; }
  // Nothing to list is only believed when the page says so; a page that did not load is an error, not "no tickets".
  if (emptyText.test(await page.locator('body').innerText())) return false;
  throw new Error('OpusMaker did not finish loading. It will be tried again.');
}

/** OpusMaker: every project, and under each the tickets created today. Read from the pages; nothing is changed there. */
export function readOpusToday(tracker, { origin, today, timeZone, wait = 30_000 }) {
  return tracker.visit(async (newPage) => {
    const page = await newPage();
    // Only the words are needed, so pictures, video and fonts are not downloaded: quicker, and much less memory.
    await page.route('**/*', (route) => (['image', 'media', 'font'].includes(route.request().resourceType()) ? route.abort() : route.continue()));
    const clock = await page.context().newCDPSession(page);
    await clock.send('Emulation.setTimezoneOverride', { timezoneId: timeZone }).catch(() => {});

    const cards = 'main h3[class*="cardName"]';
    const names = await open(page, `${origin}/projects`, cards, /no projects|Projects\s*0\b/i, wait)
      ? await page.locator(cards).allInnerTexts() : [];

    const titles = 'tr a [class*="table-task-title"]';
    const rows = await open(page, `${origin}/tasks`, titles, /no tasks|Everything\s*0\b/i, wait)
      ? await page.$$eval(titles, (list) => list.map((s) => {
        const link = s.closest('a');
        const cell = link.closest('td');
        const row = link.closest('tr');
        const project = cell && [...cell.querySelectorAll('a')].find((x) => x !== link);
        return {
          title: s.textContent.trim(), description: [...link.children].filter((x) => x !== s).map((x) => x.textContent.trim()).join('\n'),
          project: project ? project.textContent.trim() : '', url: link.href, updated: row.cells[row.cells.length - 1].textContent.trim(),
        };
      })) : [];

    // The list shows when a ticket was last changed. One changed before today cannot have been created today.
    const recent = rows.filter((r) => { const day = shownDay(r.updated, today); return !day || day === today; }).slice(0, 40);
    const tickets = [];
    for (const row of recent) {
      await page.goto(row.url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
      await page.getByText(/Created by/).first().waitFor({ timeout: wait });
      const created = (await page.locator('body').innerText()).match(/Created by[^\n]*\n\s*([^\n]+)/)?.[1]?.trim() || '';
      if (shownDay(created, today) !== today) continue;
      const number = row.title.match(/^#(\d+)/)?.[1] || '';
      tickets.push({ key: `${new URL(origin).host}#${number || row.url}`, id: number, title: row.title, description: row.description, project: row.project, url: row.url, created, platform: 'opusmaker' });
    }
    return { projects: [...new Set([...names.map((n) => n.trim()), ...rows.map((r) => r.project)])].filter(Boolean), tickets };
  });
}
