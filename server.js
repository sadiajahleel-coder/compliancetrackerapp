// server.js — Express + MongoDB + JWT
import express from 'express';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import cors from 'cors';
import dotenv from 'dotenv';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

dotenv.config();
const app = express();

app.use(express.json());
app.use(cors());

// Serve frontend
app.use(express.static(join(__dirname, 'public')));

// MongoDB Connection
mongoose.connect(process.env.MONGO_URI || 'mongodb://localhost:27017/compliance-tracker');

// ============= SCHEMAS =============

const UserSchema = new mongoose.Schema({
  email: { type: String, unique: true, required: true },
  password: { type: String, required: true },
  name: String,
  role: { type: String, enum: ['admin', 'staff'], default: 'staff' },
  createdAt: { type: Date, default: Date.now },
});

const DocumentSchema = new mongoose.Schema({
  name: String,
  category: String,
  status: { type: String, enum: ['missing', 'available', 'expired', 'in-progress', 'submitted'], default: 'missing' },
  required: Boolean,
  expiryDate: Date,
  issueDate: Date,
  files: [{
    id: String,
    name: String,
    uploadedAt: Date,
    size: Number,
    url: String, // S3 or local file path
  }],
  notes: String,
  notes: String,
  agentId: String, // reference to agent in company.agents array
  owner: String,
});

const AgentSchema = new mongoose.Schema({
  name: { type: String, required: true },
  role: String,
  agency: String,
  phone: String,
  email: String,
  whatsapp: String,
  notes: String,
});

const CompanySchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  name: { type: String, required: true },
  rcNumber: String,
  industry: String,
  taxId: String,
  businessType: String,
  age: Number,
  contact: String,
  address: String,
  pensionId: String,
  itfId: String,
  nsitfId: String,
  notes: String,
  documents: [DocumentSchema],
  agents: [AgentSchema],
  createdAt: { type: Date, default: Date.now },
});

});

const OpportunitySchema = new mongoose.Schema({
  companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true },
  title: String,
  client: String,
  type: { type: String, enum: ['government', 'private'], default: 'government' },
  deadline: Date,
  requiredDocs: [String], // Document IDs
  submittedDocs: [String],
  status: { type: String, enum: ['drafting', 'ready', 'submitted', 'won', 'lost'], default: 'drafting' },
  completionPercent: Number,
  notes: String,
  createdAt: { type: Date, default: Date.now },
});

const User = mongoose.model('User', UserSchema);
const Company = mongoose.model('Company', CompanySchema);
const Opportunity = mongoose.model('Opportunity', OpportunitySchema);

// ============= MIDDLEWARE =============

const authenticate = (req, res, next) => {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'No token' });
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET || 'secret');
    req.userId = decoded.id;
    next();
  } catch {
    res.status(401).json({ error: 'Invalid token' });
  }
};

// ============= AUTH ENDPOINTS =============

