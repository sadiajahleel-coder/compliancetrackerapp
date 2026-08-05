// server.js — ComplianceHQ v4 — Full Feature Build
import express from 'express';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import cors from 'cors';
import dotenv from 'dotenv';
import helmet from 'helmet';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import crypto from 'crypto';
import rateLimit from 'express-rate-limit';
import cron from 'node-cron';
import { XMLParser } from 'fast-xml-parser';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

dotenv.config();
const app = express();
app.set('trust proxy', 1);
// contentSecurityPolicy is explicitly off: public/app.html is one large
// file full of inline <script> blocks and inline onclick="" handlers
// (no build step, no nonces), plus a few external CDN scripts (Paystack,
// SheetJS, JSZip). Helmet's default CSP would block all of that and break
// the app outright. A real CSP retrofit here means moving to nonces/hashes
// for every inline handler — a much bigger frontend change, not a header
// tweak — tracked as a follow-up, not attempted here. Every other helmet
// default (HSTS, X-Content-Type-Options, frameguard/X-Frame-Options,
// Referrer-Policy, etc.) is left on.
app.use(helmet({ contentSecurityPolicy: false }));
app.use('/webhooks/paystack', express.raw({ type: 'application/json' }));
app.use(express.json({ limit: '20mb' }));
app.use(cors());
// Serve static files — HTML files are never cached so deploys take effect immediately
app.use(express.static(join(__dirname, 'public'), {
  setHeaders(res, filePath) {
    if (filePath.endsWith('.html')) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
    }
  }
}));

// Explicit root route — always serves the marketing homepage
app.get('/', (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.sendFile(join(__dirname, 'public', 'index.html'));
});


// No .catch() here previously meant an unreachable MONGO_URI crashed the
// whole process ~30s later (Mongoose's server-selection timeout) via an
// unhandled rejection, instead of just logging and letting Express keep
// serving static pages. Found while testing against a deliberately-wrong
// local URI — see MASTER_DOCUMENT.md > Known Issues.
mongoose.connect(process.env.MONGO_URI || 'mongodb://localhost:27017/compliance-tracker')
  .catch(err => console.error('[mongo] connection error:', err.message));

// ══════════════════════════════════════════════
// RATE LIMITERS
// ══════════════════════════════════════════════
// Login: max 10 attempts per 15 min per IP — blocks brute-force password guessing
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many login attempts. Please wait 15 minutes before trying again.' },
  skipSuccessfulRequests: true, // only count failed attempts toward the limit
});

// Forgot password: max 5 per 30 min — prevents email spam abuse
const forgotPasswordLimiter = rateLimit({
  windowMs: 30 * 60 * 1000,
  max: 5,
  message: { error: 'Too many password reset requests. Please wait 30 minutes.' },
});

// General auth: max 20 per 15 min per IP for all other auth routes
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: { error: 'Too many requests. Please slow down.' },
});

// ══════════════════════════════════════════════
// EMAIL HELPER — uses Brevo HTTP API (no SMTP ports needed)
// ══════════════════════════════════════════════
async function sendEmail({ to, subject, html }) {
  if (!process.env.BREVO_API_KEY) {
    console.log(`[EMAIL - dev mode] To: ${to} | Subject: ${subject}`);
    return;
  }
  try {
    console.log(`[EMAIL] Sending to: ${to} via Brevo API`);
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'accept': 'application/json',
        'api-key': process.env.BREVO_API_KEY,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        sender: { name: 'ComplianceHQ', email: process.env.SMTP_FROM || 'no-reply@compliancehq.brevo.com' },
        to: [{ email: to }],
        subject,
        htmlContent: html,
      }),
    });
    const data = await res.json();
    if (res.ok) {
      console.log(`[EMAIL] Sent successfully. MessageId: ${data.messageId}`);
    } else {
      console.error('[EMAIL] FAILED:', JSON.stringify(data));
    }
  } catch(e) { console.error('[EMAIL] FAILED:', e.message); }
}

// ══════════════════════════════════════════════
// TIERS + FEATURE FLAGS
// ══════════════════════════════════════════════
const FEATURES = {
  document_tracker:  ['starter','pro','business','enterprise'],
  document_upload:   ['starter','pro','business','enterprise'],
  alerts:            ['starter','pro','business','enterprise'],
  reminders:         ['starter','pro','business','enterprise'],
  shared_views:      ['pro','business','enterprise'],
  bid_tracker:       ['pro','business','enterprise'],
  compliance_report: ['pro','business','enterprise'],
  calendar:          ['pro','business','enterprise'],
  agent_management:  ['pro','business','enterprise'],
  team_seats:        ['pro','business','enterprise'],
  activity_log:      ['business','enterprise'],
  priority_support:  ['enterprise'],
};

const TIERS = {
  starter:    { name:'Starter',    price:0,      companies:3,   seats:1,   label:'Free',         features:['document_tracker','document_upload','alerts','reminders'] },
  pro:        { name:'Pro',        price:12000,   companies:5,   seats:4,   label:'₦12,000/mo',   features:['document_tracker','document_upload','alerts','reminders','shared_views','bid_tracker','compliance_report','calendar','agent_management','team_seats'] },
  business:   { name:'Business',   price:20000,   companies:15,  seats:10,  label:'₦20,000/mo',   features:['document_tracker','document_upload','alerts','reminders','shared_views','bid_tracker','compliance_report','calendar','agent_management','team_seats','activity_log'] },
  enterprise: { name:'Enterprise', price:50000,   companies:999, seats:999, label:'₦50,000/mo',   features:Object.keys(FEATURES) },
};

function tierHasFeature(tier, feature) {
  return (FEATURES[feature] || []).includes(tier || 'starter');
}

// ══════════════════════════════════════════════
// SCHEMAS
// ══════════════════════════════════════════════
const UserSchema = new mongoose.Schema({
  email:     { type: String, unique: true, required: true },
  password:  { type: String, required: true },
  name:      String,
  role:      { type: String, enum: ['owner','admin','staff'], default: 'owner' },
  orgId:     { type: mongoose.Schema.Types.ObjectId, ref: 'Org' },
  createdAt: { type: Date, default: Date.now },
});

const OrgSchema = new mongoose.Schema({
  ownerId:              { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  name:                 String,
  tier:                 { type: String, enum: Object.keys(TIERS), default: 'starter' },
  logoUrl:              String,
  notifyEmail:          String,
  notifyWhatsapp:       String,
  seats:                [{ userId: mongoose.Schema.Types.ObjectId, email: String, role: String, invitedAt: Date, accepted: { type: Boolean, default: false } }],
  // Paystack subscription tracking
  paystackCustomerCode: String,   // CUS_xxxxxxxxxx
  subscriptionCode:     String,   // SUB_xxxxxxxxxx
  subscriptionStatus:   { type: String, enum: ['active','cancelled','non-renewing','attention','completed',''], default: '' },
  subscriptionPlan:     String,   // plan code e.g. PLN_xxxxxxxxxx
  nextPaymentDate:      Date,
  createdAt:            { type: Date, default: Date.now },
});

const DocumentSchema = new mongoose.Schema({
  name:       String,
  category:   String,
  status:     { type: String, enum: ['missing','available','expired','in-progress','submitted'], default: 'missing' },
  required:   Boolean,
  expiryDate: Date,
  issueDate:  Date,
  files:      [{ id: String, name: String, uploadedAt: Date, size: Number, url: String, version: Number }],
  notes:      String,
  agentId:    String,
  owner:      String,
});

const AgentSchema = new mongoose.Schema({
  name: { type: String, required: true },
  role: String, agency: String, phone: String,
  email: String, whatsapp: String, notes: String,
  industries: [String],
});

const SharedViewSchema = new mongoose.Schema({
  companyId:  { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true },
  token:      { type: String, unique: true, required: true },
  label: String, agentId: String, docIds: [String], industries: [String],
  canComment: { type: Boolean, default: false },
  expiresAt: Date, createdAt: { type: Date, default: Date.now },
});

const CompanySchema = new mongoose.Schema({
  orgId:        { type: mongoose.Schema.Types.ObjectId, ref: 'Org', required: true },
  userId:       { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  name:         { type: String, required: true },
  rcNumber:     String, industry: String, taxId: String, businessType: String,
  age: Number, contact: String, address: String,
  pensionId: String, itfId: String, nsitfId: String, logoUrl: String, notes: String,
  documents: [DocumentSchema], agents: [AgentSchema],
  createdAt: { type: Date, default: Date.now },
});

const OpportunitySchema = new mongoose.Schema({
  companyId:     { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true },
  title: String, client: String,
  type:          { type: String, enum: ['government','private'], default: 'government' },
  deadline: Date, requiredDocs: [String], submittedDocs: [String],
  status:        { type: String, enum: ['drafting','ready','submitted','won','lost'], default: 'drafting' },
  completionPercent: Number, notes: String,
  createdAt: { type: Date, default: Date.now },
});

const DismissedAlertSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  fingerprint: String, dismissedAt: { type: Date, default: Date.now },
});

const PushSubSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  subscription: Object, createdAt: { type: Date, default: Date.now },
});

const ResetTokenSchema = new mongoose.Schema({
  userId:    { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  token:     { type: String, required: true },
  expiresAt: { type: Date, required: true },
  used:      { type: Boolean, default: false },
});

const InviteTokenSchema = new mongoose.Schema({
  orgId:     { type: mongoose.Schema.Types.ObjectId, ref: 'Org', required: true },
  email: String, role: String,
  token:     { type: String, required: true, unique: true },
  expiresAt: { type: Date, required: true },
  accepted:  { type: Boolean, default: false },
});

const ActivitySchema = new mongoose.Schema({
  orgId:       { type: mongoose.Schema.Types.ObjectId, ref: 'Org' },
  userId:      { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  userName:    String,
  companyId:   mongoose.Schema.Types.ObjectId,
  companyName: String,
  action:      String,
  detail:      String,
  createdAt:   { type: Date, default: Date.now },
});

// Throttles the expiry-reminder cron so the same document/status doesn't
// re-notify every single day it stays expired/expiring.
const ReminderLogSchema = new mongoose.Schema({
  orgId:       { type: mongoose.Schema.Types.ObjectId, ref: 'Org', required: true },
  fingerprint: String,
  lastSentAt:  { type: Date, default: Date.now },
});

// Server-fetched Nigerian regulatory news, deduped by article link.
// Replaces the old client-side fetch-through-a-public-CORS-proxy approach.
const RegulatoryAlertSchema = new mongoose.Schema({
  title:       String,
  link:        { type: String, unique: true },
  source:      String,
  publishedAt: Date,
  fetchedAt:   { type: Date, default: Date.now },
});

const User           = mongoose.model('User', UserSchema);
const Org            = mongoose.model('Org', OrgSchema);
const Company        = mongoose.model('Company', CompanySchema);
const Opportunity    = mongoose.model('Opportunity', OpportunitySchema);
const SharedView     = mongoose.model('SharedView', SharedViewSchema);
const DismissedAlert = mongoose.model('DismissedAlert', DismissedAlertSchema);
const PushSub        = mongoose.model('PushSub', PushSubSchema);
const ResetToken     = mongoose.model('ResetToken', ResetTokenSchema);
const InviteToken    = mongoose.model('InviteToken', InviteTokenSchema);
const Activity       = mongoose.model('Activity', ActivitySchema);
const ReminderLog    = mongoose.model('ReminderLog', ReminderLogSchema);
const RegulatoryAlert = mongoose.model('RegulatoryAlert', RegulatoryAlertSchema);

// ── Developer / admin bypass ─────────────────────────────────────────────────
// Any email listed in ADMIN_EMAILS (comma-separated) gets all features unlocked
// and bypasses all role and tier checks. Set in Render env vars.
const ADMIN_EMAILS = new Set(
  (process.env.ADMIN_EMAILS || '').split(',').map(e => e.trim().toLowerCase()).filter(Boolean)
);
function isAdminUser(email) {
  return email && ADMIN_EMAILS.has(email.toLowerCase());
}

// ══════════════════════════════════════════════
// MIDDLEWARE
// ══════════════════════════════════════════════
const authenticate = async (req, res, next) => {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'No token' });
  try {
    const d = jwt.verify(token, process.env.JWT_SECRET || 'secret');
    req.userId = d.id; req.orgId = d.orgId;
    const user = await User.findById(d.id).select('role email');
    req.userRole  = user?.role  || 'owner';
    req.userEmail = user?.email || '';
    req.isAdmin   = isAdminUser(req.userEmail); // true = all gates bypassed
    next();
  } catch { res.status(401).json({ error: 'Invalid token' }); }
};

const requireOrg = async (req, res, next) => {
  if (!req.orgId) return res.status(403).json({ error: 'No organisation — please sign in again.' });
  const org = await Org.findById(req.orgId);
  if (!org) return res.status(403).json({ error: 'Organisation not found.' });
  req.org = org; next();
};

// Require owner or admin role — bypassed for developer accounts
const requireEditor = (req, res, next) => {
  if (req.isAdmin) return next();
  if (!['owner','admin'].includes(req.userRole)) {
    return res.status(403).json({ error: 'You do not have permission to perform this action. Contact your workspace owner.' });
  }
  next();
};

// Require owner role — bypassed for developer accounts
const requireOwner = (req, res, next) => {
  if (req.isAdmin) return next();
  if (req.userRole !== 'owner') {
    return res.status(403).json({ error: 'Only the workspace owner can perform this action.' });
  }
  next();
};

// requireFeature — bypassed entirely for developer accounts
function requireFeature(feature) {
  return (req, res, next) => {
    if (req.isAdmin) return next();
    const tier = req.org?.tier || 'starter';
    if (!tierHasFeature(tier, feature)) {
      return res.status(403).json({
        error: `This feature requires a higher plan. "${FEATURES[feature]?.[0] || 'Pro'}" plan or above needed.`,
        upgradeRequired: true,
        feature,
        currentTier: tier,
      });
    }
    next();
  };
}

