// Regression tests: a user in Org B must never be able to read or write
// Org A's companies, documents, agents, opportunities, or shared views —
// even when they know (or guess) Org A's document/company IDs.
//
// These spin up the real server.js against a real MongoDB and exercise it
// over HTTP, because server.js has no exported app / no dependency-injected
// DB — it's a single file with top-level side effects (mongoose.connect,
// cron.schedule, app.listen). Spawning the real process is the least
// invasive way to test it without restructuring the app.
//
// Uses mongodb-memory-server by default — no external MongoDB needed, it
// downloads and runs a real mongod in-process for the duration of the test.
// If your environment can't reach the internet to fetch that binary (e.g. a
// network-restricted sandbox), set TEST_MONGO_URI to a real, disposable
// MongoDB instead and this suite will use that.
//
// Run with: npm test
//
// NOTE: written and reviewed, but NOT executed in the environment this was
// authored in — that sandbox's own network policy blocks the mongodb-memory-
// server binary download (confirmed directly) and Docker has no running
// daemon there either. Run this in a normal environment (CI, local machine)
// before relying on it — see MASTER_DOCUMENT.md > Verification.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';

const PORT = process.env.TEST_PORT || 5410;
const BASE = `http://127.0.0.1:${PORT}`;

let serverProcess;
let mongod;

