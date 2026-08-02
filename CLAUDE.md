# ComplianceHQ — orientation for Claude Code

Read these before making changes, in this order:
1. `MASTER_DOCUMENT.md` — stack, every API route, every DB schema, every env var, known issues, deploy process
2. `FEATURES.md` — what's actually built, per feature, with commit references and live/partial/unconfigured status
3. `BRANCHING.md` — branch strategy and PR flow you must follow

## Don't get burned by these

- **`main` and `staging` are protected** (or will be once the repo owner
  finishes the GitHub UI steps in `BRANCHING.md`) — PR-only, no direct
  pushes. Branch off `dev` as `feature/<name>` / `fix/<name>` / `chore/<name>`.
- **No CI exists yet.** Nothing runs your changes automatically — run
  `node --check server.js` and exercise the app manually before opening a PR.
- **A real secret was committed to git history** (`JWT_SECRET`, MongoDB
  password, VAPID keys, in the file literally named `env`, no dot — it slipped
  past `.gitignore`'s `.env` rule). It's untracked now but the old values are
  still readable in history until someone rotates them. Don't add new secrets
  the same way — only `.env.example` (a template with empty/placeholder
  values) belongs in git.
- **The frontend is one file**, `public/app.html` (~4800 lines, vanilla JS,
  no build step, no framework). There is no `src/` and no bundler — don't go
  looking for a React app; an earlier React/Vite prototype existed
  (`compliance-tracker.jsx` etc.) but was dead code and has been removed.
- **Push notifications silently no-op** — `server.js` dynamically imports
  `web-push`, which isn't installed. Don't assume push works just because
  VAPID keys are set.
- **File uploads are base64 strings inside MongoDB documents**, not real
  file storage — there's a hard 16MB-per-document ceiling from MongoDB
  itself, not from the app's own (inconsistent) size-limit message.
- **Paystack billing is unconfigured** — no live keys anywhere. While
  `PAYSTACK_SECRET_KEY` is unset, the webhook accepts unsigned requests.
