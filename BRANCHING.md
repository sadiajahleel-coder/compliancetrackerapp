# Branching & Release Flow

This repo previously had a single-branch history (everything committed straight
to `main`). Starting **2026-08-02**, new work follows the hierarchy below.
Existing history was **not** retroactively split — see "Where we're starting
from" at the bottom.

## The hierarchy

```
feature/<name>  ─┐
fix/<name>       ├─▶  dev  ─▶  staging  ─▶  main
chore/<name>     ─┘
```

| Branch | Purpose | Direct pushes? | Protected? |
|---|---|---|---|
| `main` | Production. What's live at `compliancetrackerapp.onrender.com`. | No | Yes |
| `staging` | Pre-prod dress rehearsal. Merge target before promoting to `main`. | No | Yes |
| `dev` | Active development. Integration branch for feature work. | Yes, for small stuff | No |
| `feature/<name>`, `fix/<name>`, `chore/<name>` | One unit of work each. | N/A (branch owner's) | No |

### Naming conventions

- `feature/<short-kebab-name>` — new functionality (e.g. `feature/agent-management`)
- `fix/<short-kebab-name>` — bug fixes (e.g. `fix/file-upload-size-check`)
- `chore/<short-kebab-name>` — deps, docs, config, cleanup (e.g. `chore/env-audit`)
- Branch off `dev`, not `main` or `staging`.
- Keep them short-lived — open the PR as soon as the branch is pushed, don't
  let it drift far from `dev`.

### Promotion flow

1. Branch off `dev`: `git checkout -b feature/thing dev`
2. Work, commit, push: `git push -u origin feature/thing`
3. Open a PR **into `dev`**. Small/obvious changes can also be pushed to `dev`
   directly if you're the only one working on it — `dev` is intentionally not
   protected so solo iteration isn't blocked on PR ceremony.
4. When `dev` has a coherent, testable set of changes, open a PR **`dev` →
   `staging`**. This is the "dress rehearsal" — it's where you'd point a
   staging deploy if one existed (see below).
5. Once verified on `staging`, open a PR **`staging` → `main`**. Merging to
   `main` is what should trigger (or be followed by) a production deploy.
6. Never skip a stage (no `feature/*` → `main` PRs, no `dev` → `main` PRs).

## Branch protection — exact steps (do these manually in GitHub)

Repo → **Settings** → **Branches** → **Branch protection rules** → **Add rule**
(or **Add branch ruleset** on newer GitHub UIs — either works, steps below use
the classic "branch protection rule" wording).

Do this once for `main` and once for `staging`:

1. **Branch name pattern**: `main` (repeat the whole flow for `staging`)
2. Check **Require a pull request before merging**
   - Check **Require approvals**, set to at least `1`
   - Check **Dismiss stale pull request approvals when new commits are pushed**
3. Check **Require status checks to pass before merging**
   - Leave the search box empty for now — there is no CI configured yet (see
     MASTER_DOCUMENT.md → Known Issues). Come back and add checks here once
     a CI workflow exists.
4. Check **Require conversation resolution before merging**
5. Check **Do not allow bypassing the above settings** (applies rules to
   admins too — uncheck only if you specifically need an emergency-push
   escape hatch)
6. Leave **Allow force pushes** and **Allow deletions** unchecked (default)
7. Click **Create** (or **Save changes**)

Repeat for `staging` with the same settings. `dev` gets **no rule** — that's
deliberate, it's the fast-iteration branch.

Also worth doing once, not branch-specific: Repo → **Settings** → **General**
→ **Pull Requests** → check **Automatically delete head branches**, so merged
`feature/*`/`fix/*`/`chore/*` branches don't pile up.

## How this maps to what's actually deployed

- **`main` → production.** The live app is hosted on **Render.com**
  (`compliancetrackerapp.onrender.com`), auto-deploying on push to `main`
  ("Auto-Deploy" setting on the Render web service — check Render dashboard →
  your service → Settings → Build & Deploy to confirm it's pointed at `main`
  specifically, not another branch, now that `main` is protected).
- **`staging` → no hosted environment yet.** There is currently only one
  Render service, wired to `main`. `staging` exists as a git-level gate
  (a required review/rehearsal step) but nothing runs it live. If you want an
  actual staging deploy, the straightforward option is a second Render web
  service pointed at the `staging` branch, using a separate MongoDB Atlas
  database (do **not** point a staging service at the production database —
  see `MASTER_DOCUMENT.md` for the current single-database setup). Until that
  exists, "promote to staging" just means "get it merged and reviewed there
  before it's allowed near `main`."
- **`vercel.json`** also exists in the repo root and predates the current
  Render-only setup — nothing in the live app currently deploys through it.
  See `MASTER_DOCUMENT.md` → Known Issues.
- **`dev` → no hosted environment**, and doesn't need one — it's for local
  `npm run dev` / `node server.js` iteration against your own `.env`.

## Where we're starting from

The repo's ~50 commits of history so far were all made straight to `main`
(later mirrored to `dev`/`staging` at the same commit as a starting point).
That history was **not** rewritten or split into per-feature branches — it's
left as-is. `FEATURES.md` catalogs what that history actually built. This
hierarchy governs everything **from here forward** only.
