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
- Git is never run. Nothing is deployed or published.
- Ticket platforms are only read. You paste updates yourself.
- Figma access only reads.

## AI model

Claude Sonnet 5.5 with medium thinking, for every step. TaskFixer does not switch to another model.

## What leaves your computer

Task text, screenshots, tracker page text, Figma data, chat messages and relevant source files go to Claude. Password and key files are not sent, and key-like text is masked (pattern-based, so do not rely on it for unusual hardcoded secrets). A screenshot is public only if you upload it to prnt.sc yourself.

## Claude account

Sign-in is done by the official Claude Code program. TaskFixer never receives your password or token. It runs Claude without your chats, memory or connectors. Your sign-in is for your own use; a version shared with other people would need API keys (https://code.claude.com/docs/en/legal-and-compliance).

## Limits

- The desktop app cannot run on Vercel or another web host: it needs your folders, a browser and your Claude sign-in. The `website` folder is a separate, simpler Next.js app that can be hosted.
- It does not start your local development site and does not publish changes to a live site.
- Interactive flows are not tested for you.
- Screenshots inside collapsed ("show more") comments are not seen until the ticket shows them.
- Verification reads pictures, the code and your scripts; it does not click through your site.
- Script and path checks reduce risk; they are not a sandbox. Only add projects you trust.

## Deploy the hosted web app to Vercel

The repository root is the desktop app. Its `npm run build` writes static assets to `web/dist`; those assets alone are not a working Vercel deployment because the desktop app also needs its local Express server. Do not set Vercel's output directory to `web/dist`.

To deploy the separate hosted app:

1. In Vercel, open the project **Settings > Build and Deployment** and set **Root Directory** to `website`.
2. Select the **Next.js** framework preset. Leave the build command, install command and output directory at their Next.js defaults (`npm run build`; Vercel manages `.next`).
3. Add `SESSION_SECRET` in **Settings > Environment Variables** for each environment you deploy. Use a securely generated random value of at least 32 bytes. The hosted app encrypts each visitor's Claude API-key session with this secret.
4. Redeploy. Visitors provide their own Anthropic API key in the hosted app; do not add `ANTHROPIC_API_KEY` to Vercel.

The `website/vercel.json` file identifies this subproject as Next.js. The Vercel project's **Root Directory** must still be set to `website`; a `vercel.json` file cannot change that project setting.

## Where data lives

- `%LOCALAPPDATA%\TaskFixer`: projects, tickets, reports, sign-ins and the originals of changed files.
- `Desktop\TaskFixer Backups`: screenshots you save to share. Old full backups from earlier versions are there too; you can delete them.

## Develop

`npm test` runs safety tests and a full workflow test with stand-ins for Claude and the ticket platform.