async function waitForServer(timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${BASE}/tier-features`);
      if (res.ok) return;
    } catch { /* not up yet */ }
    await new Promise(r => setTimeout(r, 300));
  }
  throw new Error('Server did not become ready in time');
}

async function api(path, opts = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
  });
  const text = await res.text();
  let body;
  try { body = JSON.parse(text); } catch { body = text; }
  return { status: res.status, body };
}

async function signup(email) {
  const { status, body } = await api('/auth/signup', {
    method: 'POST',
    body: JSON.stringify({ email, password: 'test-password-123', name: email }),
  });
  assert.equal(status, 200, `signup failed for ${email}: ${JSON.stringify(body)}`);
  return body; // { token, user, org }
}

before(async () => {
  let mongoUri = process.env.TEST_MONGO_URI;
  if (!mongoUri) {
    const { MongoMemoryServer } = await import('mongodb-memory-server');
    mongod = await MongoMemoryServer.create();
    mongoUri = mongod.getUri();
  }

  // ADMIN_EMAILS bypasses tier-gating (requireFeature) so this suite tests
  // org-scoping (the actual IDOR-relevant check) in isolation from billing
  // tier concerns — otherwise a starter-tier 403 on bid_tracker/agent_management
  // would be indistinguishable from a genuine cross-org-access 403.
  serverProcess = spawn(process.execPath, ['server.js'], {
    env: {
      ...process.env,
      PORT: String(PORT),
      MONGO_URI: mongoUri,
      JWT_SECRET: 'test-secret-do-not-use-in-production',
      ADMIN_EMAILS: 'orga@isolation-test.example,orgb@isolation-test.example',
    },
    stdio: 'pipe',
  });
  await waitForServer();
});

after(async () => {
  serverProcess?.kill();
  await mongod?.stop();
});

test('cross-org isolation', async (t) => {
  const a = await signup(`orga+${Date.now()}@isolation-test.example`);
  const b = await signup(`orgb+${Date.now()}@isolation-test.example`);
  const authA = { Authorization: `Bearer ${a.token}` };
  const authB = { Authorization: `Bearer ${b.token}` };

  // Org A creates a company, a document on it, and an agent.
  const company = (await api('/companies', { method: 'POST', headers: authA, body: JSON.stringify({ name: 'Org A Co' }) })).body;
  assert.ok(company._id, 'company creation should return an _id');

  const doc = (await api(`/companies/${company._id}/documents`, {
    method: 'POST', headers: authA, body: JSON.stringify({ name: 'Secret Doc', category: 'Legal' }),
  })).body;
  const docId = doc.documents?.at(-1)?._id;
  assert.ok(docId, 'document creation should return the new doc id');

  const agent = (await api(`/companies/${company._id}/agents`, {
    method: 'POST', headers: authA, body: JSON.stringify({ name: 'Secret Agent' }),
  })).body;
  assert.ok(agent._id, 'agent creation should return an _id');

  const opp = (await api(`/companies/${company._id}/opportunities`, {
    method: 'POST', headers: authA, body: JSON.stringify({ title: 'Secret Bid' }),
  })).body;
  assert.ok(opp._id, 'opportunity creation should return an _id');

  const sharedView = (await api(`/companies/${company._id}/shared-views`, {
    method: 'POST', headers: authA, body: JSON.stringify({ label: 'Secret Link' }),
  })).body;
  assert.ok(sharedView._id, 'shared view creation should return an _id');

  await t.test('Org B cannot read Org A company by ID', async () => {
    const { status } = await api(`/companies/${company._id}`, { headers: authB });
    assert.equal(status, 403);
  });

  await t.test('Org B company list does not include Org A company', async () => {
    const { status, body } = await api('/companies', { headers: authB });
    assert.equal(status, 200);
    assert.ok(!body.some(c => c._id === company._id), 'Org A company leaked into Org B list');
  });

  await t.test('Org B cannot update Org A company', async () => {
    const { status } = await api(`/companies/${company._id}`, { method: 'PATCH', headers: authB, body: JSON.stringify({ name: 'pwned' }) });
    assert.equal(status, 403);
  });

  await t.test('Org B cannot delete Org A company', async () => {
    const { status } = await api(`/companies/${company._id}`, { method: 'DELETE', headers: authB });
    assert.equal(status, 403);
  });

  await t.test('Org B cannot update Org A document', async () => {
    const { status } = await api(`/companies/${company._id}/documents/${docId}`, { method: 'PATCH', headers: authB, body: JSON.stringify({ status: 'submitted' }) });
    assert.equal(status, 403);
  });

  await t.test('Org B cannot add a document to Org A company', async () => {
    const { status } = await api(`/companies/${company._id}/documents`, { method: 'POST', headers: authB, body: JSON.stringify({ name: 'injected' }) });
    assert.equal(status, 403);
  });

  await t.test('Org B cannot delete Org A document', async () => {
    const { status } = await api(`/companies/${company._id}/documents/${docId}`, { method: 'DELETE', headers: authB });
    assert.equal(status, 403);
  });

  await t.test('Org B cannot read Org A agents', async () => {
    const { status } = await api(`/companies/${company._id}/agents`, { headers: authB });
    assert.equal(status, 403);
  });

  await t.test('Org B cannot update Org A agent', async () => {
    const { status } = await api(`/companies/${company._id}/agents/${agent._id}`, { method: 'PATCH', headers: authB, body: JSON.stringify({ name: 'pwned' }) });
    assert.equal(status, 403);
  });

  await t.test('Org B cannot delete Org A agent', async () => {
    const { status } = await api(`/companies/${company._id}/agents/${agent._id}`, { method: 'DELETE', headers: authB });
    assert.equal(status, 403);
  });

  await t.test('Org B cannot create an opportunity under Org A company', async () => {
    const { status } = await api(`/companies/${company._id}/opportunities`, { method: 'POST', headers: authB, body: JSON.stringify({ title: 'injected' }) });
    assert.equal(status, 403);
  });

  await t.test('Org B cannot read Org A opportunities', async () => {
    const { status } = await api(`/companies/${company._id}/opportunities`, { headers: authB });
    assert.equal(status, 403);
  });

  await t.test('Org B cannot update Org A opportunity directly by ID', async () => {
    const { status } = await api(`/opportunities/${opp._id}`, { method: 'PATCH', headers: authB, body: JSON.stringify({ title: 'pwned' }) });
    assert.equal(status, 403);
  });

  await t.test('Org B cannot delete Org A opportunity directly by ID', async () => {
    const { status } = await api(`/opportunities/${opp._id}`, { method: 'DELETE', headers: authB });
    assert.equal(status, 403);
  });

  await t.test('Org B cannot list Org A shared views', async () => {
    const { status } = await api(`/companies/${company._id}/shared-views`, { headers: authB });
    assert.equal(status, 403);
  });

  await t.test('Org B cannot delete Org A shared view directly by ID', async () => {
    const { status } = await api(`/shared-views/${sharedView._id}`, { method: 'DELETE', headers: authB });
    assert.equal(status, 403);
  });

  // Sanity check: the test setup itself is valid — Org A can access its own data.
  await t.test('sanity: Org A can read its own company', async () => {
    const { status, body } = await api(`/companies/${company._id}`, { headers: authA });
    assert.equal(status, 200);
    assert.equal(body._id, company._id);
  });
});
