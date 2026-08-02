# ComplianceHQ — Master Technical Handoff

Single source of truth for engineers or AI coding tools picking this up cold.
Supersedes `ComplianceHQ_Technical_Handover.docx` (2026-04-21) and
`ComplianceHQ_ELI5_Guide.docx` (2026-04-21) for anything technical — both are
kept in the repo for product framing and competitor research, but several of
their "still needs building" items (rate limiting, JWT expiry, server-side
RBAC) were already fixed in code by the time this document was written; treat
this file, not the `.docx`s, as current.

## What this is

ComplianceHQ is a SaaS product for Nigerian SMEs to track government
compliance documents (CAC, FIRS/TCC, NSITF, ITF, PenCom, BPP, etc.) across
one or more companies, manage tender/bid readiness against those documents,
and coordinate with the external agents who handle renewals. See
`FEATURES.md` for the full feature catalog and `ComplianceHQ_ELI5_Guide.docx`
for the product pitch / competitor comparison.

## Stack, and why

| Layer | Choice | Why (inferred from code/config) |
|---|---|---|
| Runtime | Node.js, ES Modules | `"type": "module"` in `package.json`; modern `import`/`export` throughout `server.js` |
| Web framework | Express 4 | One process serves both the JSON API and the static frontend — simplest possible deploy shape for a single Render web service |
| Database | MongoDB Atlas via Mongoose | Compliance documents and agents are naturally nested under a company (no relational joins needed) — modeled as embedded subdocuments, not separate collections |
| Auth | JWT (`jsonwebtoken`) + `bcryptjs` | Stateless auth, no session store needed |
| Frontend | Single vanilla-JS file, `public/app.html` (4700+ lines), no build step | `server.js` explicitly disables all caching on `.html` files ("HTML files are never cached so deploys take effect immediately") — the whole architecture is optimized for edit-and-push-to-deploy with zero build pipeline. A React/Vite/Tailwind prototype (`compliance-tracker.jsx` etc.) existed alongside this at one point but was never wired in and has been removed — see `FEATURES.md` |
| Email | Brevo HTTP API | Switched from Gmail SMTP (`nodemailer`) because Render blocks outbound SMTP ports on its free tier — see commit `3bfef71` |
| Push | Web Push / VAPID (`web-push` npm package) | Standard browser push, no vendor lock-in |
| Scheduling | `node-cron`, in-process | No separate worker/queue infra needed for a service this size — see Scheduled Jobs below for the tradeoff this implies on Render's free tier |
| Regulatory feed parsing | `fast-xml-parser` | Server-side RSS parsing needs a real XML parser (no `DOMParser` outside a browser) |
| Payments | Paystack (webhook-based) | Nigeria's dominant payment gateway for card/bank-transfer; webhook handler exists but is unconfigured — see Known Issues |
| Hosting | Render.com, auto-deploy from `main` | Confirmed by `APP_URL` fallback value and doc references; free tier spins down after 15 min idle |

## Repo structure

```
server.js                    Entire backend: models, middleware, ~40 routes (1171 lines)
public/
  index.html                 Marketing homepage (served at "/")
  app.html                   The actual application — auth, dashboard, all features (4782 lines, vanilla JS)
  landing.html                Alternate/legacy landing page
  about.html, contact.html, privacy.html, terms.html   Static pages, served by dedicated Express routes
  pitch.html                  Investor/sales pitch deck
  manifest.json               PWA manifest (references icons that don't exist yet — see Known Issues)
  sw.js                        Service worker: push notifications + limited static-asset caching
env                           Local env values — NOT committed as of this handover (see Env Var Audit)
env.example                  Template for env — kept up to date, see Env Var Audit
package.json                  Backend deps only (frontend has no build step)
vercel.json                   Vercel deploy config — likely stale, app is actually hosted on Render (see Known Issues)
BRANCHING.md                  Git branch strategy
FEATURES.md                   Feature-by-feature catalog with commit references and live/partial/unconfigured status
ComplianceHQ_ELI5_Guide.docx / ComplianceHQ_Technical_Handover.docx   Earlier handover docs, product framing — see caveats above
```

There is no `src/`, no bundler config, and no test directory.