// ══════════════════════════════════════════════
// HELPERS
// ══════════════════════════════════════════════
// Logo URLs are rendered into <img src="..."> on the client — restrict to
// http(s) links or image data URIs at write time. Client-side output
// escaping is the primary XSS defense (see public/app.html escHtml/
// safeImgUrl), this is a second layer that stops bad values ever being
// stored in the first place. Empty/absent is fine — it just means no logo.
function isValidLogoUrl(v) {
  if (v === undefined || v === null || v === '') return true;
  return typeof v === 'string' && v.length < 2_000_000 && (/^https?:\/\//i.test(v) || /^data:image\//i.test(v));
}

async function logActivity(orgId, userId, userName, companyId, companyName, action, detail) {
  try {
    await Activity.create({ orgId, userId, userName, companyId, companyName, action, detail });
  } catch(e) { console.warn('[Activity]', e.message); }
}

// ══════════════════════════════════════════════
// AUTH
// ══════════════════════════════════════════════
app.post('/auth/signup', authLimiter, async (req, res) => {
  try {
    const { email, password, name, orgName, logoUrl } = req.body;
    if (!email || !password) return res.status(400).json({ error: 'Email and password are required.' });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Please enter a valid email address.' });
    if (password.length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters.' });
    if (!isValidLogoUrl(logoUrl)) return res.status(400).json({ error: 'logoUrl must be an http(s) link or an image data URI.' });
    const existing = await User.findOne({ email: email.toLowerCase() });
    if (existing) return res.status(400).json({ error: 'An account with this email already exists.' });
    const hashed = await bcrypt.hash(password, 10);
    const user   = await User.create({ email: email.toLowerCase(), password: hashed, name, role: 'owner' });
    const org    = await Org.create({ ownerId: user._id, name: orgName || `${name || email}'s Workspace`, tier: 'starter', logoUrl: logoUrl || '' });
    user.orgId   = org._id; await user.save();
    const token  = jwt.sign({ id: user._id, orgId: org._id }, process.env.JWT_SECRET || 'secret', { expiresIn: '7d' });
    res.json({ token, user: { id: user._id, email, name, role: 'owner' }, org: { id: org._id, name: org.name, tier: org.tier, logoUrl: org.logoUrl } });
  } catch(err) { res.status(400).json({ error: err.message }); }
});

app.post('/auth/login', loginLimiter, async (req, res) => {
  try {
    const { email, password } = req.body;
    const user = await User.findOne({ email: email?.toLowerCase() });
    if (!user || !(await bcrypt.compare(password, user.password))) return res.status(401).json({ error: 'Invalid email or password.' });
    let org = user.orgId ? await Org.findById(user.orgId) : null;
    if (!org) { org = await Org.create({ ownerId: user._id, name: `${user.name || email}'s Workspace`, tier: 'starter' }); user.orgId = org._id; await user.save(); }
    const token = jwt.sign({ id: user._id, orgId: org._id }, process.env.JWT_SECRET || 'secret', { expiresIn: '7d' });
    res.json({ token, user: { id: user._id, email: user.email, name: user.name, role: user.role }, org: { id: org._id, name: org.name, tier: org.tier, logoUrl: org.logoUrl } });
  } catch(err) { res.status(400).json({ error: err.message }); }
});

app.post('/auth/forgot-password', forgotPasswordLimiter, async (req, res) => {
  try {
    const { email } = req.body;
    const user = await User.findOne({ email: email?.toLowerCase() });
    if (user) {
      const token = crypto.randomBytes(32).toString('hex');
      await ResetToken.create({ userId: user._id, token, expiresAt: new Date(Date.now() + 3600000) });
      const url = `${process.env.APP_URL || 'https://compliancetrackerapp.onrender.com'}/reset-password?token=${token}`;
      await sendEmail({ to: user.email, subject: 'Reset your ComplianceHQ password', html: `
<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f5f3ee;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f5f3ee;padding:40px 16px">
    <tr><td align="center">
      <table width="100%" style="max-width:520px;background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 4px 24px rgba(0,0,0,0.08)">
        <!-- Header -->
        <tr>
          <td style="background:#0e0e0c;padding:28px 36px;text-align:center">
            <div style="display:inline-flex;align-items:center;gap:10px">
              <span style="font-size:22px">📋</span>
              <span style="font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;font-size:20px;font-weight:800;color:#ffffff;letter-spacing:-0.5px">ComplianceHQ</span>
            </div>
          </td>
        </tr>
        <!-- Body -->
        <tr>
          <td style="padding:36px 36px 28px">
            <h1 style="margin:0 0 8px;font-size:22px;font-weight:800;color:#0e0e0c;letter-spacing:-0.5px">Reset your password</h1>
            <p style="margin:0 0 20px;font-size:15px;color:#3a3a36;line-height:1.6">Hi ${user.name || 'there'},</p>
            <p style="margin:0 0 28px;font-size:15px;color:#3a3a36;line-height:1.6">We received a request to reset the password for your ComplianceHQ account. Click the button below — this link is valid for <strong style="color:#0e0e0c">1 hour</strong>.</p>
            <!-- CTA button -->
            <table cellpadding="0" cellspacing="0" style="margin-bottom:28px">
              <tr>
                <td style="background:#1a472a;border-radius:10px">
                  <a href="${url}" style="display:inline-block;padding:14px 32px;font-size:15px;font-weight:700;color:#ffffff;text-decoration:none;letter-spacing:-0.2px">Reset Password →</a>
                </td>
              </tr>
            </table>
            <!-- Fallback URL -->
            <p style="margin:0 0 8px;font-size:13px;color:#7a7870">Or copy and paste this link into your browser:</p>
            <p style="margin:0 0 28px;font-size:12px;color:#1a4a8a;word-break:break-all;background:#f5f3ee;border-radius:6px;padding:10px 12px;border:1px solid #e2dfd6">${url}</p>
            <hr style="border:none;border-top:1px solid #e2dfd6;margin:0 0 20px">
            <p style="margin:0;font-size:13px;color:#7a7870;line-height:1.6">If you didn't request a password reset, you can safely ignore this email. Your password will remain unchanged.</p>
          </td>
        </tr>
        <!-- Footer -->
        <tr>
          <td style="background:#f5f3ee;padding:18px 36px;border-top:1px solid #e2dfd6;text-align:center">
            <p style="margin:0;font-size:12px;color:#7a7870">© 2025 ComplianceHQ · Built for Nigerian businesses 🇳🇬</p>
            <p style="margin:4px 0 0;font-size:12px;color:#aaa">complianceheadquarters@gmail.com</p>
          </td>
        </tr>
      </table>
    </td></tr>
  </table>
</body>
</html>` });
    }
    res.json({ sent: true }); // always return success to prevent email enumeration
  } catch(err) { res.status(400).json({ error: err.message }); }
});

app.post('/auth/reset-password', async (req, res) => {
  try {
    const { token, password } = req.body;
    if (!password || password.length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters.' });
    const reset = await ResetToken.findOne({ token, used: false, expiresAt: { $gt: new Date() } });
    if (!reset) return res.status(400).json({ error: 'Reset link is invalid or has expired.' });
    await User.findByIdAndUpdate(reset.userId, { password: await bcrypt.hash(password, 10) });
    reset.used = true; await reset.save();
    res.json({ reset: true });
  } catch(err) { res.status(400).json({ error: err.message }); }
});

app.post('/auth/change-password', authenticate, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    if (!newPassword || newPassword.length < 6) return res.status(400).json({ error: 'New password must be at least 6 characters.' });
    const user = await User.findById(req.userId);
    if (!(await bcrypt.compare(currentPassword, user.password))) return res.status(400).json({ error: 'Current password is incorrect.' });
    user.password = await bcrypt.hash(newPassword, 10); await user.save();
    res.json({ changed: true });
  } catch(err) { res.status(400).json({ error: err.message }); }
});

// ── Delete account ────────────────────────────────────────────────────────────
// Verifies password then wipes the org, all companies, opportunities, shared views,
// activity, push subs, dismissed alerts, invite tokens, reset tokens, and the user.
app.post('/account/delete', authenticate, requireOrg, async (req, res) => {
  try {
    const { password } = req.body;
    if (!password) return res.status(400).json({ error: 'Password is required.' });

    // Verify password
    const user = await User.findById(req.userId);
    if (!user) return res.status(404).json({ error: 'User not found.' });
    const valid = await bcrypt.compare(password, user.password);
    if (!valid) return res.status(400).json({ error: 'Incorrect password.' });

    // Only the org owner can delete the whole account
    if (req.org.ownerId.toString() !== req.userId) {
      return res.status(403).json({ error: 'Only the workspace owner can delete the account.' });
    }

    const orgId = req.org._id;

    // Delete everything belonging to this org
    const companies = await Company.find({ orgId });
    const companyIds = companies.map(c => c._id);

    await Opportunity.deleteMany({ companyId: { $in: companyIds } });
    await SharedView.deleteMany({ companyId: { $in: companyIds } });
    await Company.deleteMany({ orgId });
    await Activity.deleteMany({ orgId });
    await DismissedAlert.deleteMany({ userId: req.userId });
    await PushSub.deleteMany({ userId: req.userId });
    await ResetToken.deleteMany({ userId: req.userId });
    await InviteToken.deleteMany({ orgId });

    // Delete all seat users (team members) who only belong to this org
    const seatEmails = (req.org.seats || []).map(s => s.email).filter(Boolean);
    for (const email of seatEmails) {
      const seatUser = await User.findOne({ email: email.toLowerCase() });
      if (seatUser && seatUser.orgId?.toString() === orgId.toString()) {
        await PushSub.deleteMany({ userId: seatUser._id });
        await DismissedAlert.deleteMany({ userId: seatUser._id });
        await seatUser.deleteOne();
      }
    }

    await req.org.deleteOne();
    await user.deleteOne();

    console.log(`[ACCOUNT DELETE] Org ${orgId} and user ${req.userId} permanently deleted`);
    res.json({ deleted: true });
  } catch(err) {
    console.error('[ACCOUNT DELETE]', err.message);
    res.status(400).json({ error: err.message });
  }
});

// ── Export account data ──────────────────────────────────────────────────────
// Owner-only. Dumps everything belonging to the org as one JSON file —
// includes uploaded files (they're stored as base64 inside documents, so
// this is genuinely "all your data", not just metadata).
app.get('/account/export', authenticate, requireOrg, async (req, res) => {
  try {
    if (req.org.ownerId.toString() !== req.userId) {
      return res.status(403).json({ error: 'Only the workspace owner can export account data.' });
    }
    const companies = await Company.find({ orgId: req.org._id });
    const companyIds = companies.map(c => c._id);
    const [opportunities, activity] = await Promise.all([
      Opportunity.find({ companyId: { $in: companyIds } }),
      Activity.find({ orgId: req.org._id }).sort({ createdAt: -1 }),
    ]);
    res.setHeader('Content-Disposition', `attachment; filename="compliancehq-export-${req.org._id}.json"`);
    res.json({
      exportedAt: new Date(),
      org: req.org.toObject(),
      companies,
      opportunities,
      activity,
    });
  } catch(err) { res.status(400).json({ error: err.message }); }
});

// ── Refresh token ────────────────────────────────────────────────────────────
// Called by the frontend when a 401 is received on an authenticated request.
// Verifies the existing (possibly about-to-expire) token and issues a fresh 7d one.
// Uses jwt.verify with a 1-day grace window so tokens expiring in the next 24 h
// can still be silently refreshed without forcing the user to log in again.
app.post('/auth/refresh', async (req, res) => {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'No token provided.' });
  try {
    // Try normal verify first
    const decoded = jwt.verify(token, process.env.JWT_SECRET || 'secret');
    const user = await User.findById(decoded.id).select('role orgId');
    if (!user) return res.status(401).json({ error: 'User not found.' });
    const newToken = jwt.sign({ id: user._id, orgId: user.orgId }, process.env.JWT_SECRET || 'secret', { expiresIn: '7d' });
    res.json({ token: newToken });
  } catch(err) {
    if (err.name === 'TokenExpiredError') {
      // Token is expired — decode without verification to get the user id
      // then issue a new token so the user isn't silently kicked out mid-session
      try {
        const decoded = jwt.decode(token);
        if (!decoded?.id) return res.status(401).json({ error: 'Session expired. Please sign in again.' });
        // Only honour recently-expired tokens (within 1 day of expiry)
        const expiredSecondsAgo = Math.floor(Date.now() / 1000) - decoded.exp;
        if (expiredSecondsAgo > 86400) return res.status(401).json({ error: 'Session expired. Please sign in again.' });
        const user = await User.findById(decoded.id).select('role orgId');
        if (!user) return res.status(401).json({ error: 'User not found.' });
        const newToken = jwt.sign({ id: user._id, orgId: user.orgId }, process.env.JWT_SECRET || 'secret', { expiresIn: '7d' });
        res.json({ token: newToken });
      } catch { return res.status(401).json({ error: 'Session expired. Please sign in again.' }); }
    } else {
      return res.status(401).json({ error: 'Invalid token.' });
    }
  }
});

