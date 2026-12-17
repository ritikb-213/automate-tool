# TaskFixer

A website that runs on your own computer. It reads your tasks, checks the problem on the website, shows you the fix, and changes nothing until you press **Approve**.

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

## Limits

- Vercel can host the same TaskFixer interface, but it cannot host the Windows services. Run `start.bat` on the computer that has your projects, browser profiles, and Claude sign-in, then pair that computer with the hosted page.
- It does not start your local development site and does not publish changes to a live site.
- Interactive flows are not tested for you.
- Screenshots inside collapsed ("show more") comments are not seen until the ticket shows them.
- Verification reads pictures, the code and your scripts; it does not click through your site.
- Script and path checks reduce risk; they are not a sandbox. Only add projects you trust.

## Use the same UI from Vercel

Vercel serves the same Vite interface as `start.bat`. Windows-only work still runs on your computer through a loopback-only companion; the hosted page does not receive your project files or Claude credentials directly.

### Vercel project setup

1. In Vercel, open **Settings > Build and Deployment** and set **Root Directory** to the repository root (`.`), not `website`.
2. The root `vercel.json` runs `npm run build` and publishes `web/dist`. Redeploy after changing the Root Directory.
3. Use the exact deployed origin in `TASKFIXER_WEB_ORIGIN` in your local `.env`. The default in `.env.example` is `https://website-xi-ochre-73.vercel.app`. If you use a custom domain, change it to that domain's origin (scheme and host only).
4. On the computer that has your projects, start TaskFixer with `start.bat` and keep its window open. The window prints a one-time pairing code valid for 15 minutes.
5. Open the Vercel page on that same computer, choose **Connect local app**, and enter the code. Your browser may ask permission for the site to connect to a local device; allow it for the configured TaskFixer site.

Pairing is specific to the configured Vercel origin. The local service listens only on `127.0.0.1`; its API requires a random browser token and the one-time pairing code. Use the local page at `http://127.0.0.1:4317` as usual if you do not want to use Vercel.

Vercel hosts only the UI. Do not configure a shared `ANTHROPIC_API_KEY`; Claude sign-in and project data remain on the computer running the companion.

## Where data lives

- `%LOCALAPPDATA%\TaskFixer`: projects, tickets, reports, sign-ins and the originals of changed files.
- `Desktop\TaskFixer Backups`: screenshots you save to share. Old full backups from earlier versions are there too; you can delete them.

## Develop

`npm test` runs safety tests and a full workflow test with stand-ins for Claude and the ticket platform.
