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
| Push | Web Push / VAPID | Standard browser push, no vendor lock-in — but see Known Issues, the `web-push` package isn't actually installed |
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
| POST | `/companies/:companyId/documents/:docId/files` | Base64 body, rejected above 7,000,000 chars (error message says "max 5MB" — inconsistent, see Known Issues) |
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
**InviteToken**, **Activity**. `Document` and `Agent` are *embedded*
subdocuments inside `Company` — not separate collections.

- **User**: `email` (unique), `password` (bcrypt hash), `name`, `role` (`owner`/`admin`/`staff`), `orgId` (ref Org)
- **Org**: `ownerId` (ref User), `name`, `tier` (`starter`/`pro`/`business`/`enterprise`), `logoUrl`, `notifyEmail`, `notifyWhatsapp`, `seats[]` (`{userId, email, role, invitedAt, accepted}`), Paystack fields (`paystackCustomerCode`, `subscriptionCode`, `subscriptionStatus`, `subscriptionPlan`, `nextPaymentDate`)
- **Company**: `orgId`, `userId`, `name`, `rcNumber`, `industry`, `taxId`, `businessType`, `age`, `contact`, `address`, `pensionId`, `itfId`, `nsitfId`, `logoUrl`, `notes`, `documents[]` (embedded `DocumentSchema`), `agents[]` (embedded `AgentSchema`)
  - **DocumentSchema**: `name`, `category`, `status` (`missing`/`available`/`expired`/`in-progress`/`submitted`), `required`, `expiryDate`, `issueDate`, `files[]` (`{id, name, uploadedAt, size, url}` — `url` is a base64 data URI, not a real storage URL), `notes`, `agentId`, `owner`
  - **AgentSchema**: `name`, `role`, `agency`, `phone`, `email`, `whatsapp`, `notes`, `industries[]`
- **Opportunity**: `companyId`, `title`, `client`, `type` (`government`/`private`), `deadline`, `requiredDocs[]`, `submittedDocs[]`, `status` (`drafting`/`ready`/`submitted`/`won`/`lost`), `completionPercent`, `notes`
- **SharedView**: `companyId`, `token` (unique), `label`, `agentId`, `docIds[]`, `industries[]`, `canComment`, `expiresAt`
- **DismissedAlert**: `userId`, `fingerprint`
- **PushSub**: `userId`, `subscription` (raw browser PushSubscription object)
- **ResetToken**: `userId`, `token`, `expiresAt`, `used`
- **InviteToken**: `orgId`, `email`, `role`, `token` (unique), `expiresAt`, `accepted`
- **Activity**: `orgId`, `userId`, `userName`, `companyId`, `companyName`, `action`, `detail`, `createdAt`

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
- File-size error message says "max 5MB" but the actual check is `> 7,000,000` bytes.
- `web-push` package used but not installed — push notifications silently don't send (see Env Var Audit).
- `public/icons/` folder doesn't exist — `manifest.json` and `sw.js` reference `icon-192.png`, `icon-512.png`, `badge-72.png` that aren't there; PWA install icon and push notification icon will both be broken/missing. Both `.docx` handover docs already called this out; still unresolved.
- Files are stored as base64 strings inside MongoDB `Company` documents. MongoDB's hard document size limit is 16MB; enough uploaded files on one company will eventually hit it. No file-storage service (S3/Cloudinary) is wired up.
- Regulatory Updates news feed depends on a free, unauthenticated third-party CORS proxy (`api.allorigins.win`) with no SLA — if it goes down or rate-limits, the feed silently falls back (check the `catch` block in `public/app.html` around line 4568) rather than erroring loudly.
- No CI configured (no `.github/workflows`) and no automated test suite — see Verification below.

## Suggested next steps

Roughly in priority order:
1. Rotate `JWT_SECRET` and the MongoDB Atlas password (both are in git history in plaintext).
2. Set `PAYSTACK_SECRET_KEY` before this app is exposed to real traffic — the webhook is currently unauthenticated.
3. Either install `web-push` properly or pull the dead push-send code path.
4. Create the missing PWA icons.
5. Decide Paystack public key + plan codes and finish wiring up real billing (everything server-side is ready and waiting).
6. Add a CI workflow (even just `npm install && node -c server.js` as a smoke check) and wire it into the `main`/`staging` branch protection rules described in `BRANCHING.md`.
7. Add MIME-type validation on file uploads and consider moving file storage off base64-in-Mongo.
8. Tighten CORS to the actual production origin.