// ══════════════════════════════════════════════
// TEAM INVITES
// ══════════════════════════════════════════════
app.get('/auth/invite/:token', async (req, res) => {
  try {
    const invite = await InviteToken.findOne({ token: req.params.token, accepted: false, expiresAt: { $gt: new Date() } });
    if (!invite) return res.status(400).json({ error: 'Invite link is invalid or has expired.' });
    const org = await Org.findById(invite.orgId);
    res.json({ email: invite.email, role: invite.role, orgName: org?.name });
  } catch(err) { res.status(400).json({ error: err.message }); }
});

app.post('/auth/accept-invite', async (req, res) => {
  try {
    const { token, password, name } = req.body;
    const invite = await InviteToken.findOne({ token, accepted: false, expiresAt: { $gt: new Date() } });
    if (!invite) return res.status(400).json({ error: 'Invite link is invalid or has expired.' });
    const org = await Org.findById(invite.orgId);
    if (!org) return res.status(400).json({ error: 'Workspace not found.' });
    let user = await User.findOne({ email: invite.email.toLowerCase() });
    if (user) { user.orgId = org._id; user.role = invite.role || 'staff'; await user.save(); }
    else { user = await User.create({ email: invite.email.toLowerCase(), password: await bcrypt.hash(password, 10), name: name || invite.email, role: invite.role || 'staff', orgId: org._id }); }
    const seat = org.seats.find(s => s.email === invite.email);
    if (seat) { seat.userId = user._id; seat.accepted = true; }
    await org.save();
    invite.accepted = true; await invite.save();
    const jwtToken = jwt.sign({ id: user._id, orgId: org._id }, process.env.JWT_SECRET || 'secret', { expiresIn: '7d' });
    res.json({ token: jwtToken, user: { id: user._id, email: user.email, name: user.name, role: user.role }, org: { id: org._id, name: org.name, tier: org.tier } });
  } catch(err) { res.status(400).json({ error: err.message }); }
});

// ══════════════════════════════════════════════
// ORG
// ══════════════════════════════════════════════
app.get('/org', authenticate, requireOrg, async (req, res) => {
  const seats = await Promise.all((req.org.seats || []).map(async s => {
    const u = s.userId ? await User.findById(s.userId).select('email name role') : null;
    return { ...s.toObject(), user: u };
  }));
  const tierConfig = TIERS[req.org.tier] || TIERS.starter;
  // Send the user's own role so the frontend has it from one source of truth
  const currentUser = await User.findById(req.userId).select('role');
  res.json({
    ...req.org.toObject(),
    seats,
    tierConfig,
    features: req.isAdmin ? Object.keys(FEATURES) : (tierConfig.features || []),
    userRole: req.isAdmin ? 'owner' : (currentUser?.role || 'staff'),
    isAdmin:  req.isAdmin || false,
    subscription: {
      status:      req.org.subscriptionStatus || '',
      code:        req.org.subscriptionCode   || '',
      nextPayment: req.org.nextPaymentDate    || null,
    },
  });
});

// Public endpoint — return Paystack public key to frontend
app.get('/paystack/config', (req, res) => {
  res.json({
    publicKey: process.env.PAYSTACK_PUBLIC_KEY || '',
    plans: {
      pro_monthly:        process.env.PAYSTACK_PLAN_PRO_MONTHLY        || '',
      pro_yearly:         process.env.PAYSTACK_PLAN_PRO_YEARLY         || '',
      business_monthly:   process.env.PAYSTACK_PLAN_BUSINESS_MONTHLY   || '',
      business_yearly:    process.env.PAYSTACK_PLAN_BUSINESS_YEARLY    || '',
      enterprise_monthly: process.env.PAYSTACK_PLAN_ENTERPRISE_MONTHLY || '',
      enterprise_yearly:  process.env.PAYSTACK_PLAN_ENTERPRISE_YEARLY  || '',
    },
  });
});

// Public endpoint — what each tier includes (for pricing page / upgrade modal)
app.get('/tier-features', (req, res) => {
  res.json({
    tiers: TIERS,
    features: FEATURES,
    featureLabels: {
      document_tracker:  'Document Tracker & Status Management',
      document_upload:   'File Uploads (PDF / Images)',
      alerts:            'Expiry Alerts & Notifications',
      reminders:         'Document Reminders',
      shared_views:      'Shareable Document Links',
      bid_tracker:       'Bid & Tender Tracker',
      compliance_report: 'Compliance Report (Print to PDF)',
      calendar:          'Calendar View',
      agent_management:  'Agents & Contacts Management',
      team_seats:        'Team Collaboration Seats',
      activity_log:      'Activity Log & Audit Trail',
      priority_support:  'Priority Support',
    }
  });
});

app.patch('/org', authenticate, requireOrg, async (req, res) => {
  try {
    if (req.org.ownerId.toString() !== req.userId) return res.status(403).json({ error: 'Only owner can edit org' });
    if (!isValidLogoUrl(req.body.logoUrl)) return res.status(400).json({ error: 'logoUrl must be an http(s) link or an image data URI.' });
    ['name','logoUrl','tier','notifyEmail','notifyWhatsapp'].forEach(k => { if (req.body[k] !== undefined) req.org[k] = req.body[k]; });
    await req.org.save(); res.json(req.org);
  } catch(err) { res.status(400).json({ error: err.message }); }
});

app.post('/org/seats', authenticate, requireOrg, async (req, res) => {
  try {
    const { email, role } = req.body;
    const tier = TIERS[req.org.tier];
    if ((req.org.seats || []).length >= tier.seats - 1) return res.status(400).json({ error: `Seat limit reached for ${tier.name} plan` });
    if (req.org.seats.find(s => s.email === email)) return res.status(400).json({ error: 'Already invited' });
    req.org.seats.push({ email, role: role || 'staff', invitedAt: new Date(), accepted: false });
    await req.org.save();
    const inviteToken = crypto.randomBytes(24).toString('hex');
    await InviteToken.create({ orgId: req.org._id, email, role: role || 'staff', token: inviteToken, expiresAt: new Date(Date.now() + 7 * 86400000) });
    const inviteUrl = `${process.env.APP_URL || 'https://compliancetrackerapp.onrender.com'}/accept-invite?token=${inviteToken}`;
    const inviter = await User.findById(req.userId).select('name');
    await sendEmail({ to: email, subject: `You're invited to join ${req.org.name} on ComplianceHQ`, html: `
      <div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:20px">
        <h2 style="color:#1a472a">You've been invited!</h2>
        <p><strong>${inviter?.name || 'Someone'}</strong> has invited you to join <strong>${req.org.name}</strong> on ComplianceHQ as a <strong>${role || 'staff'}</strong> member.</p>
        <a href="${inviteUrl}" style="display:inline-block;background:#1a472a;color:#fff;padding:12px 24px;border-radius:8px;text-decoration:none;font-weight:600;margin:16px 0">Accept Invitation →</a>
        <p style="color:#999;font-size:12px">This invite expires in 7 days. If you didn't expect this, you can ignore it.</p>
      </div>` });
    res.json(req.org.seats);
  } catch(err) { res.status(400).json({ error: err.message }); }
});

app.delete('/org/seats/:email', authenticate, requireOrg, async (req, res) => {
  try {
    req.org.seats = req.org.seats.filter(s => s.email !== req.params.email);
    await req.org.save(); res.json({ deleted: true });
  } catch(err) { res.status(400).json({ error: err.message }); }
});

// ══════════════════════════════════════════════
// ACTIVITY LOG
// ══════════════════════════════════════════════
app.get('/activity', authenticate, requireOrg, requireFeature('activity_log'), async (req, res) => {
  try {
    const logs = await Activity.find({ orgId: req.org._id }).sort({ createdAt: -1 }).limit(50);
    res.json(logs);
  } catch(err) { res.status(400).json({ error: err.message }); }
});

// ══════════════════════════════════════════════
// REGULATORY ALERTS
// Populated by fetchRegulatoryUpdates() on a schedule (see bottom of file).
// ══════════════════════════════════════════════
app.get('/regulatory-alerts', authenticate, async (req, res) => {
  try {
    const items = await RegulatoryAlert.find().sort({ publishedAt: -1 }).limit(30);
    res.json(items);
  } catch(err) { res.status(400).json({ error: err.message }); }
});