## Every API route

All routes are defined directly in `server.js`. `authenticate` = requires a
valid JWT (`Authorization: Bearer <token>`). `requireOrg` = attaches the
caller's org, 403s if missing. `requireEditor` = owner/admin role only.
`requireOwner` = owner role only. `requireFeature(x)` = 403s with
`upgradeRequired: true` if the org's tier doesn't include feature `x` (see
`FEATURES` / `TIERS` constants near the top of `server.js`). All of the above
are bypassed entirely for emails listed in `ADMIN_EMAILS`.

### Auth — public
| Method | Path | Notes |
|---|---|---|
| POST | `/auth/signup` | Rate-limited (`authLimiter`: 20/15min/IP) |
| POST | `/auth/login` | Rate-limited (`loginLimiter`: 10/15min/IP, only failed attempts count) |
| POST | `/auth/forgot-password` | Rate-limited (`forgotPasswordLimiter`: 5/30min/IP); always returns success to prevent email enumeration |
| POST | `/auth/reset-password` | Consumes a `ResetToken` |
| POST | `/auth/change-password` | Requires auth |
| POST | `/auth/refresh` | Silent token renewal; also accepts tokens expired <24h ago |
| GET | `/auth/invite/:token` | Look up a pending team invite |
| POST | `/auth/accept-invite` | Accept invite, create or link account |
| POST | `/account/delete` | Requires auth + password re-entry; owner-only; cascades through every collection |
| GET | `/account/export` | Owner-only; returns every company (incl. embedded documents/files), opportunity, and activity-log entry for the org as one JSON download |

### Org
| Method | Path | Notes |
|---|---|---|
| GET | `/org` | Returns org, seats (with resolved user), tier config, feature list |
| GET | `/paystack/config` | Public — returns Paystack public key + plan codes for the frontend |
| GET | `/tier-features` | Public — pricing/feature matrix for the pricing page |
| PATCH | `/org` | Owner-only |
| POST | `/org/seats` | Invite a team member, enforces seat limit, sends invite email |
| DELETE | `/org/seats/:email` | Remove a team member |

### Activity
| Method | Path | Notes |
|---|---|---|
| GET | `/activity` | Business tier+; last 50 events |

### Regulatory alerts
| Method | Path | Notes |
|---|---|---|
| GET | `/regulatory-alerts` | Requires auth; returns the 30 most recent items collected by the server-side news cron (see Scheduled Jobs below) |

### Companies
| Method | Path | Notes |
|---|---|---|
| POST | `/companies` | Enforces per-tier company limit (first company always allowed); idempotent on duplicate RC number; auto-seeds 15 default documents |
| GET | `/companies` | |
| GET | `/companies/:id` | |
| PATCH | `/companies/:id` | |
| DELETE | `/companies/:id` | Owner-only; cascades to opportunities + shared views |

### Documents (embedded in Company)
| Method | Path | Notes |
|---|---|---|
| PATCH | `/companies/:companyId/documents/:docId` | |
| POST | `/companies/:companyId/documents` | |
| DELETE | `/companies/:companyId/documents/:docId` | |
| POST | `/companies/:companyId/documents/:docId/files` | Base64 body, rejected above 7,000,000 chars (error message now says "max 7MB" — was inconsistently "max 5MB", fixed). Each upload gets an auto-incrementing `version` number rather than replacing prior files, so the frontend can show version history |
| DELETE | `/companies/:companyId/documents/:docId/files/:fileId` | |

### Agents (embedded in Company)
| Method | Path | Notes |
|---|---|---|
| GET / POST / PATCH | `/companies/:companyId/agents[/:agentId]` | Pro tier+ |
| DELETE | `/companies/:companyId/agents/:agentId` | Owner-only, Pro tier+ |

### Opportunities (bids)
| Method | Path | Notes |
|---|---|---|
| POST / GET | `/companies/:companyId/opportunities` | Pro tier+ |
| PATCH | `/opportunities/:id` | Pro tier+ |
| DELETE | `/opportunities/:id` | Owner-only, Pro tier+ |

