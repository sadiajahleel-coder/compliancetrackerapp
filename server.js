// server.js — ComplianceHQ v2 — Multi-company, Tiers, Shared Views, Push
import express from 'express';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import cors from 'cors';
import dotenv from 'dotenv';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import crypto from 'crypto';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

dotenv.config();
const app = express();
app.use(express.json({ limit: '10mb' }));
app.use(cors());
app.use(express.static(join(__dirname, 'public')));

mongoose.connect(process.env.MONGO_URI || 'mongodb://localhost:27017/compliance-tracker');

// ══════════════════════════════════════════════
// TIER CONFIG
// ══════════════════════════════════════════════
const TIERS = {
  starter:    { name: 'Starter',    price: 0,      companies: 1,   seats: 1,   label: 'Free' },
  pro:        { name: 'Pro',        price: 100000,  companies: 3,   seats: 4,   label: '₦100,000/mo' },
  business:   { name: 'Business',   price: 250000,  companies: 8,   seats: 10,  label: '₦250,000/mo' },
  enterprise: { name: 'Enterprise', price: 0,       companies: 999, seats: 999, label: 'Custom' },
};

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
  ownerId:   { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  name:      String,
  tier:      { type: String, enum: Object.keys(TIERS), default: 'starter' },
  logoUrl:   String,
  seats:     [{ userId: mongoose.Schema.Types.ObjectId, email: String, role: String, invitedAt: Date }],
  createdAt: { type: Date, default: Date.now },
});

const DocumentSchema = new mongoose.Schema({
  name:      String,
  category:  String,
  status:    { type: String, enum: ['missing','available','expired','in-progress','submitted'], default: 'missing' },
  required:  Boolean,
  expiryDate: Date,
  issueDate:  Date,
  files:     [{ id: String, name: String, uploadedAt: Date, size: Number, url: String }],
  notes:     String,
  agentId:   String,
  owner:     String,
});

const AgentSchema = new mongoose.Schema({
  name:     { type: String, required: true },
  role:     String,
  agency:   String,
  phone:    String,
  email:    String,
  whatsapp: String,
  notes:    String,
  industries: [String],
});

const SharedViewSchema = new mongoose.Schema({
  companyId:   { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true },
  token:       { type: String, unique: true, required: true },
  label:       String,
  agentId:     String,
  docIds:      [String],
  industries:  [String],
  canComment:  { type: Boolean, default: false },
  expiresAt:   Date,
  createdAt:   { type: Date, default: Date.now },
});

const CompanySchema = new mongoose.Schema({
  orgId:       { type: mongoose.Schema.Types.ObjectId, ref: 'Org', required: true },
  userId:      { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  name:        { type: String, required: true },
  rcNumber:    String,
  industry:    String,
  taxId:       String,
  businessType:String,
  age:         Number,
  contact:     String,
  address:     String,
  pensionId:   String,
  itfId:       String,
  nsitfId:     String,
  logoUrl:     String,
  notes:       String,
  documents:   [DocumentSchema],
  agents:      [AgentSchema],
  createdAt:   { type: Date, default: Date.now },
});

const OpportunitySchema = new mongoose.Schema({
  companyId:     { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true },
  title:         String,
  client:        String,
  type:          { type: String, enum: ['government','private'], default: 'government' },
  deadline:      Date,
  requiredDocs:  [String],
  submittedDocs: [String],
  status:        { type: String, enum: ['drafting','ready','submitted','won','lost'], default: 'drafting' },
  completionPercent: Number,
  notes:         String,
  createdAt:     { type: Date, default: Date.now },
});

// Stores dismissed alert fingerprints per user
const DismissedAlertSchema = new mongoose.Schema({
  userId:      { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  fingerprint: String, // e.g. "expired:docId" or "expiring:docId:30"
  dismissedAt: { type: Date, default: Date.now },
});

// Web Push subscriptions
const PushSubSchema = new mongoose.Schema({
  userId:       { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  subscription: Object, // PushSubscription JSON
  createdAt:    { type: Date, default: Date.now },
});

const User           = mongoose.model('User', UserSchema);
const Org            = mongoose.model('Org', OrgSchema);
const Company        = mongoose.model('Company', CompanySchema);
const Opportunity    = mongoose.model('Opportunity', OpportunitySchema);
const SharedView     = mongoose.model('SharedView', SharedViewSchema);
const DismissedAlert = mongoose.model('DismissedAlert', DismissedAlertSchema);
const PushSub        = mongoose.model('PushSub', PushSubSchema);

// ══════════════════════════════════════════════
// MIDDLEWARE
// ══════════════════════════════════════════════
const authenticate = (req, res, next) => {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'No token' });
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET || 'secret');
    req.userId = decoded.id;
    req.orgId  = decoded.orgId;
    next();
  } catch {
    res.status(401).json({ error: 'Invalid token' });
  }
};