// ══════════════════════════════════════════════
// COMPANIES
// ══════════════════════════════════════════════
app.post('/companies', authenticate, requireOrg, requireEditor, async (req, res) => {
  try {
    const tier  = TIERS[req.org.tier] || TIERS.starter;
    const count = await Company.countDocuments({ orgId: req.org._id });

    // First company is always allowed — new signups must be able to complete onboarding
    if (count > 0 && count >= tier.companies) {
      return res.status(400).json({ error: `Company limit reached for ${tier.name} plan (${tier.companies} max). Upgrade to add more.` });
    }

    // Idempotent — if same RC was already created (e.g. double-tap), return existing company
    if (req.body.rcNumber) {
      const existing = await Company.findOne({ orgId: req.org._id, rcNumber: req.body.rcNumber });
      if (existing) return res.json(existing);
    }

    if (!isValidLogoUrl(req.body.logoUrl)) return res.status(400).json({ error: 'logoUrl must be an http(s) link or an image data URI.' });

    const company = await Company.create({ ...req.body, orgId: req.org._id, userId: req.userId, documents: req.body.documents || getDefaultDocuments() });
    const user = await User.findById(req.userId).select('name');
    await logActivity(req.org._id, req.userId, user?.name, company._id, company.name, 'company_created', `Added company "${company.name}"`);
    res.json(company);
  } catch(err) { res.status(400).json({ error: err.message }); }
});

app.get('/companies', authenticate, requireOrg, async (req, res) => {
  try { res.json(await Company.find({ orgId: req.org._id })); }
  catch(err) { res.status(400).json({ error: err.message }); }
});

app.get('/companies/:id', authenticate, requireOrg, async (req, res) => {
  try {
    const company = await Company.findOne({ _id: req.params.id, orgId: req.org._id });
    if (!company) return res.status(403).json({ error: 'Unauthorized' });
    res.json(company);
  } catch(err) { res.status(400).json({ error: err.message }); }
});

app.patch('/companies/:id', authenticate, requireOrg, requireEditor, async (req, res) => {
  try {
    const company = await Company.findOne({ _id: req.params.id, orgId: req.org._id });
    if (!company) return res.status(403).json({ error: 'Unauthorized' });
    if (!isValidLogoUrl(req.body.logoUrl)) return res.status(400).json({ error: 'logoUrl must be an http(s) link or an image data URI.' });
    ['name','rcNumber','industry','businessType','contact','address','taxId','pensionId','itfId','nsitfId','notes','logoUrl'].forEach(k => { if (req.body[k] !== undefined) company[k] = req.body[k]; });
    await company.save();
    const user = await User.findById(req.userId).select('name');
    await logActivity(req.org._id, req.userId, user?.name, company._id, company.name, 'company_updated', `Updated "${company.name}"`);
    res.json(company);
  } catch(err) { res.status(400).json({ error: err.message }); }
});

app.delete('/companies/:id', authenticate, requireOrg, requireOwner, async (req, res) => {
  try {
    const company = await Company.findOneAndDelete({ _id: req.params.id, orgId: req.org._id });
    if (!company) return res.status(403).json({ error: 'Unauthorized' });
    await Opportunity.deleteMany({ companyId: req.params.id });
    await SharedView.deleteMany({ companyId: req.params.id });
    res.json({ deleted: true });
  } catch(err) { res.status(400).json({ error: err.message }); }
});

// ══════════════════════════════════════════════
// DOCUMENTS
// ══════════════════════════════════════════════
app.patch('/companies/:companyId/documents/:docId', authenticate, requireOrg, requireEditor, async (req, res) => {
  try {
    const company = await Company.findOne({ _id: req.params.companyId, orgId: req.org._id });
    if (!company) return res.status(403).json({ error: 'Unauthorized' });
    const doc = company.documents.id(req.params.docId);
    if (!doc) return res.status(404).json({ error: 'Document not found' });
    const prevStatus = doc.status;
    ['name','category','status','required','expiryDate','issueDate','notes','owner','agentId'].forEach(k => { if (req.body[k] !== undefined) doc[k] = req.body[k]; });
    await company.save();
    if (req.body.status && req.body.status !== prevStatus) {
      const user = await User.findById(req.userId).select('name');
      await logActivity(req.org._id, req.userId, user?.name, company._id, company.name, 'doc_updated', `"${doc.name}" → ${req.body.status}`);
    }
    res.json(doc);
  } catch(err) { res.status(400).json({ error: err.message }); }
});

app.post('/companies/:companyId/documents', authenticate, requireOrg, requireEditor, async (req, res) => {
  try {
    const company = await Company.findOne({ _id: req.params.companyId, orgId: req.org._id });
    if (!company) return res.status(403).json({ error: 'Unauthorized' });
    company.documents.push(req.body); await company.save();
    const user = await User.findById(req.userId).select('name');
    await logActivity(req.org._id, req.userId, user?.name, company._id, company.name, 'doc_added', `Added "${req.body.name}"`);
    res.json(company);
  } catch(err) { res.status(400).json({ error: err.message }); }
});

app.delete('/companies/:companyId/documents/:docId', authenticate, requireOrg, requireEditor, async (req, res) => {
  try {
    const company = await Company.findOne({ _id: req.params.companyId, orgId: req.org._id });
    if (!company) return res.status(403).json({ error: 'Unauthorized' });
    const doc = company.documents.id(req.params.docId);
    const docName = doc?.name; doc.deleteOne(); await company.save();
    const user = await User.findById(req.userId).select('name');
    await logActivity(req.org._id, req.userId, user?.name, company._id, company.name, 'doc_deleted', `Removed "${docName}"`);
    res.json({ deleted: true });
  } catch(err) { res.status(400).json({ error: err.message }); }
});

// File upload — requires pro+ (document_upload is on all tiers but files feature is gated)
app.post('/companies/:companyId/documents/:docId/files', authenticate, requireOrg, requireEditor, async (req, res) => {
  try {
    const company = await Company.findOne({ _id: req.params.companyId, orgId: req.org._id });
    if (!company) return res.status(403).json({ error: 'Unauthorized' });
    const doc = company.documents.id(req.params.docId);
    if (!doc) return res.status(404).json({ error: 'Document not found' });
    const { name, data, size } = req.body;
    if (!data) return res.status(400).json({ error: 'No file data' });
    if (data.length > 7_000_000) return res.status(400).json({ error: 'File too large (max 7MB)' });
    // Prior uploads to this document are kept, not overwritten — version
    // number is just "how many files have ever been attached here + 1", so
    // the frontend can show a version history instead of a flat file list.
    const version = (doc.files?.length || 0) + 1;
    doc.files.push({ id: crypto.randomBytes(8).toString('hex'), name, uploadedAt: new Date(), size, url: data, version });
    if (doc.status === 'missing') doc.status = 'available';
    await company.save();
    const user = await User.findById(req.userId).select('name');
    await logActivity(req.org._id, req.userId, user?.name, company._id, company.name, 'doc_uploaded', `Uploaded "${name}" to "${doc.name}"`);
    res.json(doc);
  } catch(err) { res.status(400).json({ error: err.message }); }
});

app.delete('/companies/:companyId/documents/:docId/files/:fileId', authenticate, requireOrg, requireEditor, async (req, res) => {
  try {
    const company = await Company.findOne({ _id: req.params.companyId, orgId: req.org._id });
    if (!company) return res.status(403).json({ error: 'Unauthorized' });
    const doc = company.documents.id(req.params.docId);
    if (!doc) return res.status(404).json({ error: 'Document not found' });
    doc.files = doc.files.filter(f => f.id !== req.params.fileId);
    await company.save(); res.json(doc);
  } catch(err) { res.status(400).json({ error: err.message }); }
});

// ══════════════════════════════════════════════
// AGENTS
// ══════════════════════════════════════════════
app.get('/companies/:companyId/agents', authenticate, requireOrg, async (req, res) => {
  try {
    const company = await Company.findOne({ _id: req.params.companyId, orgId: req.org._id });
    if (!company) return res.status(403).json({ error: 'Unauthorized' });
    res.json(company.agents || []);
  } catch(err) { res.status(400).json({ error: err.message }); }
});

app.post('/companies/:companyId/agents', authenticate, requireOrg, requireEditor, requireFeature('agent_management'), async (req, res) => {
  try {
    const company = await Company.findOne({ _id: req.params.companyId, orgId: req.org._id });
    if (!company) return res.status(403).json({ error: 'Unauthorized' });
    company.agents.push(req.body); await company.save();
    const user = await User.findById(req.userId).select('name');
    await logActivity(req.org._id, req.userId, user?.name, company._id, company.name, 'agent_added', `Added agent "${req.body.name}"`);
    res.json(company.agents[company.agents.length - 1]);
  } catch(err) { res.status(400).json({ error: err.message }); }
});

app.patch('/companies/:companyId/agents/:agentId', authenticate, requireOrg, requireEditor, requireFeature('agent_management'), async (req, res) => {
  try {
    const company = await Company.findOne({ _id: req.params.companyId, orgId: req.org._id });
    if (!company) return res.status(403).json({ error: 'Unauthorized' });
    const agent = company.agents.id(req.params.agentId);
    if (!agent) return res.status(404).json({ error: 'Agent not found' });
    ['name','role','agency','phone','email','whatsapp','notes','industries'].forEach(k => { if (req.body[k] !== undefined) agent[k] = req.body[k]; });
    await company.save(); res.json(agent);
  } catch(err) { res.status(400).json({ error: err.message }); }
});