app.post('/auth/signup', async (req, res) => {
  try {
    const { email, password, name } = req.body;
    const hashed = await bcrypt.hash(password, 10);
    const user = await User.create({ email, password: hashed, name });
    const token = jwt.sign({ id: user._id }, process.env.JWT_SECRET || 'secret');
    res.json({ token, user: { id: user._id, email, name } });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    const user = await User.findOne({ email });
    if (!user || !(await bcrypt.compare(password, user.password))) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }
    const token = jwt.sign({ id: user._id }, process.env.JWT_SECRET || 'secret');
    res.json({ token, user: { id: user._id, email: user.email, name: user.name } });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ============= COMPANY ENDPOINTS =============

app.post('/companies', authenticate, async (req, res) => {
  try {
    const company = await Company.create({
      ...req.body,
      userId: req.userId,
      documents: getDefaultDocuments(),
    });
    res.json(company);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/companies', authenticate, async (req, res) => {
  try {
    const companies = await Company.find({ userId: req.userId });
    res.json(companies);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/companies/:id', authenticate, async (req, res) => {
  try {
    const company = await Company.findById(req.params.id);
    if (!company || company.userId.toString() !== req.userId) {
      return res.status(403).json({ error: 'Unauthorized' });
    }
    res.json(company);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ============= PATCH COMPANY =====================
app.patch('/companies/:id', authenticate, async (req, res) => {
  try {
    const company = await Company.findById(req.params.id);
    if (!company || company.userId.toString() !== req.userId) {
      return res.status(403).json({ error: 'Unauthorized' });
    }
    const allowed = ['name','rcNumber','industry','businessType','contact','address','taxId','pensionId','itfId','nsitfId','notes'];
    allowed.forEach(k => { if (req.body[k] !== undefined) company[k] = req.body[k]; });
    await company.save();
    res.json(company);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ============= DOCUMENT ENDPOINTS =============

app.patch('/companies/:companyId/documents/:docId', authenticate, async (req, res) => {
  try {
    const company = await Company.findById(req.params.companyId);
    if (!company || company.userId.toString() !== req.userId) {
      return res.status(403).json({ error: 'Unauthorized' });
    }
    const doc = company.documents.id(req.params.docId);
    if (!doc) return res.status(404).json({ error: 'Document not found' });
    
    const allowed = ['name','category','status','required','expiryDate','issueDate','notes','owner','agentId'];
    allowed.forEach(k => { if (req.body[k] !== undefined) doc[k] = req.body[k]; });
    await company.save();
    res.json(doc);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Add document to company
app.post('/companies/:companyId/documents', authenticate, async (req, res) => {
  try {
    const company = await Company.findById(req.params.companyId);
    if (!company || company.userId.toString() !== req.userId) {
      return res.status(403).json({ error: 'Unauthorized' });
    }
    company.documents.push(req.body);
    await company.save();
    res.json(company);
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// Delete document from company
app.delete('/companies/:companyId/documents/:docId', authenticate, async (req, res) => {
  try {
    const company = await Company.findById(req.params.companyId);
    if (!company || company.userId.toString() !== req.userId) {
      return res.status(403).json({ error: 'Unauthorized' });
    }
    company.documents.id(req.params.docId).deleteOne();
    await company.save();
    res.json({ deleted: true });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// Delete bid
app.delete('/opportunities/:id', authenticate, async (req, res) => {
  try {
    const opportunity = await Opportunity.findById(req.params.id);
    if (!opportunity) return res.status(404).json({ error: 'Not found' });
    const company = await Company.findById(opportunity.companyId);
    if (!company || company.userId.toString() !== req.userId) return res.status(403).json({ error: 'Unauthorized' });
    await opportunity.deleteOne();
    res.json({ deleted: true });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// ============= FILE UPLOAD TO DOCUMENT =============
app.post('/companies/:companyId/documents/:docId/files', authenticate, async (req, res) => {
  try {
    const company = await Company.findById(req.params.companyId);
    if (!company || company.userId.toString() !== req.userId) {
      return res.status(403).json({ error: 'Unauthorized' });
    }
    const doc = company.documents.id(req.params.docId);
    if (!doc) return res.status(404).json({ error: 'Document not found' });
    const { name, data, size } = req.body; // base64 data from frontend
    doc.files.push({ id: new Date().getTime().toString(), name, uploadedAt: new Date(), size, url: data });
    doc.status = 'available';
    await company.save();
    res.json(doc);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ============= ADD DOCUMENT ENDPOINT =============
app.post('/companies/:companyId/documents', authenticate, async (req, res) => {
  try {
    const company = await Company.findById(req.params.companyId);
    if (!company || company.userId.toString() !== req.userId) {
      return res.status(403).json({ error: 'Unauthorized' });
    }
    company.documents.push(req.body);
    await company.save();
    res.json(company);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ============= DELETE DOCUMENT ENDPOINT =============
app.delete('/companies/:companyId/documents/:docId', authenticate, async (req, res) => {
  try {
    const company = await Company.findById(req.params.companyId);
    if (!company || company.userId.toString() !== req.userId) {
      return res.status(403).json({ error: 'Unauthorized' });
    }
    company.documents.id(req.params.docId).deleteOne();
    await company.save();
    res.json({ deleted: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ============= OPPORTUNITY ENDPOINTS =============

app.post('/companies/:companyId/opportunities', authenticate, async (req, res) => {
  try {
    const company = await Company.findById(req.params.companyId);
    if (!company || company.userId.toString() !== req.userId) {
      return res.status(403).json({ error: 'Unauthorized' });
    }
    const opportunity = await Opportunity.create({
      ...req.body,
      companyId: req.params.companyId,
    });
    res.json(opportunity);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/companies/:companyId/opportunities', authenticate, async (req, res) => {
  try {
    const company = await Company.findById(req.params.companyId);
    if (!company || company.userId.toString() !== req.userId) {
      return res.status(403).json({ error: 'Unauthorized' });
    }
    const opportunities = await Opportunity.find({ companyId: req.params.companyId });
    res.json(opportunities);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.patch('/opportunities/:id', authenticate, async (req, res) => {
  try {
    const opportunity = await Opportunity.findById(req.params.id);
    if (!opportunity) return res.status(404).json({ error: 'Not found' });
    
    const company = await Company.findById(opportunity.companyId);
    if (!company || company.userId.toString() !== req.userId) {
      return res.status(403).json({ error: 'Unauthorized' });
    }
    
    Object.assign(opportunity, req.body);
    await opportunity.save();
    res.json(opportunity);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ============= DELETE OPPORTUNITY =============
app.delete('/opportunities/:id', authenticate, async (req, res) => {
  try {
    const opportunity = await Opportunity.findById(req.params.id);
    if (!opportunity) return res.status(404).json({ error: 'Not found' });
    const company = await Company.findById(opportunity.companyId);
    if (!company || company.userId.toString() !== req.userId) {
      return res.status(403).json({ error: 'Unauthorized' });
    }
    await opportunity.deleteOne();
    res.json({ deleted: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ============= HELPER =============

function getDefaultDocuments() {
  return [
    { name: 'Certificate of Incorporation', category: 'Legal', status: 'missing', required: true },
    { name: 'CAC Form / Status Report', category: 'Legal', status: 'missing', required: true },
    { name: 'Memorandum of Association', category: 'Legal', status: 'missing', required: true },
    { name: 'Articles of Association', category: 'Legal', status: 'missing', required: true },
    { name: 'Annual Returns (NK1)', category: 'Compliance', status: 'missing', required: true },
    { name: 'Tax Clearance Certificate (TCC)', category: 'Tax', status: 'missing', required: true },
    { name: 'VAT Registration', category: 'Tax', status: 'missing', required: false },
    { name: 'ITF Compliance Certificate', category: 'Compliance', status: 'missing', required: false },
    { name: 'NSITF Certificate', category: 'Compliance', status: 'missing', required: false },
    { name: 'Audited Financial Statements (3 yrs)', category: 'Financial', status: 'missing', required: true },
    { name: 'Bank Reference Letter', category: 'Financial', status: 'missing', required: false },
    { name: 'Company Profile', category: 'Business', status: 'missing', required: true },
    { name: 'Business Plan', category: 'Business', status: 'missing', required: false },
  ];
}

// ============= AGENT ENDPOINTS =============

// Get all agents
app.get('/companies/:companyId/agents', authenticate, async (req, res) => {
  try {
    const company = await Company.findById(req.params.companyId);
    if (!company || company.userId.toString() !== req.userId) return res.status(403).json({ error: 'Unauthorized' });
    res.json(company.agents || []);
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// Add agent
app.post('/companies/:companyId/agents', authenticate, async (req, res) => {
  try {
    const company = await Company.findById(req.params.companyId);
    if (!company || company.userId.toString() !== req.userId) return res.status(403).json({ error: 'Unauthorized' });
    company.agents.push(req.body);
    await company.save();
    res.json(company.agents[company.agents.length - 1]);
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// Update agent
app.patch('/companies/:companyId/agents/:agentId', authenticate, async (req, res) => {
  try {
    const company = await Company.findById(req.params.companyId);
    if (!company || company.userId.toString() !== req.userId) return res.status(403).json({ error: 'Unauthorized' });
    const agent = company.agents.id(req.params.agentId);
    if (!agent) return res.status(404).json({ error: 'Agent not found' });
    Object.assign(agent, req.body);
    await company.save();
    res.json(agent);
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// Delete agent
app.delete('/companies/:companyId/agents/:agentId', authenticate, async (req, res) => {
  try {
    const company = await Company.findById(req.params.companyId);
    if (!company || company.userId.toString() !== req.userId) return res.status(403).json({ error: 'Unauthorized' });
    company.agents.id(req.params.agentId).deleteOne();
    await company.save();
    res.json({ deleted: true });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// Catch-all: serve frontend for any non-API route
app.get('*', (req, res) => {
  res.sendFile(join(__dirname, 'public', 'index.html'));
});

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