const requireOrg = async (req, res, next) => {
  if (!req.orgId) return res.status(403).json({ error: 'No organisation on token — please log out and sign in again.' });
  const org = await Org.findById(req.orgId);
  if (!org) return res.status(403).json({ error: 'Organisation not found — please log out and sign in again.' });
  req.org = org;
  next();
};

// ══════════════════════════════════════════════
// AUTH
// ══════════════════════════════════════════════
app.post('/auth/signup', async (req, res) => {
  try {
    const { email, password, name, orgName, logoUrl } = req.body;
    const hashed = await bcrypt.hash(password, 10);
    const user   = await User.create({ email, password: hashed, name, role: 'owner' });
    const org    = await Org.create({ ownerId: user._id, name: orgName || (name || email) + "'s Workspace", tier: 'starter', logoUrl: logoUrl || '' });
    user.orgId   = org._id;
    await user.save();
    // Verify org was saved correctly before issuing token
    const savedUser = await User.findById(user._id);
    if (!savedUser.orgId) throw new Error('Failed to link organisation — please try again.');
    const token = jwt.sign({ id: savedUser._id, orgId: org._id }, process.env.JWT_SECRET || 'secret');
    res.json({ token, user: { id: savedUser._id, email, name, role: savedUser.role }, org: { id: org._id, name: org.name, tier: org.tier, logoUrl: org.logoUrl } });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

app.post('/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    const user = await User.findOne({ email });
    if (!user || !(await bcrypt.compare(password, user.password))) return res.status(401).json({ error: 'Invalid credentials' });

    // Auto-heal: if user has no org (e.g. old/broken account), create one now
    let org = user.orgId ? await Org.findById(user.orgId) : null;
    if (!org) {
      org = await Org.create({ ownerId: user._id, name: (user.name || email) + "'s Workspace", tier: 'starter' });
      user.orgId = org._id;
      await user.save();
    }

    const token = jwt.sign({ id: user._id, orgId: org._id }, process.env.JWT_SECRET || 'secret');
    res.json({ token, user: { id: user._id, email: user.email, name: user.name, role: user.role }, org: { id: org._id, name: org.name, tier: org.tier, logoUrl: org.logoUrl } });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// ══════════════════════════════════════════════
// ORG
// ══════════════════════════════════════════════
app.get('/org', authenticate, requireOrg, async (req, res) => {
  const seats = await Promise.all((req.org.seats || []).map(async s => {
    const u = s.userId ? await User.findById(s.userId).select('email name role') : null;
    return { ...s.toObject(), user: u };
  }));
  res.json({ ...req.org.toObject(), seats, tierConfig: TIERS[req.org.tier] });
});

app.patch('/org', authenticate, requireOrg, async (req, res) => {
  try {
    const org = req.org;
    if (org.ownerId.toString() !== req.userId) return res.status(403).json({ error: 'Only owner can edit org' });
    ['name','logoUrl'].forEach(k => { if (req.body[k] !== undefined) org[k] = req.body[k]; });
    await org.save();
    res.json(org);
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// Invite seat
app.post('/org/seats', authenticate, requireOrg, async (req, res) => {
  try {
    const { email, role } = req.body;
    const tier = TIERS[req.org.tier];
    if ((req.org.seats || []).length >= tier.seats - 1) return res.status(400).json({ error: `Seat limit reached for ${tier.name} plan` });
    const existing = req.org.seats.find(s => s.email === email);
    if (existing) return res.status(400).json({ error: 'Already invited' });
    req.org.seats.push({ email, role: role || 'staff', invitedAt: new Date() });
    await req.org.save();
    res.json(req.org.seats);
  } catch (err) { res.status(400).json({ error: err.message }); }
});

app.delete('/org/seats/:email', authenticate, requireOrg, async (req, res) => {
  try {
    req.org.seats = req.org.seats.filter(s => s.email !== req.params.email);
    await req.org.save();
    res.json({ deleted: true });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// ══════════════════════════════════════════════
// COMPANIES — scoped to org
// ══════════════════════════════════════════════
app.post('/companies', authenticate, requireOrg, async (req, res) => {
  try {
    const tier = TIERS[req.org.tier];
    const count = await Company.countDocuments({ orgId: req.org._id });
    if (count >= tier.companies) return res.status(400).json({ error: `Company limit reached for ${tier.name} plan (${tier.companies} max)` });
    const company = await Company.create({ ...req.body, orgId: req.org._id, userId: req.userId, documents: getDefaultDocuments() });
    res.json(company);
  } catch (err) { res.status(400).json({ error: err.message }); }
});

app.get('/companies', authenticate, requireOrg, async (req, res) => {
  try {
    const companies = await Company.find({ orgId: req.org._id });
    res.json(companies);
  } catch (err) { res.status(400).json({ error: err.message }); }
});

app.get('/companies/:id', authenticate, requireOrg, async (req, res) => {
  try {
    const company = await Company.findOne({ _id: req.params.id, orgId: req.org._id });
    if (!company) return res.status(403).json({ error: 'Unauthorized' });
    res.json(company);
  } catch (err) { res.status(400).json({ error: err.message }); }
});

app.patch('/companies/:id', authenticate, requireOrg, async (req, res) => {
  try {
    const company = await Company.findOne({ _id: req.params.id, orgId: req.org._id });
    if (!company) return res.status(403).json({ error: 'Unauthorized' });
    const allowed = ['name','rcNumber','industry','businessType','contact','address','taxId','pensionId','itfId','nsitfId','notes','logoUrl'];
    allowed.forEach(k => { if (req.body[k] !== undefined) company[k] = req.body[k]; });
    await company.save();
    res.json(company);
  } catch (err) { res.status(400).json({ error: err.message }); }
});

app.delete('/companies/:id', authenticate, requireOrg, async (req, res) => {
  try {
    const company = await Company.findOneAndDelete({ _id: req.params.id, orgId: req.org._id });
    if (!company) return res.status(403).json({ error: 'Unauthorized' });
    await Opportunity.deleteMany({ companyId: req.params.id });
    await SharedView.deleteMany({ companyId: req.params.id });
    res.json({ deleted: true });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// ══════════════════════════════════════════════
// DOCUMENTS
// ══════════════════════════════════════════════
app.patch('/companies/:companyId/documents/:docId', authenticate, requireOrg, async (req, res) => {
  try {
    const company = await Company.findOne({ _id: req.params.companyId, orgId: req.org._id });
    if (!company) return res.status(403).json({ error: 'Unauthorized' });
    const doc = company.documents.id(req.params.docId);
    if (!doc) return res.status(404).json({ error: 'Document not found' });
    const allowed = ['name','category','status','required','expiryDate','issueDate','notes','owner','agentId'];
    allowed.forEach(k => { if (req.body[k] !== undefined) doc[k] = req.body[k]; });
    await company.save();
    res.json(doc);
  } catch (err) { res.status(400).json({ error: err.message }); }
});

app.post('/companies/:companyId/documents', authenticate, requireOrg, async (req, res) => {
  try {
    const company = await Company.findOne({ _id: req.params.companyId, orgId: req.org._id });
    if (!company) return res.status(403).json({ error: 'Unauthorized' });
    company.documents.push(req.body);
    await company.save();
    res.json(company);
  } catch (err) { res.status(400).json({ error: err.message }); }
});

app.delete('/companies/:companyId/documents/:docId', authenticate, requireOrg, async (req, res) => {
  try {
    const company = await Company.findOne({ _id: req.params.companyId, orgId: req.org._id });
    if (!company) return res.status(403).json({ error: 'Unauthorized' });
    company.documents.id(req.params.docId).deleteOne();
    await company.save();
    res.json({ deleted: true });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

app.post('/companies/:companyId/documents/:docId/files', authenticate, requireOrg, async (req, res) => {
  try {
    const company = await Company.findOne({ _id: req.params.companyId, orgId: req.org._id });
    if (!company) return res.status(403).json({ error: 'Unauthorized' });
    const doc = company.documents.id(req.params.docId);
    if (!doc) return res.status(404).json({ error: 'Document not found' });
    const { name, data, size } = req.body;
    doc.files.push({ id: Date.now().toString(), name, uploadedAt: new Date(), size, url: data });
    doc.status = 'available';
    await company.save();
    res.json(doc);
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// ══════════════════════════════════════════════
// AGENTS
// ══════════════════════════════════════════════
app.get('/companies/:companyId/agents', authenticate, requireOrg, async (req, res) => {
  try {
    const company = await Company.findOne({ _id: req.params.companyId, orgId: req.org._id });
    if (!company) return res.status(403).json({ error: 'Unauthorized' });
    res.json(company.agents || []);
  } catch (err) { res.status(400).json({ error: err.message }); }
});

app.post('/companies/:companyId/agents', authenticate, requireOrg, async (req, res) => {
  try {
    const company = await Company.findOne({ _id: req.params.companyId, orgId: req.org._id });
    if (!company) return res.status(403).json({ error: 'Unauthorized' });
    company.agents.push(req.body);
    await company.save();
    res.json(company.agents[company.agents.length - 1]);
  } catch (err) { res.status(400).json({ error: err.message }); }
});

app.patch('/companies/:companyId/agents/:agentId', authenticate, requireOrg, async (req, res) => {
  try {
    const company = await Company.findOne({ _id: req.params.companyId, orgId: req.org._id });
    if (!company) return res.status(403).json({ error: 'Unauthorized' });
    const agent = company.agents.id(req.params.agentId);
    if (!agent) return res.status(404).json({ error: 'Agent not found' });
    Object.assign(agent, req.body);
    await company.save();
    res.json(agent);
  } catch (err) { res.status(400).json({ error: err.message }); }
});

app.delete('/companies/:companyId/agents/:agentId', authenticate, requireOrg, async (req, res) => {
  try {
    const company = await Company.findOne({ _id: req.params.companyId, orgId: req.org._id });
    if (!company) return res.status(403).json({ error: 'Unauthorized' });
    company.agents.id(req.params.agentId).deleteOne();
    await company.save();
    res.json({ deleted: true });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// ══════════════════════════════════════════════
// OPPORTUNITIES
// ══════════════════════════════════════════════
app.post('/companies/:companyId/opportunities', authenticate, requireOrg, async (req, res) => {
  try {
    const company = await Company.findOne({ _id: req.params.companyId, orgId: req.org._id });
    if (!company) return res.status(403).json({ error: 'Unauthorized' });
    const opportunity = await Opportunity.create({ ...req.body, companyId: req.params.companyId });
    res.json(opportunity);
  } catch (err) { res.status(400).json({ error: err.message }); }
});

app.get('/companies/:companyId/opportunities', authenticate, requireOrg, async (req, res) => {
  try {
    const company = await Company.findOne({ _id: req.params.companyId, orgId: req.org._id });
    if (!company) return res.status(403).json({ error: 'Unauthorized' });
    const opportunities = await Opportunity.find({ companyId: req.params.companyId });
    res.json(opportunities);
  } catch (err) { res.status(400).json({ error: err.message }); }
});

app.patch('/opportunities/:id', authenticate, requireOrg, async (req, res) => {
  try {
    const opportunity = await Opportunity.findById(req.params.id);
    if (!opportunity) return res.status(404).json({ error: 'Not found' });
    const company = await Company.findOne({ _id: opportunity.companyId, orgId: req.org._id });
    if (!company) return res.status(403).json({ error: 'Unauthorized' });
    Object.assign(opportunity, req.body);
    await opportunity.save();
    res.json(opportunity);
  } catch (err) { res.status(400).json({ error: err.message }); }
});

app.delete('/opportunities/:id', authenticate, requireOrg, async (req, res) => {
  try {
    const opportunity = await Opportunity.findById(req.params.id);
    if (!opportunity) return res.status(404).json({ error: 'Not found' });
    const company = await Company.findOne({ _id: opportunity.companyId, orgId: req.org._id });
    if (!company) return res.status(403).json({ error: 'Unauthorized' });
    await opportunity.deleteOne();
    res.json({ deleted: true });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// ══════════════════════════════════════════════
// SHARED VIEWS
// ══════════════════════════════════════════════
app.post('/companies/:companyId/shared-views', authenticate, requireOrg, async (req, res) => {
  try {
    const company = await Company.findOne({ _id: req.params.companyId, orgId: req.org._id });
    if (!company) return res.status(403).json({ error: 'Unauthorized' });
    const token = crypto.randomBytes(20).toString('hex');
    const view = await SharedView.create({
      companyId: req.params.companyId,
      token,
      label: req.body.label || 'Shared View',
      agentId: req.body.agentId || '',
      docIds: req.body.docIds || [],
      industries: req.body.industries || [],
      canComment: req.body.canComment || false,
      expiresAt: req.body.expiresAt ? new Date(req.body.expiresAt) : null,
    });
    res.json({ ...view.toObject(), url: `/share/${token}` });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

app.get('/companies/:companyId/shared-views', authenticate, requireOrg, async (req, res) => {
  try {
    const company = await Company.findOne({ _id: req.params.companyId, orgId: req.org._id });
    if (!company) return res.status(403).json({ error: 'Unauthorized' });
    const views = await SharedView.find({ companyId: req.params.companyId });
    res.json(views.map(v => ({ ...v.toObject(), url: `/share/${v.token}` })));
  } catch (err) { res.status(400).json({ error: err.message }); }
});

app.delete('/shared-views/:id', authenticate, requireOrg, async (req, res) => {
  try {
    const view = await SharedView.findById(req.params.id);
    if (!view) return res.status(404).json({ error: 'Not found' });
    const company = await Company.findOne({ _id: view.companyId, orgId: req.org._id });
    if (!company) return res.status(403).json({ error: 'Unauthorized' });
    await view.deleteOne();
    res.json({ deleted: true });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// Public shared view endpoint
app.get('/share/:token', async (req, res) => {
  // Browser navigation — serve the SPA which detects the /share/ path and renders the view
  const acceptsHtml = req.headers.accept && req.headers.accept.includes('text/html');
  if (acceptsHtml) return res.sendFile(join(__dirname, 'public', 'index.html'));

  // API / fetch call — return JSON data
  try {
    const view = await SharedView.findOne({ token: req.params.token });
    if (!view) return res.status(404).json({ error: 'Share link not found or expired' });
    if (view.expiresAt && view.expiresAt < new Date()) return res.status(410).json({ error: 'This share link has expired' });
    const company = await Company.findById(view.companyId);
    if (!company) return res.status(404).json({ error: 'Company not found' });

    let docs = company.documents;
    if (view.docIds && view.docIds.length > 0) {
      docs = docs.filter(d => view.docIds.includes(d._id.toString()));
    }
    if (view.industries && view.industries.length > 0) {
      docs = docs.filter(d => view.industries.includes(d.category));
    }

    const agent = view.agentId ? company.agents.id(view.agentId) : null;

    res.json({
      label: view.label,
      companyName: company.name,
      industry: company.industry,
      documents: docs.map(d => ({
        id: d._id, name: d.name, category: d.category,
        status: d.status, required: d.required,
        expiryDate: d.expiryDate, issueDate: d.issueDate, notes: d.notes,
      })),
      agent: agent ? { name: agent.name, role: agent.role, agency: agent.agency, phone: agent.phone, email: agent.email, whatsapp: agent.whatsapp } : null,
      canComment: view.canComment,
      createdAt: view.createdAt,
    });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// Serve shared view page
app.get('/share/:token/view', (req, res) => {
  res.sendFile(join(__dirname, 'public', 'index.html'));
});

// ══════════════════════════════════════════════
// DISMISSED ALERTS
// ══════════════════════════════════════════════
app.get('/alerts/dismissed', authenticate, async (req, res) => {
  try {
    const dismissed = await DismissedAlert.find({ userId: req.userId });
    res.json(dismissed.map(d => d.fingerprint));
  } catch (err) { res.status(400).json({ error: err.message }); }
});

app.post('/alerts/dismiss', authenticate, async (req, res) => {
  try {
    const { fingerprint } = req.body;
    await DismissedAlert.findOneAndUpdate(
      { userId: req.userId, fingerprint },
      { userId: req.userId, fingerprint, dismissedAt: new Date() },
      { upsert: true }
    );
    res.json({ dismissed: true });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

app.delete('/alerts/dismissed', authenticate, async (req, res) => {
  try {
    await DismissedAlert.deleteMany({ userId: req.userId });
    res.json({ cleared: true });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// ══════════════════════════════════════════════
// PUSH NOTIFICATIONS (Web Push)
// ══════════════════════════════════════════════
app.post('/push/subscribe', authenticate, async (req, res) => {
  try {
    const { subscription } = req.body;
    await PushSub.findOneAndUpdate(
      { userId: req.userId },
      { userId: req.userId, subscription },
      { upsert: true }
    );
    res.json({ subscribed: true });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

app.delete('/push/unsubscribe', authenticate, async (req, res) => {
  try {
    await PushSub.deleteMany({ userId: req.userId });
    res.json({ unsubscribed: true });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// VAPID public key endpoint (for frontend subscription)
app.get('/push/vapid-public-key', (req, res) => {
  res.json({ key: process.env.VAPID_PUBLIC_KEY || null });
});

// Internal: send a push to a user (called by scheduled jobs or triggers)
// To enable real push: npm install web-push, then set VAPID_PUBLIC_KEY + VAPID_PRIVATE_KEY + VAPID_EMAIL in .env
// Generate keys with: npx web-push generate-vapid-keys
app.post('/push/send', authenticate, async (req, res) => {
  try {
    const { title, body, url, urgent } = req.body;
    const subs = await PushSub.find({ userId: req.userId });
    if (!subs.length) return res.json({ sent: 0 });

    // Only attempt real push if web-push is configured
    if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
      try {
        const webpush = await import('web-push');
        webpush.default.setVapidDetails(
          process.env.VAPID_EMAIL || 'mailto:compliancetracker@gmail.com',
          process.env.VAPID_PUBLIC_KEY,
          process.env.VAPID_PRIVATE_KEY
        );
        const payload = JSON.stringify({ title: title || 'ComplianceHQ', body, url: url || '/', urgent: !!urgent });
        await Promise.allSettled(subs.map(s => webpush.default.sendNotification(s.subscription, payload)));
      } catch(e) { console.warn('web-push not available:', e.message); }
    }
    res.json({ sent: subs.length });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// ══════════════════════════════════════════════
// HELPER
// ══════════════════════════════════════════════
function getDefaultDocuments() {
  return [
    { name: 'Certificate of Incorporation',       category: 'Legal',      status: 'missing', required: true },
    { name: 'CAC Form / Status Report',            category: 'Legal',      status: 'missing', required: true },
    { name: 'Memorandum of Association',           category: 'Legal',      status: 'missing', required: true },
    { name: 'Articles of Association',             category: 'Legal',      status: 'missing', required: true },
    { name: 'Annual Returns (NK1)',                category: 'Compliance', status: 'missing', required: true },
    { name: 'Tax Clearance Certificate (TCC)',     category: 'Tax',        status: 'missing', required: true },
    { name: 'VAT Registration',                    category: 'Tax',        status: 'missing', required: false },
    { name: 'ITF Compliance Certificate',          category: 'Compliance', status: 'missing', required: false },
    { name: 'NSITF Certificate',                   category: 'Compliance', status: 'missing', required: false },
    { name: 'Audited Financial Statements (3 yrs)',category: 'Financial',  status: 'missing', required: true },
    { name: 'Bank Reference Letter',               category: 'Financial',  status: 'missing', required: false },
    { name: 'Company Profile',                     category: 'Business',   status: 'missing', required: true },
    { name: 'Business Plan',                       category: 'Business',   status: 'missing', required: false },
  ];
}

// Catch-all
app.get('*', (req, res) => res.sendFile(join(__dirname, 'public', 'index.html')));

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