app.delete('/companies/:companyId/agents/:agentId', authenticate, requireOrg, requireOwner, requireFeature('agent_management'), async (req, res) => {
  try {
    const company = await Company.findOne({ _id: req.params.companyId, orgId: req.org._id });
    if (!company) return res.status(403).json({ error: 'Unauthorized' });
    company.agents.id(req.params.agentId).deleteOne(); await company.save(); res.json({ deleted: true });
  } catch(err) { res.status(400).json({ error: err.message }); }
});

// ══════════════════════════════════════════════
// OPPORTUNITIES
// ══════════════════════════════════════════════
app.post('/companies/:companyId/opportunities', authenticate, requireOrg, requireEditor, requireFeature('bid_tracker'), async (req, res) => {
  try {
    const company = await Company.findOne({ _id: req.params.companyId, orgId: req.org._id });
    if (!company) return res.status(403).json({ error: 'Unauthorized' });
    const opp = await Opportunity.create({ ...req.body, companyId: req.params.companyId });
    const user = await User.findById(req.userId).select('name');
    await logActivity(req.org._id, req.userId, user?.name, company._id, company.name, 'bid_created', `Added bid "${opp.title}"`);
    res.json(opp);
  } catch(err) { res.status(400).json({ error: err.message }); }
});

app.get('/companies/:companyId/opportunities', authenticate, requireOrg, async (req, res) => {
  try {
    const company = await Company.findOne({ _id: req.params.companyId, orgId: req.org._id });
    if (!company) return res.status(403).json({ error: 'Unauthorized' });
    res.json(await Opportunity.find({ companyId: req.params.companyId }));
  } catch(err) { res.status(400).json({ error: err.message }); }
});

app.patch('/opportunities/:id', authenticate, requireOrg, requireEditor, requireFeature('bid_tracker'), async (req, res) => {
  try {
    const opp = await Opportunity.findById(req.params.id);
    if (!opp) return res.status(404).json({ error: 'Not found' });
    const company = await Company.findOne({ _id: opp.companyId, orgId: req.org._id });
    if (!company) return res.status(403).json({ error: 'Unauthorized' });
    ['title','client','type','deadline','requiredDocs','submittedDocs','status','completionPercent','notes'].forEach(k => { if (req.body[k] !== undefined) opp[k] = req.body[k]; });
    await opp.save(); res.json(opp);
  } catch(err) { res.status(400).json({ error: err.message }); }
});

app.delete('/opportunities/:id', authenticate, requireOrg, requireOwner, requireFeature('bid_tracker'), async (req, res) => {
  try {
    const opp = await Opportunity.findById(req.params.id);
    if (!opp) return res.status(404).json({ error: 'Not found' });
    const company = await Company.findOne({ _id: opp.companyId, orgId: req.org._id });
    if (!company) return res.status(403).json({ error: 'Unauthorized' });
    await opp.deleteOne(); res.json({ deleted: true });
  } catch(err) { res.status(400).json({ error: err.message }); }
});

// ══════════════════════════════════════════════
// SHARED VIEWS
// ══════════════════════════════════════════════
app.post('/companies/:companyId/shared-views', authenticate, requireOrg, requireEditor, requireFeature('shared_views'), async (req, res) => {
  try {
    const company = await Company.findOne({ _id: req.params.companyId, orgId: req.org._id });
    if (!company) return res.status(403).json({ error: 'Unauthorized' });
    const token = crypto.randomBytes(20).toString('hex');
    const view = await SharedView.create({ companyId: req.params.companyId, token, label: req.body.label || 'Shared View', agentId: req.body.agentId || '', docIds: req.body.docIds || [], industries: req.body.industries || [], canComment: req.body.canComment || false, expiresAt: req.body.expiresAt ? new Date(req.body.expiresAt) : null });
    res.json({ ...view.toObject(), url: `/share/${token}` });
  } catch(err) { res.status(400).json({ error: err.message }); }
});

app.get('/companies/:companyId/shared-views', authenticate, requireOrg, requireFeature('shared_views'), async (req, res) => {
  try {
    const company = await Company.findOne({ _id: req.params.companyId, orgId: req.org._id });
    if (!company) return res.status(403).json({ error: 'Unauthorized' });
    const views = await SharedView.find({ companyId: req.params.companyId });
    res.json(views.map(v => ({ ...v.toObject(), url: `/share/${v.token}` })));
  } catch(err) { res.status(400).json({ error: err.message }); }
});

app.delete('/shared-views/:id', authenticate, requireOrg, requireEditor, requireFeature('shared_views'), async (req, res) => {
  try {
    const view = await SharedView.findById(req.params.id);
    if (!view) return res.status(404).json({ error: 'Not found' });
    const company = await Company.findOne({ _id: view.companyId, orgId: req.org._id });
    if (!company) return res.status(403).json({ error: 'Unauthorized' });
    await view.deleteOne(); res.json({ deleted: true });
  } catch(err) { res.status(400).json({ error: err.message }); }
});

app.get('/share/:token', async (req, res) => {
  if (req.headers.accept?.includes('text/html')) return res.sendFile(join(__dirname, 'public', 'app.html'));
  try {
    const view = await SharedView.findOne({ token: req.params.token });
    if (!view) return res.status(404).json({ error: 'Share link not found or expired' });
    if (view.expiresAt && view.expiresAt < new Date()) return res.status(410).json({ error: 'This share link has expired' });
    const company = await Company.findById(view.companyId);
    if (!company) return res.status(404).json({ error: 'Company not found' });
    let docs = company.documents;
    if (view.docIds?.length) docs = docs.filter(d => view.docIds.includes(d._id.toString()));
    if (view.industries?.length) docs = docs.filter(d => view.industries.includes(d.category));
    const agent = view.agentId ? company.agents.id(view.agentId) : null;
    res.json({ label: view.label, companyName: company.name, industry: company.industry, documents: docs.map(d => ({ id: d._id, name: d.name, category: d.category, status: d.status, required: d.required, expiryDate: d.expiryDate, issueDate: d.issueDate, notes: d.notes })), agent: agent ? { name: agent.name, role: agent.role, agency: agent.agency, phone: agent.phone, email: agent.email, whatsapp: agent.whatsapp } : null, canComment: view.canComment, createdAt: view.createdAt });
  } catch(err) { res.status(400).json({ error: err.message }); }
});

app.get('/share/:token/view', (req, res) => res.sendFile(join(__dirname, 'public', 'app.html')));

// ══════════════════════════════════════════════
// DISMISSED ALERTS
// ══════════════════════════════════════════════
app.get('/alerts/dismissed', authenticate, async (req, res) => {
  try { res.json((await DismissedAlert.find({ userId: req.userId })).map(d => d.fingerprint)); }
  catch(err) { res.status(400).json({ error: err.message }); }
});
app.post('/alerts/dismiss', authenticate, async (req, res) => {
  try {
    await DismissedAlert.findOneAndUpdate({ userId: req.userId, fingerprint: req.body.fingerprint }, { userId: req.userId, fingerprint: req.body.fingerprint, dismissedAt: new Date() }, { upsert: true });
    res.json({ dismissed: true });
  } catch(err) { res.status(400).json({ error: err.message }); }
});
app.delete('/alerts/dismissed', authenticate, async (req, res) => {
  try { await DismissedAlert.deleteMany({ userId: req.userId }); res.json({ cleared: true }); }
  catch(err) { res.status(400).json({ error: err.message }); }
});

// ══════════════════════════════════════════════
// PUSH
// ══════════════════════════════════════════════
app.post('/push/subscribe', authenticate, async (req, res) => {
  try {
    await PushSub.findOneAndUpdate({ userId: req.userId }, { userId: req.userId, subscription: req.body.subscription }, { upsert: true });
    res.json({ subscribed: true });
  } catch(err) { res.status(400).json({ error: err.message }); }
});
app.delete('/push/unsubscribe', authenticate, async (req, res) => {
  try { await PushSub.deleteMany({ userId: req.userId }); res.json({ unsubscribed: true }); }
  catch(err) { res.status(400).json({ error: err.message }); }
});
app.get('/push/vapid-public-key', (req, res) => res.json({ key: process.env.VAPID_PUBLIC_KEY || null }));
app.post('/push/send', authenticate, async (req, res) => {
  try {
    const subs = await PushSub.find({ userId: req.userId });
    if (!subs.length) return res.json({ sent: 0 });
    if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
      try {
        const wp = await import('web-push');
        wp.default.setVapidDetails(process.env.VAPID_EMAIL || 'mailto:complianceheadquarters@gmail.com', process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);
        const payload = JSON.stringify({ title: req.body.title || 'ComplianceHQ', body: req.body.body, url: req.body.url || '/', urgent: !!req.body.urgent });
        await Promise.allSettled(subs.map(s => wp.default.sendNotification(s.subscription, payload)));
      } catch(e) { console.warn('web-push:', e.message); }
    }
    res.json({ sent: subs.length });
  } catch(err) { res.status(400).json({ error: err.message }); }
});

