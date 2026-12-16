# TaskFixer website

Open a project folder, chat with Claude about it, and approve every change before it is made.

## Run it on your computer (Windows)

1. Install Node.js 20.19 or newer.
2. Double-click `start-website.bat`. The first start takes a few minutes.
3. Your browser opens at http://127.0.0.1:4400. Use Chrome or Edge to apply fixes.

Other systems: `npm ci && npm run build && npm start`.

## Put it on Vercel

1. Push this folder to a Git repository.
2. In Vercel choose **Add New → Project** and import it. If the website is in a subfolder, set **Root Directory** to that folder.
3. Add the environment variable `SESSION_SECRET` (a long random string, see `.env.example`).
4. Deploy. Do **not** add an Anthropic API key: every visitor connects their own.

On Vercel's Hobby plan one Claude reply can run for at most 300 seconds.

## How it works

| Part | Where it runs |
| --- | --- |
| Reading and changing your files, backups, checks, chat history | In your browser |
| Passing chat messages to Claude (`app/api/chat`) | On the website's server |

* **Folder:** chosen with the browser's own folder window. The site only sees that folder.
* **Claude:** connected with your own API key from the Claude Console. Third-party websites are not allowed to offer a
  Claude.ai account login, and API use is billed separately from a Claude subscription. The key is kept in an encrypted,
  HttpOnly cookie that disappears when you disconnect or close the browser.
* **What Claude receives:** your messages, attached images, the file list and the files it opens. Files that usually
  hold secrets (`.env`, keys, `wp-config.php` …) are never sent, and key-like values in other files are hidden. This is
  pattern matching, so do not open a folder that contains secrets in unusual places.
* **Changes:** Claude can only propose. After you press **Apply**, the site asks the browser for edit permission, saves
  and verifies a full backup, then writes. If the backup fails, nothing is written. **Undo** leaves files you edited
  afterwards alone. Files are never deleted by Claude, and dependency, Git and deployment files are never changed.

## What a website cannot do

It cannot run commands (npm, tests, builds), install packages, open your task tracker or Figma, or take screenshots of
your app. Attach screenshots to the chat instead.

## Code map

```
app/            pages and the two API routes
components/     interface (BEM class names, styles in app/globals.scss)
lib/project/    folder access, safety rules, edits, backups, quick checks
lib/chat/       Claude conversation loop and the tools it may use
lib/server/     session cookie, Claude client, instructions to Claude
tests/          npm test (unit) and npm run test:e2e (needs: npx playwright install chromium)
```
