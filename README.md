# TaskFixer

TaskFixer has a browser app that runs at [website-xi-ochre-73.vercel.app](https://website-xi-ochre-73.vercel.app/) without installing or starting anything on your computer. It also has an optional Windows desktop app with additional local integrations.

## Online TaskFixer: set up your connections

For each person who uses the online (Render) version. Nothing from the project folder is needed. Use Chrome or Edge on a computer.

1. Open TaskFixer, create your account and go to **Sign-ins**.
2. Press **Connect OpusMaker**. The first time, TaskFixer asks you to add its browser extension: download it, unzip it, open `chrome://extensions`, turn on **Developer mode**, press **Load unpacked**, pick the folder, and reload TaskFixer.
3. Press **Connect OpusMaker** again. If you are not signed in to OpusMarker, its login tab opens (Google sign-in works).
4. Paste your project ticket link and press **Check and save**.
5. Press **Connect Asana**.

**What the extension does:** when your TaskFixer page asks, it reads your sign-in cookies for opusmarker.com or asana.com and sends them to your own TaskFixer account with a one-time code. It reads no other site and no password. TaskFixer stores them with your account (encrypted when `DATABASE_URL` is set) and can then act as you on that site until you press **Log out**, or the site ends the session. Logging out of the site in your own browser can end TaskFixer's connection too.

**Run a server:** deploy with the `Dockerfile` (see `render.yaml`); the variables are listed in `.env.example`. Set `DATABASE_URL` and `DATA_ENCRYPTION_KEY` so accounts and connections survive restarts, and `PUBLIC_URL` to the address people open (the extension is built for that address).

**Tests:** `npm test` (server), `npm run build && npm run qa` (browser; needs `npx playwright install chromium` once).

## Use TaskFixer in a browser

1. Open the hosted website URL above.
2. Choose a project folder in the workspace and grant the browser permission to read it. The project stays in your browser; it is not uploaded to TaskFixer.
3. To chat with Claude, connect an Anthropic API key. It is encrypted in an HttpOnly session cookie and API usage is billed separately by Anthropic.
4. Review Claude's proposed changes and explicitly approve before applying. Backups and chat history are kept in that browser's local storage.

Chrome and Edge support applying changes through the browser's folder permission. Other browsers can open a read-only folder upload and download proposed changes. The browser app does not offer the desktop app's ticket-platform integrations, Figma access, VS Code launching, terminal commands, or automated website screenshots.

## Deploy the browser app to Vercel

The Next.js browser app is in `website/`. In Vercel, import this repository and set **Root Directory** to `website`. `website/vercel.json` selects Next.js; the root desktop/Vite app must not be used as the hosted output.

Add `SESSION_SECRET` in Vercel's Environment Variables for Production (and Preview if used). Use a securely generated random value of at least 32 bytes. The browser app needs this to encrypt visitors' Claude API-key cookies. Do not add a shared `ANTHROPIC_API_KEY`; each visitor supplies their own.

The app's frontend and its Claude API route run on Vercel. Project files, edits, backups, and chat history remain in the visitor's browser, so no database or local companion server is required. After changing Root Directory or environment variables, redeploy the Vercel project.

## Optional Windows desktop app

The desktop app has features that a normal website cannot provide, including direct access to local browser profiles, ticket sites, Figma, VS Code, and terminal-based checks. To run it locally, follow the instructions below. This is optional and is not required for the browser app.

## Start (Windows)

1. Install [Node.js](https://nodejs.org) 22.12 or newer (once).
2. Install Claude Code (once). Open PowerShell and run `irm https://claude.ai/install.ps1 | iex`
3. Double-click `start.bat`. TaskFixer opens in your web browser. Keep the black window open while you use it.

## No login

TaskFixer opens straight to the dashboard. Anyone who can use this computer can open it while it is running.

## Sign-ins

| Sign-in | Used for | Where it is kept |
| --- | --- | --- |
| Claude | Analysis and chat | TaskFixer's own Claude folder (not shared with other Claude Code use) |
| OpusMaker, Asana, DD Ticket | Reading your tickets | One browser profile for each |

Neither is filled in from the other.

## Start Fixes Now

On the **Dashboard**, choose the project, paste the ticket link (or the request), add a Figma link if there is one, and press **Start Fixes Now**. Six stages run, and then the ticket stops:

1. Opening Project in VS Code
2. Reading Client Ticket
3. Analyzing Project Files
4. Identifying Issues
5. Implementing Fixes
6. Updating CSS and UI

Nothing is tested yet. Push or upload the changes yourself, then press **I Have Pushed the Changes - Start Verification**. Only then are your project's safe `lint`, `typecheck`, `test` and `build` scripts run and the live website checked on desktop, tablet and mobile. A script that was already failing before the ticket also counts as a failure.

Each ticket page has its own **Figma Design Link** (add, change, remove) and its own **Ticket chat**.

| Result | Meaning |
| --- | --- |
| Completed | Every check passed |
| Verification Passed | Passed, but some points cannot be seen in pictures (such as behaviour after a click). Check them, then **Mark Completed** |
| Verification Failed | The problems are listed. **Fix these problems**, push, and verify again |

**Work on More Tickets** starts several tickets from any platforms and projects. Three are worked on at a time and the rest wait. Files of one project are written by one ticket at a time; a change that no longer fits is planned again, never written over. Each ticket keeps its own history, report and **Ticket chat**.

TaskFixer never commits or pushes.

## Use

1. Connect Claude at the top right.
2. **Projects > Add Folder**, then type the website address.
3. **Sign-ins**: enter the platform's address and press **Log in**. A normal Chrome or Edge window opens. Sign in, then close it, or press **I've signed in, check now**.
4. Use the **Dashboard** as above. **Undo changes** puts the original files back.

## Terminal

Open a ticket and choose the **Terminal** tab, or let Claude suggest a command in the ticket chat. The command is shown exactly as it will run. In autonomous mode, routine safe commands run by themselves: reading commands, project scripts (build, lint, test), installed tools, and installing packages the project already lists. Anything else (a new package, running a project file) runs once, only after you press **Approve and run once** and confirm.

Allowed: npm / yarn / pnpm (run, test, install, add, remove, ls), npx for tools already installed, node on a project file, tsc, eslint, prettier, vite, sass, php, and reading commands (git status/diff/log, ls, dir, cat, type). The tool adds `--ignore-scripts` and `--no-install` itself.

Refused: chaining (`;` `&&` `|` `>`), delete/format/shutdown, curl/wget/ssh, shells and PowerShell, git commit/push/reset/clean, npm publish/login/config, links or folders as package names, files outside the project, and secret files such as `.env`.

## Deleting a task

Press **Delete Task** on a ticket, or **Delete** in the task list (tick several to delete them together). It removes everything TaskFixer saved for the task: its record, chat, report, screenshots and the kept originals of changed files, so it can no longer be undone from the tool. A picture you uploaded to prnt.sc yourself stays online. **Remove Project** on the Projects page does the same for a project and all its tasks. Your project files and the ticket on its platform are not changed, so undo the code changes first if you do not want to keep them.

## What needs your approval

Changing or creating files (pressing Start Fixes Now or Apply this change is that approval), confirming a push, undoing, running a project command, importing tasks, updating a ticket platform, marking completed, and logging out of Claude. Analyzing, opening pages and chatting only read.

Clicking and typing on the website screen inside the app is you using that website: anything you submit there really happens.

## Screenshot links

Links come from prnt.sc (Lightshot), which has no upload connection for other programs. Press **Share on prnt.sc**, drag the saved picture onto the page that opens, and paste the link back. Anyone with a link can see the picture.

## Safety rules built into the code

- Analysis never writes to your project.
- Claude cannot edit or run anything. It returns a change list that guarded code applies.
- No copy of the whole folder is made. The original of each file being changed is kept and checked first. If that fails, nothing changes.
- Never edited: `.env`, keys, `wp-config.php`, `package.json`, lock files, `.git`, `node_modules`, `vendor`, deployment files, build output.
- TaskFixer never commits, pushes, or deploys project changes.
- Ticket platforms are only read. You paste updates yourself.
- Figma access only reads.

## AI model

Claude Sonnet 5.5 with medium thinking, for every step. TaskFixer does not switch to another model.

## What leaves your computer

Task text, screenshots, tracker page text, Figma data, chat messages and relevant source files go to Claude. Password and key files are not sent, and key-like text is masked (pattern-based, so do not rely on it for unusual hardcoded secrets). A screenshot is public only if you upload it to prnt.sc yourself.

## Claude account

Sign-in is done by the official Claude Code program. TaskFixer never receives your password or token. It runs Claude without your chats, memory or connectors. Your sign-in is for your own use; a version shared with other people would need API keys (https://code.claude.com/docs/en/legal-and-compliance).

## Desktop app limits

- It does not start your local development site and does not publish changes to a live site.
- Interactive flows are not tested for you.
- Screenshots inside collapsed ("show more") comments are not seen until the ticket shows them.
- Verification reads pictures, the code and your scripts; it does not click through your site.
- Script and path checks reduce risk; they are not a sandbox. Only add projects you trust.

## Where data lives

- `%LOCALAPPDATA%\TaskFixer`: projects, tickets, reports, sign-ins and the originals of changed files.
- `Desktop\TaskFixer Backups`: screenshots you save to share. Old full backups from earlier versions are there too; you can delete them.

## Develop

`npm test` runs safety tests and a full workflow test with stand-ins for Claude and the ticket platform.