// ══════════════════════════════════════════════
// PAYSTACK PLAN CODES
// Map plan keys to Paystack Plan Codes (PLN_xxxxxxxxxx)
// Fill these in from Paystack Dashboard → Products → Plans
// ══════════════════════════════════════════════
const PLAN_CODES = {
  pro_monthly:        process.env.PAYSTACK_PLAN_PRO_MONTHLY        || '',
  pro_yearly:         process.env.PAYSTACK_PLAN_PRO_YEARLY         || '',
  business_monthly:   process.env.PAYSTACK_PLAN_BUSINESS_MONTHLY   || '',
  business_yearly:    process.env.PAYSTACK_PLAN_BUSINESS_YEARLY    || '',
  enterprise_monthly: process.env.PAYSTACK_PLAN_ENTERPRISE_MONTHLY || '',
  enterprise_yearly:  process.env.PAYSTACK_PLAN_ENTERPRISE_YEARLY  || '',
};

// Reverse map: plan code → tier key (for webhook lookups)
function tierFromPlanCode(planCode) {
  const entry = Object.entries(PLAN_CODES).find(([, code]) => code && code === planCode);
  if (!entry) return null;
  return entry[0].split('_')[0]; // 'pro_monthly' → 'pro'
}

// ══════════════════════════════════════════════
// PAYSTACK WEBHOOK
// ══════════════════════════════════════════════
app.post('/webhooks/paystack', async (req, res) => {
  try {
    // Fail closed: without a secret there is no way to verify this request
    // actually came from Paystack, and this endpoint can change an org's
    // billing tier — accepting unsigned requests would let anyone grant
    // themselves Enterprise for free. Previously this check was skipped
    // entirely (`if (secret) { verify }`) whenever PAYSTACK_SECRET_KEY was
    // unset, which is unset in production today.
    const secret = process.env.PAYSTACK_SECRET_KEY;
    if (!secret) {
      console.warn('[PAYSTACK] Webhook called but PAYSTACK_SECRET_KEY is not configured — rejecting');
      return res.status(503).json({ error: 'Payment webhook is not configured.' });
    }
    const hash = crypto.createHmac('sha512', secret).update(req.body).digest('hex');
    if (hash !== req.headers['x-paystack-signature']) {
      console.warn('[PAYSTACK] Invalid webhook signature — rejected');
      return res.status(401).json({ error: 'Invalid signature' });
    }

    const event = JSON.parse(req.body);
    const { event: eventType, data } = event;
    console.log(`[PAYSTACK] Event: ${eventType}`);

    // ── charge.success ──────────────────────────────────────────────────────
    // Fires when first payment of a subscription completes (or any one-off charge)
    if (eventType === 'charge.success') {
      const orgId   = data.metadata?.orgId;
      const tier    = data.metadata?.tier;
      const custCode = data.customer?.customer_code;
      // `tier` comes straight from the webhook payload's metadata — validate
      // against the known tier keys rather than trusting it and writing via
      // findByIdAndUpdate, which does NOT run Mongoose schema validators
      // (and therefore would not enforce Org.tier's enum) by default.
      if (orgId && tier && Object.keys(TIERS).includes(tier)) {
        const update = { tier };
        if (custCode) update.paystackCustomerCode = custCode;
        await Org.findByIdAndUpdate(orgId, update, { runValidators: true });
        console.log(`[PAYSTACK] Upgraded org ${orgId} → ${tier}`);
      } else if (orgId && tier) {
        console.warn(`[PAYSTACK] charge.success with unrecognized tier "${tier}" for org ${orgId} — ignored`);
      }
    }

    // ── subscription.create ─────────────────────────────────────────────────
    // Fires when a subscription is successfully created (after first payment)
    if (eventType === 'subscription.create') {
      const planCode = data.plan?.plan_code;
      const tier     = tierFromPlanCode(planCode);
      const custCode = data.customer?.customer_code;
      const subCode  = data.subscription_code;
      const nextDate = data.next_payment_date;
      const orgId    = data.metadata?.orgId || null;

      if (orgId) {
        await Org.findByIdAndUpdate(orgId, {
          ...(tier ? { tier } : {}),
          paystackCustomerCode: custCode,
          subscriptionCode:     subCode,
          subscriptionStatus:   'active',
          subscriptionPlan:     planCode,
          nextPaymentDate:      nextDate ? new Date(nextDate) : null,
        }, { runValidators: true });
        console.log(`[PAYSTACK] Subscription created for org ${orgId} — ${subCode}`);
      } else if (custCode) {
        // Fallback: find org by customer code
        await Org.findOneAndUpdate(
          { paystackCustomerCode: custCode },
          { ...(tier ? { tier } : {}), subscriptionCode: subCode, subscriptionStatus: 'active', subscriptionPlan: planCode, nextPaymentDate: nextDate ? new Date(nextDate) : null },
          { runValidators: true }
        );
      }
    }

    // ── invoice.payment_failed ──────────────────────────────────────────────
    // Fires when a recurring charge fails (expired card, insufficient funds etc.)
    if (eventType === 'invoice.payment_failed') {
      const subCode = data.subscription?.subscription_code;
      if (subCode) {
        const org = await Org.findOneAndUpdate(
          { subscriptionCode: subCode },
          { subscriptionStatus: 'attention' },
          { runValidators: true, new: true }
        );
        console.warn(`[PAYSTACK] Payment failed for subscription ${subCode}`);
        if (org) {
          const owner = await User.findById(org.ownerId).select('email name');
          if (owner?.email) {
            await sendEmail({
              to: owner.email,
              subject: `Payment failed for your ComplianceHQ subscription`,
              html: `<div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:20px">
                <h2 style="color:#8a1a1a">Payment failed</h2>
                <p>Hi ${owner.name || 'there'},</p>
                <p>We couldn't process the latest payment for <strong>${org.name}</strong>'s ComplianceHQ subscription. This can happen with an expired card or insufficient funds.</p>
                <p>Please update your payment details to avoid losing access to your current plan.</p>
                <p style="color:#999;font-size:12px">If you've already resolved this, you can ignore this email.</p>
              </div>`,
            });
          }
        }
      }
    }

    // ── subscription.disable ────────────────────────────────────────────────
    // Fires when a subscription is cancelled or disabled
    if (eventType === 'subscription.disable' || eventType === 'subscription.not_renew') {
      const subCode = data.subscription_code;
      if (subCode) {
        const org = await Org.findOneAndUpdate(
          { subscriptionCode: subCode },
          { tier: 'starter', subscriptionStatus: 'cancelled', subscriptionCode: '' },
          { new: true, runValidators: true }
        );
        console.log(`[PAYSTACK] Subscription cancelled — org ${org?._id} downgraded to starter`);
      }
    }

    // ── invoice.update (renewal success) ───────────────────────────────────
    if (eventType === 'invoice.update' && data.paid) {
      const subCode = data.subscription?.subscription_code;
      const nextDate = data.subscription?.next_payment_date;
      if (subCode) {
        await Org.findOneAndUpdate(
          { subscriptionCode: subCode },
          { subscriptionStatus: 'active', nextPaymentDate: nextDate ? new Date(nextDate) : null },
          { runValidators: true }
        );
      }
    }

    res.json({ received: true });
  } catch(err) {
    console.error('[PAYSTACK] Webhook error:', err.message);
    res.status(400).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════
// SPA ROUTES
// ══════════════════════════════════════════════
app.get('/app', (req, res) => res.sendFile(join(__dirname, 'public', 'app.html')));
app.get('/accept-invite', (req, res) => res.sendFile(join(__dirname, 'public', 'app.html')));
app.get('/reset-password', (req, res) => res.sendFile(join(__dirname, 'public', 'app.html')));
app.get('/about', (req, res) => res.sendFile(join(__dirname, 'public', 'about.html')));
app.get('/contact', (req, res) => res.sendFile(join(__dirname, 'public', 'contact.html')));
app.get('/privacy', (req, res) => res.sendFile(join(__dirname, 'public', 'privacy.html')));
app.get('/terms', (req, res) => res.sendFile(join(__dirname, 'public', 'terms.html')));

// ══════════════════════════════════════════════
// DEFAULT DOCUMENTS
// ══════════════════════════════════════════════
function getDefaultDocuments() {
  return [
    { name: 'Certificate of Incorporation',        category: 'Legal',       status: 'missing', required: true },
    { name: 'CAC Form / Status Report',             category: 'Legal',       status: 'missing', required: true },
    { name: 'Memorandum of Association',            category: 'Legal',       status: 'missing', required: true },
    { name: 'Articles of Association',              category: 'Legal',       status: 'missing', required: true },
    { name: 'Annual Returns (NK1)',                 category: 'Compliance',  status: 'missing', required: true },
    { name: 'Tax Clearance Certificate (TCC)',      category: 'Tax',         status: 'missing', required: true },
    { name: 'VAT Registration',                     category: 'Tax',         status: 'missing', required: false },
    { name: 'ITF Compliance Certificate',           category: 'Compliance',  status: 'missing', required: false },
    { name: 'NSITF Certificate',                    category: 'Compliance',  status: 'missing', required: false },
    { name: 'Pension Compliance Certificate',       category: 'Compliance',  status: 'missing', required: false },
    { name: 'Audited Financial Statements (3 yrs)', category: 'Financial',   status: 'missing', required: true },
    { name: 'Bank Reference Letter',                category: 'Financial',   status: 'missing', required: false },
    { name: 'Company Profile',                      category: 'Business',    status: 'missing', required: true },
    { name: 'Business Plan',                        category: 'Business',    status: 'missing', required: false },
    { name: 'BPP Registration',                     category: 'Procurement', status: 'missing', required: false },
  ];
}

// Catch-all — serve SPA for browser navigation only, never for API paths
const API_PATHS = ['/auth','/org','/companies','/opportunities','/share','/activity','/alerts','/push','/webhooks','/shared-views','/paystack','/tier-features','/account','/regulatory-alerts'];
app.get('*', (req, res) => {
  if (API_PATHS.some(p => req.path.startsWith(p))) {
    return res.status(404).json({ error: `Route not found: ${req.method} ${req.path}` });
  }
  res.sendFile(join(__dirname, 'public', 'app.html'));
});

// ══════════════════════════════════════════════
// SCHEDULED JOBS
// ══════════════════════════════════════════════

// Shared by the reminder cron below — separate from the /push/send route's
// own inline copy of this logic so that route's behavior is untouched.
async function sendPushToUsers(userIds, payload) {
  if (!(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY)) return;
  try {
    const subs = await PushSub.find({ userId: { $in: userIds } });
    if (!subs.length) return;
    const wp = await import('web-push');
    wp.default.setVapidDetails(process.env.VAPID_EMAIL || 'mailto:complianceheadquarters@gmail.com', process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);
    await Promise.allSettled(subs.map(s => wp.default.sendNotification(s.subscription, JSON.stringify(payload))));
  } catch(e) { console.warn('[push]', e.message); }
}

// ── Regulatory news monitor ──────────────────────────────────────────────────
// Fetches Google News RSS server-side (no browser CORS restriction applies to
// server-to-server fetches, so this needs no proxy) and stores only genuinely
// new items, deduped by article link.
const xmlParser = new XMLParser({ ignoreAttributes: false });
async function fetchRegulatoryUpdates() {
  try {
    const query = encodeURIComponent('FIRS OR CAC OR BPP OR NSITF OR PenCom Nigeria compliance tax procurement');
    const rssUrl = `https://news.google.com/rss/search?q=${query}&hl=en-NG&gl=NG&ceid=NG:en`;
    const res = await fetch(rssUrl, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error(`RSS fetch failed: ${res.status}`);
    const parsed = xmlParser.parse(await res.text());
    const rawItems = parsed?.rss?.channel?.item || [];
    const items = Array.isArray(rawItems) ? rawItems : [rawItems];

    let added = 0;
    for (const it of items.slice(0, 20)) {
      const link = typeof it.link === 'string' ? it.link : it.link?.['#text'];
      if (!link) continue;
      const exists = await RegulatoryAlert.findOne({ link });
      if (exists) continue;
      const title = typeof it.title === 'string' ? it.title : (it.title?.['#text'] || '');
      const source = typeof it.source === 'string' ? it.source : (it.source?.['#text'] || 'News');
      await RegulatoryAlert.create({ title, link, source, publishedAt: it.pubDate ? new Date(it.pubDate) : new Date() });
      added++;
    }
    if (added) console.log(`[regulatory] ${added} new item(s) added`);

    // Keep the collection small — prune anything past the most recent 200.
    const count = await RegulatoryAlert.countDocuments();
    if (count > 200) {
      const excess = await RegulatoryAlert.find().sort({ publishedAt: 1 }).limit(count - 200).select('_id');
      await RegulatoryAlert.deleteMany({ _id: { $in: excess.map(e => e._id) } });
    }
  } catch(e) { console.warn('[regulatory] fetch failed:', e.message); }
}

// ── Expiry reminders ─────────────────────────────────────────────────────────
// Daily digest (email + push) to each org's owner/admins for documents that
// are expired or expiring within 30 days. ReminderLog throttles a given
// document+status pair to at most one notification every REMINDER_INTERVAL_DAYS,
// so an unrenewed document doesn't re-alert every single day.
const REMINDER_INTERVAL_DAYS = 3;
async function runExpiryReminders() {
  const now = new Date();
  const soonCutoff = new Date(now.getTime() + 30 * 86400000);
  const orgs = await Org.find({});

  for (const org of orgs) {
    const companies = await Company.find({ orgId: org._id });
    const flagged = [];
    for (const company of companies) {
      for (const doc of company.documents) {
        if (!doc.expiryDate) continue;
        if (doc.expiryDate < now) flagged.push({ company, doc, urgency: 'expired' });
        else if (doc.expiryDate <= soonCutoff) flagged.push({ company, doc, urgency: 'expiring soon' });
      }
    }
    if (!flagged.length) continue;

    const toNotify = [];
    for (const item of flagged) {
      const fingerprint = `${item.company._id}-${item.doc._id}-${item.urgency}`;
      const log = await ReminderLog.findOne({ orgId: org._id, fingerprint });
      if (log && (now - log.lastSentAt) < REMINDER_INTERVAL_DAYS * 86400000) continue;
      toNotify.push(item);
      await ReminderLog.findOneAndUpdate({ orgId: org._id, fingerprint }, { orgId: org._id, fingerprint, lastSentAt: now }, { upsert: true });
    }
    if (!toNotify.length) continue;

    // Recipients: the owner, plus any admin/owner seat that's accepted.
    const recipientEmails = new Set();
    const owner = await User.findById(org.ownerId).select('email name');
    if (owner?.email) recipientEmails.add(owner.email);
    for (const seat of (org.seats || [])) {
      if (seat.accepted && ['owner','admin'].includes(seat.role) && seat.email) recipientEmails.add(seat.email);
    }
    const recipients = await User.find({ email: { $in: [...recipientEmails] } }).select('_id email name');

    const rows = toNotify.map(({ company, doc, urgency }) =>
      `<tr><td style="padding:8px 12px;border-bottom:1px solid #e2dfd6">${company.name}</td><td style="padding:8px 12px;border-bottom:1px solid #e2dfd6">${doc.name}</td><td style="padding:8px 12px;border-bottom:1px solid #e2dfd6;color:${urgency==='expired'?'#c0392b':'#b8860b'}">${urgency}</td></tr>`
    ).join('');
    const html = `
<!DOCTYPE html><html><body style="margin:0;padding:0;background:#f5f3ee;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#f5f3ee;padding:40px 16px"><tr><td align="center">
<table width="100%" style="max-width:600px;background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 4px 24px rgba(0,0,0,.08)">
<tr><td style="background:#0e0e0c;padding:24px 32px"><span style="font-size:18px;font-weight:800;color:#fff">📋 ComplianceHQ — Document Reminder</span></td></tr>
<tr><td style="padding:28px 32px">
<p style="margin:0 0 16px;font-size:14px;color:#3a3a36">${toNotify.length} document${toNotify.length>1?'s':''} across your workspace need attention:</p>
<table width="100%" style="border-collapse:collapse;font-size:13px"><tr style="text-align:left;color:#7a7870"><th style="padding:8px 12px">Company</th><th style="padding:8px 12px">Document</th><th style="padding:8px 12px">Status</th></tr>${rows}</table>
<p style="margin:20px 0 0;font-size:12px;color:#7a7870">Log in to ComplianceHQ to update or renew these.</p>
</td></tr></table></td></tr></table></body></html>`;

    await Promise.allSettled(recipients.map(u => sendEmail({ to: u.email, subject: `${toNotify.length} document${toNotify.length>1?'s':''} need attention — ComplianceHQ`, html })));
    await sendPushToUsers(recipients.map(u => u._id), {
      title: 'ComplianceHQ — documents need attention',
      body: `${toNotify.length} document${toNotify.length>1?'s':''} expired or expiring soon in ${org.name}`,
      url: '/app', urgent: toNotify.some(t => t.urgency === 'expired'),
    });
    console.log(`[reminders] org ${org._id}: notified ${recipients.length} recipient(s) about ${toNotify.length} document(s)`);
  }
}

// Regulatory news: every 6 hours, plus once ~10s after boot so the page
// isn't empty on a fresh deploy.
cron.schedule('0 */6 * * *', () => fetchRegulatoryUpdates());
setTimeout(() => fetchRegulatoryUpdates(), 10_000);

// Expiry reminders: once daily at 07:00 UTC (~08:00 WAT).
cron.schedule('0 7 * * *', () => runExpiryReminders().catch(e => console.error('[reminders] failed:', e.message)));

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => console.log(`ComplianceHQ running on port ${PORT}`));
