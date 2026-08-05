# Feature Catalog

A note on the history here first, because it changes how to read the commit
references below: this repo's **first commit** (`623c204`, 2026-05-27) already
contained a fully-built 1109-line `server.js` (auth, orgs, billing, documents,
bids, sharing, activity log — essentially everything in the "Core platform"
section below) plus most of the frontend. That baseline wasn't built
incrementally in *this* repo's history — it was imported whole, most likely
from earlier work in a different environment. The 49 commits since then are
real, incremental, and are cited per-feature below.

Status definitions used throughout:
- **Live** — works today against the credentials currently in `env`/Render, no further setup needed.
- **Partial** — code path exists and runs, but degrades or silently no-ops without something that isn't configured.
- **Unconfigured** — code path exists but the required key/secret is absent everywhere I checked (`env`, `.env.example`, `vercel.json`); will error or refuse.

---

## Core platform (baseline, commit `623c204`)

### Multi-tenant auth & organizations
Email/password signup and login (bcrypt-hashed, JWT 7-day tokens with a
silent refresh endpoint), one `Org` (workspace) per owner, role-based seats
(`owner` / `admin` / `staff`), team invites by email with 7-day tokens,
password reset with 1-hour single-use tokens, and a full account-deletion
flow that cascades through every collection. Also a hidden `ADMIN_EMAILS`
env-controlled bypass that gives listed accounts every feature regardless of
tier/role — intended for developer/support access.
**Status:** Live. **Detail:** `MASTER_DOCUMENT.md` → API Reference / Auth, / Org.

### Company & document tracker
Each org manages multiple `Company` records (RC number, industry, tax/pension/
ITF/NSITF IDs); each company has an embedded array of compliance `Document`s
(name, category, status, expiry/issue dates, notes, assigned agent, uploaded
files). Fifteen default documents (CAC certs, TCC, NSITF, pension, audited
financials, etc.) are auto-seeded on company creation.
**Status:** Live.

### File uploads
Base64-encoded file attachments on documents, capped at ~7MB per upload
(the error message says "max 5MB" — see Known Issues in `MASTER_DOCUMENT.md`).
Added-to in commit `b1dd872` (2026-05-27), which added the view/download UI
for already-uploaded files.
**Status:** Live, but stores files as base64 inside MongoDB documents — see
scaling caveat in `MASTER_DOCUMENT.md` → Known Issues.

### Agents & contacts
Per-company address book of the external people (CAC agents, tax consultants,
pension administrators) who handle renewals — phone/email/WhatsApp, linkable
to specific documents.
**Status:** Live.

### Bid / tender tracker
`Opportunity` records per company (client, deadline, required vs. submitted
docs, status funnel: drafting → ready → submitted → won/lost) plus a
readiness percentage.
**Status:** Live (gated to Pro tier and above — see Tiers & billing below).

### Shareable document links
Tokenized, no-login public links (`/share/:token`) scoped to chosen documents
or categories, with optional expiry — for sending status to a procurement
officer or agent without giving them an account.
**Status:** Live (Pro tier and above).

### Activity log
Every write operation (doc added/updated/deleted, file uploaded, company/bid
created, agent added) is logged per-org with actor name and a human-readable
detail string; surfaced as the last 50 events.
**Status:** Live (Business tier and above).

### Tiered billing model (Starter/Pro/Business/Enterprise)
Feature flags and company/seat limits are enforced **server-side** per tier
(`requireFeature` middleware) — this is stricter than what the older
`ComplianceHQ_Technical_Handover.docx` describes ("RBAC frontend-only"); that
gap has since been closed in code.
**Status:** Enforcement is live; actually taking payment is not — see next.