### Shared views
| Method | Path | Notes |
|---|---|---|
| POST / GET | `/companies/:companyId/shared-views` | Pro tier+ |
| DELETE | `/shared-views/:id` | Pro tier+ |
| GET | `/share/:token` | **Public**, no auth — returns filtered document/agent JSON, or serves `app.html` if `Accept: text/html` |
| GET | `/share/:token/view` | **Public** — always serves `app.html` |

### Alerts
| Method | Path | Notes |
|---|---|---|
| GET / POST | `/alerts/dismissed`, `/alerts/dismiss` | Per-user dismissed-alert fingerprints |
| DELETE | `/alerts/dismissed` | Clear all |

### Push
| Method | Path | Notes |
|---|---|---|
| POST / DELETE | `/push/subscribe`, `/push/unsubscribe` | |
| GET | `/push/vapid-public-key` | Public |
| POST | `/push/send` | See Known Issues — `web-push` isn't installed, this currently no-ops |

### Payments
| Method | Path | Notes |
|---|---|---|
| POST | `/webhooks/paystack` | Public; verifies HMAC-SHA512 signature **only if `PAYSTACK_SECRET_KEY` is set** (it currently isn't); handles `charge.success`, `subscription.create`, `invoice.payment_failed`, `subscription.disable`/`subscription.not_renew`, `invoice.update` |

### Page/SPA routes (serve static HTML, not JSON)
`GET /`, `/app`, `/accept-invite`, `/reset-password`, `/about`, `/contact`,
`/privacy`, `/terms`, plus a catch-all `GET *` that serves `app.html` for any
path not starting with a known API prefix (so client-side routing works on
refresh) and 404s as JSON for anything under `/auth`, `/org`, `/companies`,
`/opportunities`, `/share`, `/activity`, `/alerts`, `/push`, `/webhooks`,
`/shared-views`, `/paystack`, `/tier-features`, `/account`.

## Database schemas (MongoDB / Mongoose)

Top-level collections: **User**, **Org**, **Company**, **Opportunity**,
**SharedView**, **DismissedAlert**, **PushSub**, **ResetToken**,
**InviteToken**, **Activity**, **ReminderLog**, **RegulatoryAlert**.
`Document` and `Agent` are *embedded* subdocuments inside `Company` — not
separate collections.

- **User**: `email` (unique), `password` (bcrypt hash), `name`, `role` (`owner`/`admin`/`staff`), `orgId` (ref Org)
- **Org**: `ownerId` (ref User), `name`, `tier` (`starter`/`pro`/`business`/`enterprise`), `logoUrl`, `notifyEmail`, `notifyWhatsapp`, `seats[]` (`{userId, email, role, invitedAt, accepted}`), Paystack fields (`paystackCustomerCode`, `subscriptionCode`, `subscriptionStatus`, `subscriptionPlan`, `nextPaymentDate`)
- **Company**: `orgId`, `userId`, `name`, `rcNumber`, `industry`, `taxId`, `businessType`, `age`, `contact`, `address`, `pensionId`, `itfId`, `nsitfId`, `logoUrl`, `notes`, `documents[]` (embedded `DocumentSchema`), `agents[]` (embedded `AgentSchema`)
  - **DocumentSchema**: `name`, `category`, `status` (`missing`/`available`/`expired`/`in-progress`/`submitted`), `required`, `expiryDate`, `issueDate`, `files[]` (`{id, name, uploadedAt, size, url, version}` — `url` is a base64 data URI, not a real storage URL; `version` auto-increments per upload to this document, existing files predating this field are treated as their position in upload order by the frontend), `notes`, `agentId`, `owner`
  - **AgentSchema**: `name`, `role`, `agency`, `phone`, `email`, `whatsapp`, `notes`, `industries[]`
- **Opportunity**: `companyId`, `title`, `client`, `type` (`government`/`private`), `deadline`, `requiredDocs[]`, `submittedDocs[]`, `status` (`drafting`/`ready`/`submitted`/`won`/`lost`), `completionPercent`, `notes`
- **SharedView**: `companyId`, `token` (unique), `label`, `agentId`, `docIds[]`, `industries[]`, `canComment`, `expiresAt`
- **DismissedAlert**: `userId`, `fingerprint`
- **PushSub**: `userId`, `subscription` (raw browser PushSubscription object)
- **ResetToken**: `userId`, `token`, `expiresAt`, `used`
- **InviteToken**: `orgId`, `email`, `role`, `token` (unique), `expiresAt`, `accepted`
- **Activity**: `orgId`, `userId`, `userName`, `companyId`, `companyName`, `action`, `detail`, `createdAt`
- **ReminderLog**: `orgId`, `fingerprint` (`companyId-docId-urgency`), `lastSentAt` — throttles the expiry-reminder cron
- **RegulatoryAlert**: `title`, `link` (unique), `source`, `publishedAt`, `fetchedAt` — populated by the regulatory-news cron, capped at ~200 most recent

## Env var audit

Method: grepped every `process.env.*` reference in `server.js` (the only
backend file — the frontend uses none, `import.meta.env` has zero matches
anywhere) and diffed against `env` and `env.example`.

| Var | Used in code? | In `env`? | In `env.example`? | Status |
|---|---|---|---|---|
| `MONGO_URI` | Yes | Yes | Yes | OK |
| `JWT_SECRET` | Yes | Yes (⚠️ compromised, see below) | Yes | OK, but rotate the live value |
| `PORT` | Yes | Yes | Yes | OK |
| `BREVO_API_KEY` | Yes | **No** | **No** | Missing from both — added to `.env.example` this handover; almost certainly set directly in Render's dashboard (email is reportedly working in production per commit `3bfef71`), just never written back to a local file. **Confirm in Render → Environment.** |
| `SMTP_FROM` | Yes (email "from" address, falls back to a Brevo default) | No | No | Added to `.env.example`; optional, has a working fallback |
| `ADMIN_EMAILS` | Yes (comma-separated allowlist, bypasses all role/tier checks) | No | No | Added to `.env.example`. **Security-sensitive** — verify this is set narrowly in Render, not left empty-but-present or overly broad |
| `APP_URL` | Yes (base URL for email links) | No | No | Added to `.env.example`; has a hardcoded fallback to the current Render URL |
| `PAYSTACK_PUBLIC_KEY` | Yes | No | No | Added to `.env.example`; unconfigured — billing can't take payment yet |
| `PAYSTACK_SECRET_KEY` | Yes (webhook signature verification) | No | No | Added to `.env.example`; **while unset, the webhook accepts unsigned requests** |
| `PAYSTACK_PLAN_PRO_MONTHLY` / `_YEARLY`, `_BUSINESS_MONTHLY` / `_YEARLY`, `_ENTERPRISE_MONTHLY` / `_YEARLY` (6 vars) | Yes | No | No | Added to `.env.example` |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_EMAIL` | Yes | Yes | **No** | Added to `.env.example`. Push is still broken for a different reason — see below |
| `NODE_ENV` | Not read directly by app code, but Express's *own* built-in error handler and view-cache behavior key off it | Yes | Yes | Keep it set to `production` on Render regardless — it's not dead, just not explicitly read by name in `server.js` |
| `VITE_API_URL` | **No** — no `import.meta.env` usage exists anywhere in the repo; the frontend hardcodes `const API = '';` (same-origin relative fetches) | Was in the old `env` | Was in `.env.example` | **Dead config**, leftover from an abandoned Vite build path. Removed from `.env.example` in this handover; the local `env` file is untracked now so it wasn't touched, but it can be deleted there too whenever convenient |

Also flagged, not an env var: `server.js` does `const wp = await import('web-push')`
in the `/push/send` handler, but `web-push` is not listed in `package.json`
and was never `npm install`ed — so even with all three `VAPID_*` vars
correctly set (they are), every push send throws, is caught, and silently
warns to the console. **Fix:** `npm install web-push` and add it to
`package.json` dependencies, or accept push notifications as not-yet-shipped
and remove the dead code path.

## Scheduled jobs

Both run in-process via `node-cron` (no separate worker, no external
scheduler) — defined at the bottom of `server.js`, right before `app.listen`:

| Job | Schedule | What it does |
|---|---|---|
| `fetchRegulatoryUpdates()` | Every 6h, plus once ~10s after boot | Fetches Google News RSS server-side, dedupes into `RegulatoryAlert` by link, prunes beyond ~200 entries |
| `runExpiryReminders()` | Daily, 07:00 UTC | Finds expired/expiring-within-30-days documents per org, throttled via `ReminderLog` (max once per 3 days per document+status), emails + pushes a digest to the org owner and accepted admin/owner seats |

Because this runs in the same process as the web server, a Render free-tier
spin-down (after 15 min idle) means these jobs simply don't fire while the
service is asleep — they'll catch up next time a request wakes it, but
there's no guaranteed daily-at-07:00 delivery on the free tier. Worth
knowing if reminders feel unreliable in practice; the fix would be an
external cron hitting a `/cron/*` endpoint (e.g. a Render Cron Job or
UptimeRobot-style pinger) instead of relying on the process staying alive.

## How to run locally

```bash
git clone <repo-url>
cd compliancetrackerapp
npm install
cp env.example .env        # fill in at minimum MONGO_URI, JWT_SECRET
node server.js              # or: npm run dev  (nodemon, auto-restart)
# open http://localhost:5000
```

No build step. No test command exists yet (see Verification below).

## How to deploy

Production (`main` branch) auto-deploys to Render.com on push, per Render's
own dashboard configuration (not an in-repo `render.yaml` — there isn't one).
To confirm/change: Render dashboard → your service → **Settings** → **Build &
Deploy** → check "Auto-Deploy" is on and pointed at `main`. Build command:
none. Start command: `node server.js`.

`vercel.json` also exists in the repo root, configured to build `server.js`
via `@vercel/node`. As far as I can tell nothing currently deploys through
it — every other signal (env fallback URLs, both `.docx` handover docs, the
service worker cache name) points at Render as the one true host. Left in
place (not deleted) since removing live deploy config without confirming
it's truly unused is riskier than a stale file sitting there — see Known
Issues.

## Known issues

Security (cross-checked against `ComplianceHQ_Technical_Handover.docx`'s own
list — items marked **(fixed since)** were gaps in that doc that are no
longer gaps in the current code):
- **Fixed since:** rate limiting now exists on all `/auth/*` routes.
- **Fixed since:** JWT tokens now expire (7 days) with a refresh endpoint.
- **Fixed since:** server-side RBAC (`requireEditor`/`requireOwner`/`requireFeature`) is enforced on every write route, not just hidden in the UI.
- **Still open — CRITICAL:** the live `JWT_SECRET` value (`compliancetracker2024xK9mNpQr`) has been sitting in git history since the first commit. Rotate it in Render's environment now that it's public to anyone with repo access; also rotate the MongoDB Atlas password in the connection string for the same reason. See `BRANCHING.md`/this handover's own git history for the untracking fix — untracking stops *future* leaks, it does not erase the old value from history.
- **Still open:** CORS is fully open (`app.use(cors())`, no origin restriction).
- **Still open:** no MIME-type validation on uploaded files — anything under the size cap is accepted and stored as-is.
- **Still open:** no `helmet`/security-headers middleware.
- **Still open:** Paystack webhook accepts unsigned requests while `PAYSTACK_SECRET_KEY` is unset (see Env Var Audit).
- **New since that doc, worth knowing:** the `ADMIN_EMAILS` bypass. Sound in principle (support/dev access) but confirm the Render-side value is tight.

Correctness / other:
- **Fixed:** file-size error message said "max 5MB" but the actual check was `> 7,000,000` bytes — message now says "max 7MB" (both the API error and the upload-button label in `app.html`).
- **Fixed:** `web-push` package is now an actual dependency — push notifications send instead of silently no-op'ing.
- **Fixed:** `mongoose.connect()` had no `.catch()` — an unreachable `MONGO_URI` crashed the *entire process* about 30s later via an unhandled rejection (Mongoose's server-selection timeout), instead of just logging and letting Express keep serving static pages. Found while boot-testing against a deliberately-wrong local Mongo URI during this round's verification. Now logs and keeps running.
- **Fixed:** Regulatory Updates no longer depends on a free, unauthenticated third-party CORS proxy (`api.allorigins.win`) with no SLA — the feed is now fetched server-side on a schedule and served from `/regulatory-alerts`. See Scheduled Jobs.
- `public/icons/` folder still doesn't exist — `manifest.json` and `sw.js` reference `icon-192.png`, `icon-512.png`, `badge-72.png` that aren't there; PWA install icon and push notification icon are both still broken/missing. Both `.docx` handover docs already called this out; needs actual icon artwork, out of scope for a code-only pass.
- Files are stored as base64 strings inside MongoDB `Company` documents. MongoDB's hard document size limit is 16MB; enough uploaded files (now compounded by every version being kept, not just the latest) on one company will eventually hit it. No file-storage service (S3/Cloudinary) is wired up.
- No CI configured (no `.github/workflows`) and no automated test suite — see Verification below.
- The in-process cron jobs (regulatory fetch, expiry reminders) don't run while a Render free-tier instance is spun down from inactivity — see Scheduled Jobs above.

## Verification (what was and wasn't actually tested)

For the "expand app features" round (push fix, reminders cron, server-side
regulatory monitoring, document versioning, data export), verification was
done in a sandboxed dev environment with two real network restrictions worth
knowing about — confirmed via the sandbox's own proxy status endpoint, not
guessed:
- Outbound requests to `news.google.com`/`www.google.com` are denied at the
  gateway level in that sandbox.
- Downloading a MongoDB binary for a local/in-memory test database
  (`mongodb-memory-server`, tried and then removed again) is also denied.

Neither restriction applies on Render — both are specific to that one
development sandbox. What was actually verified there instead:
- `node --check server.js` — syntax valid
- Server boots and serves both static and public API routes correctly, with
  and without a reachable MongoDB
- All inline `<script>` blocks in `public/app.html` parse without syntax
  errors (checked by extracting and `new Function()`-compiling each one)
- A real headless-Chromium pass (Playwright) over `/`, `/app`, `/about`,
  `/contact` — correct page titles, no uncaught page errors, and the new
  frontend functions (`openDocFiles`, `exportAccountData`,
  `_loadRegulatoryNews`) are defined and reachable in the page's JS scope
- The RSS-parsing logic (`fetchRegulatoryUpdates`'s use of `fast-xml-parser`)
  verified against a realistic synthetic Google News RSS sample (CDATA
  titles, `<source url="...">` attributes, etc.) — extracts title/link/
  source/date correctly
- Found and fixed a real, pre-existing bug in the process of testing this
  (the `mongoose.connect()` crash described in Known Issues) — it wasn't
  introduced by this round's changes, but blocked testing until fixed

**Not verified end-to-end** because they need a reachable MongoDB and/or
live network the sandbox didn't have: the reminder cron actually sending a
real email/push, the regulatory-alerts cron populating real data from a live
fetch, document version numbers persisting correctly across multiple real
uploads, and the data-export endpoint's output against real org data.
**Before merging to `main`, exercise these against a real deploy (or local
MongoDB) — sign up, add a company with an already-expired document, trigger
the reminder cron manually, and confirm an email/push actually arrives; hit
`/regulatory-alerts` after the first scheduled fetch and confirm real items
appear; upload two files to the same document and confirm both show up with
correct version numbers; click Export Data as an org owner and confirm the
downloaded JSON is complete.**

## Suggested next steps

Roughly in priority order:
1. Rotate `JWT_SECRET` and the MongoDB Atlas password (both are in git history in plaintext).
2. Run the manual verification checklist above against a real deploy before merging.
3. Create the missing PWA icons.
4. When ready to take payment: set `PAYSTACK_SECRET_KEY`/`PAYSTACK_PUBLIC_KEY`/plan codes and finish wiring up real billing (everything server-side is ready and waiting) — deliberately deferred this round.
5. Add a CI workflow (even just `npm install && node -c server.js` as a smoke check) and wire it into the `main`/`staging` branch protection rules described in `BRANCHING.md`.
6. Add MIME-type validation on file uploads and consider moving file storage off base64-in-Mongo (more pressing now that every file version is kept, not just the latest).
7. Tighten CORS to the actual production origin.
8. If daily reminder delivery needs to be reliable on Render's free tier, move the cron trigger to an external pinger (Render Cron Job / UptimeRobot hitting a dedicated endpoint) instead of relying on the process staying warm.