### Paystack subscription billing
Webhook handler (`/webhooks/paystack`) for `charge.success`,
`subscription.create`, `invoice.payment_failed`, `subscription.disable`,
`invoice.update`, with HMAC-SHA512 signature verification, plus explicit
`tier` validation and `runValidators: true` on every DB write it makes.
Frontend loads `js.paystack.co/v1/inline.js` to launch payment.
**Status:** Unconfigured, and explicitly deferred — when scoping the "expand
app features" round, Paystack setup was intentionally excluded ("remove
paystack for now") to focus on finishing already-half-built features
instead. None of `PAYSTACK_PUBLIC_KEY`, `PAYSTACK_SECRET_KEY`, or any
`PAYSTACK_PLAN_*` code are set in `env` or `.env.example`, so nobody can
currently pay. **This is now safe to point at a real Paystack account once
configured** — a later security audit round found and fixed a critical gap
where the webhook accepted unsigned requests entirely while unconfigured
(it now fails closed with a 503 instead); see `MASTER_DOCUMENT.md` →
Security audit round.

### Push notifications (Web Push / VAPID)
Service worker (`public/sw.js`) subscribes the browser and displays alerts;
`/push/subscribe`, `/push/send`, `/push/vapid-public-key` on the backend.
**Status:** Live as of the "expand app features" round — `web-push` is now a
real dependency (previously dynamically `import()`ed but never installed, so
every send silently no-op'd; see `MASTER_DOCUMENT.md` history). Note this was
verified by code/dependency inspection, not an end-to-end push received on a
real device — see Verification caveats in `MASTER_DOCUMENT.md`.
Separately, `manifest.json` and `sw.js` still reference `/icons/icon-192.png`,
`/icons/icon-512.png`, and `/icons/badge-72.png`, none of which exist in
`public/` — PWA "add to home screen" and notification icons are both still
broken. Both the ELI5 and Technical Handover docs already flagged the missing
icons; still unresolved (out of scope for this round — needs actual icon
artwork, not code).

### Scheduled expiry reminders
Daily cron (07:00 UTC) scans every org's documents for expired or
expiring-within-30-days status and sends one digest email (Brevo) + one push
notification per org to the owner and any accepted admin/owner seats. A
`ReminderLog` entry throttles a given document+status pair to at most one
notification every 3 days, so an unrenewed document doesn't re-alert daily
forever. Added in the "expand app features" round — this is what turns the
existing alerting from "only when someone opens the app" into proactive.
**Status:** Live in the sense that the code path runs and is wired to the
same `sendEmail`/push infrastructure the rest of the app already uses and
depends on the same config (unconfigured `BREVO_API_KEY` = console-log
fallback, same as everywhere else). Not verified against a live send in this
round — see Verification caveats in `MASTER_DOCUMENT.md`.

### Regulatory Updates — now server-side
Previously: client-side fetch to Google News RSS through a free,
unauthenticated third-party CORS proxy (`api.allorigins.win`), re-fetched by
every visitor's browser and cached per-day in `localStorage`. Now: a cron job
on the server fetches the same feed directly (no CORS restriction applies
server-to-server), dedupes by article link into a `RegulatoryAlert`
collection, and the frontend calls the new `GET /regulatory-alerts` endpoint
instead. Fixes the fragile-third-party-dependency issue flagged in the first
handover round. **Status:** Code is correct (XML-parsing logic verified
against a realistic Google News RSS sample), but the live fetch itself
couldn't be exercised from this development sandbox — its outbound network
policy blocks `news.google.com` at the gateway level (confirmed via the
proxy's own status endpoint, not a guess). This is a sandbox restriction, not
a production one — Render has no such restriction. **Verify the first live
fetch after deploying.**

### Document version history
Uploaded files were always kept (uploading a new one never deleted the old),
but the UI showed them as a flat list with no ordering. Each file now gets a
`version` number (existing files without one fall back to their position in
upload order), and the file-viewer modal shows the newest as "Latest" with
older ones grouped under a "Version history" header.
**Status:** Live.

### Data export (account-level, GDPR-style)
`GET /account/export` (owner-only) returns every company, document
(including uploaded files — they're base64, so this really is "all your
data"), opportunity, and activity-log entry for the org as one JSON file. A
button in Workspace → Security triggers the browser download.
**Status:** Live.

---

## Frontend / UX iterations (post-baseline commits)

| Feature | Commit(s) | Status |
|---|---|---|
| About / Contact / Privacy / Terms pages | `7bc5f49`, `5270a21` | Live (static) |
| Branded HTML password-reset email | `02e30e5` | Live, but see Email below |
| Email sender switched from Gmail SMTP (`nodemailer`) to Brevo's HTTP API — works around Render blocking outbound SMTP ports | `3bfef71`, `a36fa54`, `6d8085e`, `cd1c11e`, `9034bad`, `32c089c`, `69aa978` | Partial — see Email below |
| Dark mode (toggle + persistence across every page) | `2691cfe`, `730c471`, `fa15e66`, `3624f65`, `baa5f65`, `2b6d157`, `dc9167c`, `231e420`, `fd920c9`/`9345bb1`, `d884a0d`/`5c6f968` | Live |
| Mobile layout overhaul (dashboard, doc cards, calendar, filters, pricing, workspace) | `7b93259`, `0b3dced`/`41ca704`, `24951d7`, `fd920c9`/`9345bb1`, `d884a0d`/`5c6f968` | Live |
| Dashboard load performance — parallelised API calls via `Promise.all` | `eca4d74` | Live |
| Document file viewer (view/download from doc list) | `b1dd872` | Live |
| Workspace UI cleanup: single topbar title, collapsible panels, bulk delete, Plans section reorder | `52245bd`, `8e8f1e6`, `d884a0d`/`5c6f968` | Live |
| Category download as ZIP (via `jszip` CDN) | `24951d7` | Live |
| Pricing tier copy/limits update | `0acb79e` | Live |
| Onboarding walkthrough, expiry notifications, bulk CSV import (via SheetJS CDN) | `36a6d1e` | Live |
| Document Templates library — links out to CAC/FIRS/NSITF/PenCom/BPP/NAFDAC/etc. official portals | `8a51df6`, `1281586` | Live (static links, no API) |
| Regulatory Updates — live Nigeria compliance news feed, pulled client-side from Google News RSS through the free `api.allorigins.win` CORS proxy, cached in `localStorage` per day | `8a51df6`, `1281586` | Live, but depends on a free third-party proxy with no SLA — see `MASTER_DOCUMENT.md` → Known Issues |
| Product pitch deck (`public/pitch.html`) | `49db700`, `e098317` | Live (marketing asset, not app functionality) |

---

## Email (cuts across several rows above)

Password resets and team invites both call the same `sendEmail()` helper,
which posts to Brevo's HTTP API (`api.brevo.com/v3/smtp/email`) if
`BREVO_API_KEY` is set, and otherwise just `console.log`s the email instead of
sending it (dev-mode fallback).
**Status:** Unconfigured, as far as this repo's files show — `BREVO_API_KEY`
and `SMTP_FROM` appear in neither `env` nor `.env.example`. Since the commit
history (`3bfef71`) describes this as fixed and working in production, the
key is almost certainly set directly in Render's environment dashboard and
was just never written back into either local env file — flagged as
undocumented-but-probably-live in `MASTER_DOCUMENT.md` → Env Var Audit.
`nodemailer` (the old Gmail-SMTP path this replaced) has been removed from
`package.json` as dead weight — see the "Remove dead prototype scaffolding"
commit.

---

## Removed as dead code (see git history on this branch)

`1-file-upload.jsx`, `3-filter-search.jsx`, `4-rules-engine.js`,
`5-bid-checklist.jsx`, `compliance-tracker.jsx`, and `IMPLEMENTATION_GUIDE.md`
described an earlier React-based prototype (pointing at a hardcoded
`https://compliancetrackerapp.onrender.com` API base) that was never wired
into anything the app actually serves — `public/app.html` (plain JS, same-
origin fetches) is what's deployed. Removed rather than left as confusing
dead weight; full detail in the removal commit message.

## Further detail

- Full API route list and DB schemas: `MASTER_DOCUMENT.md`
- Branching/release process for future feature work: `BRANCHING.md`
- Product framing, competitor comparison, plain-English feature tour:
  `ComplianceHQ_ELI5_Guide.docx` (still useful for the *why*; written
  2026-04-21, so treat specific claims about what's configured as outdated —
  `MASTER_DOCUMENT.md` is the current source of truth for that)
- Prior technical handover snapshot: `ComplianceHQ_Technical_Handover.docx`
  (same caveat — written before the Brevo email switch, rate limiting, and
  JWT expiry were added, all of which it lists as gaps)
