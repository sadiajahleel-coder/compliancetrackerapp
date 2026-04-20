import React, { useState, useEffect } from 'react';
import { AlertCircle, CheckCircle2, Clock, FileText, Plus, Trash2, TrendingUp, LogOut, User, Lock, Mail } from 'lucide-react';

const API = 'https://compliancetrackerapp.onrender.com';

// ─── AUTH HELPERS ───────────────────────────────────────────────
const getToken = () => localStorage.getItem('ct_token');
const setToken = (t) => localStorage.setItem('ct_token', t);
const clearToken = () => localStorage.removeItem('ct_token');

const authFetch = async (path, options = {}) => {
  const res = await fetch(`${API}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${getToken()}`,
      ...(options.headers || {}),
    },
  });
  if (!res.ok) throw await res.json();
  return res.json();
};

// ─── LOGIN / SIGNUP SCREEN ───────────────────────────────────────
const AuthScreen = ({ onAuth }) => {
  const [mode, setMode] = useState('login');
  const [form, setForm] = useState({ email: '', password: '', name: '' });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const submit = async () => {
    setError('');
    setLoading(true);
    try {
      const endpoint = mode === 'login' ? '/auth/login' : '/auth/signup';
      const body = mode === 'login'
        ? { email: form.email, password: form.password }
        : { email: form.email, password: form.password, name: form.name };

      const data = await fetch(`${API}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then(r => r.json());

      if (data.error) throw new Error(data.error);
      setToken(data.token);
      onAuth(data.user);
    } catch (e) {
      setError(e.message || 'Something went wrong');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{
      minHeight: '100vh',
      background: '#fafaf8',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      fontFamily: 'Georgia, serif',
    }}>
      <div style={{
        width: '100%',
        maxWidth: 420,
        padding: '48px 40px',
        background: '#fff',
        border: '1px solid #e5e5e0',
        borderRadius: 12,
      }}>
        {/* Logo */}
        <div style={{ marginBottom: 32, textAlign: 'center' }}>
          <h1 style={{ fontSize: 28, fontWeight: 'bold', color: '#1a1a18', margin: 0 }}>
            Compliance Vault
          </h1>
          <p style={{ color: '#7a7a75', fontSize: 13, marginTop: 6 }}>
            {mode === 'login' ? 'Sign in to your account' : 'Create your account'}
          </p>
        </div>

        {/* Form */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {mode === 'signup' && (
            <div style={{ position: 'relative' }}>
              <User size={15} style={{ position: 'absolute', left: 12, top: 11, color: '#7a7a75' }} />
              <input
                type="text"
                placeholder="Full Name"
                value={form.name}
                onChange={e => setForm({ ...form, name: e.target.value })}
                style={inputStyle}
              />
            </div>
          )}
          <div style={{ position: 'relative' }}>
            <Mail size={15} style={{ position: 'absolute', left: 12, top: 11, color: '#7a7a75' }} />
            <input
              type="email"
              placeholder="Email address"
              value={form.email}
              onChange={e => setForm({ ...form, email: e.target.value })}
              onKeyDown={e => e.key === 'Enter' && submit()}
              style={inputStyle}
            />
          </div>
          <div style={{ position: 'relative' }}>
            <Lock size={15} style={{ position: 'absolute', left: 12, top: 11, color: '#7a7a75' }} />
            <input
              type="password"
              placeholder="Password"
              value={form.password}
              onChange={e => setForm({ ...form, password: e.target.value })}
              onKeyDown={e => e.key === 'Enter' && submit()}
              style={inputStyle}
            />
          </div>

          {error && (
            <p style={{ color: '#d4423c', fontSize: 13, margin: 0 }}>{error}</p>
          )}

          <button
            onClick={submit}
            disabled={loading}
            style={{
              padding: '11px',
              background: '#2a2a28',
              color: '#fff',
              border: 'none',
              borderRadius: 8,
              fontSize: 14,
              fontWeight: 'bold',
              cursor: loading ? 'not-allowed' : 'pointer',
              opacity: loading ? 0.7 : 1,
              marginTop: 4,
            }}
          >
            {loading ? 'Please wait...' : mode === 'login' ? 'Sign In' : 'Create Account'}
          </button>
        </div>

        {/* Toggle */}
        <p style={{ textAlign: 'center', fontSize: 13, color: '#7a7a75', marginTop: 24 }}>
          {mode === 'login' ? "Don't have an account? " : 'Already have an account? '}
          <button
            onClick={() => { setMode(mode === 'login' ? 'signup' : 'login'); setError(''); }}
            style={{ color: '#2a2a28', fontWeight: 'bold', background: 'none', border: 'none', cursor: 'pointer', fontSize: 13 }}
          >
            {mode === 'login' ? 'Sign up' : 'Sign in'}
          </button>
        </p>
      </div>
    </div>
  );
};

const inputStyle = {
  width: '100%',
  padding: '10px 12px 10px 34px',
  border: '1px solid #e5e5e0',
  borderRadius: 8,
  fontSize: 14,
  outline: 'none',
  boxSizing: 'border-box',
  fontFamily: 'Georgia, serif',
  color: '#1a1a18',
};

// ─── MAIN APP ────────────────────────────────────────────────────
const ComplianceTracker = () => {
  const [user, setUser] = useState(null);
  const [authed, setAuthed] = useState(!!getToken());
  const [activeTab, setActiveTab] = useState('dashboard');
  const [companies, setCompanies] = useState([]);
  const [selectedCompany, setSelectedCompany] = useState(null);
  const [opportunities, setOpportunities] = useState([]);
  const [showNewCompany, setShowNewCompany] = useState(false);
  const [showNewOpp, setShowNewOpp] = useState(false);
  const [loading, setLoading] = useState(false);
  const [newCompanyForm, setNewCompanyForm] = useState({ name: '', rcNumber: '', industry: '', taxId: '' });
  const [docFilter, setDocFilter] = useState('all');

  // Load companies on mount if authed
  useEffect(() => {
    if (authed) loadCompanies();
  }, [authed]);

  // Load opportunities when company changes
  useEffect(() => {
    if (selectedCompany) loadOpportunities(selectedCompany._id);
  }, [selectedCompany]);

  const loadCompanies = async () => {
    setLoading(true);
    try {
      const data = await authFetch('/companies');
      setCompanies(data);
      if (data.length > 0) setSelectedCompany(data[0]);
    } catch (e) {
      if (e.error === 'Invalid token' || e.error === 'No token') logout();
    } finally {
      setLoading(false);
    }
  };

  const loadOpportunities = async (companyId) => {
    try {
      const data = await authFetch(`/companies/${companyId}/opportunities`);
      setOpportunities(data);
    } catch (e) {
      console.error(e);
    }
  };

  const logout = () => {
    clearToken();
    setAuthed(false);
    setUser(null);
    setCompanies([]);
    setSelectedCompany(null);
  };

  const addCompany = async () => {
    if (!newCompanyForm.name || !newCompanyForm.rcNumber) return;
    try {
      const company = await authFetch('/companies', {
        method: 'POST',
        body: JSON.stringify(newCompanyForm),
      });
      setCompanies(prev => [...prev, company]);
      setSelectedCompany(company);
      setNewCompanyForm({ name: '', rcNumber: '', industry: '', taxId: '' });
      setShowNewCompany(false);
    } catch (e) {
      console.error(e);
    }
  };

  const updateDocument = async (docId, updates) => {
    if (!selectedCompany) return;
    try {
      await authFetch(`/companies/${selectedCompany._id}/documents/${docId}`, {
        method: 'PATCH',
        body: JSON.stringify(updates),
      });
      // Update locally
      const updatedDocs = selectedCompany.documents.map(d =>
        d._id === docId ? { ...d, ...updates } : d
      );
      const updatedCompany = { ...selectedCompany, documents: updatedDocs };
      setSelectedCompany(updatedCompany);
      setCompanies(prev => prev.map(c => c._id === selectedCompany._id ? updatedCompany : c));
    } catch (e) {
      console.error(e);
    }
  };

  const addOpportunity = async (formData) => {
    try {
      const opp = await authFetch(`/companies/${selectedCompany._id}/opportunities`, {
        method: 'POST',
        body: JSON.stringify({ ...formData, status: 'drafting', submittedDocs: [] }),
      });
      setOpportunities(prev => [...prev, opp]);
      setShowNewOpp(false);
    } catch (e) {
      console.error(e);
    }
  };

  const deleteOpportunity = async (id) => {
    setOpportunities(prev => prev.filter(o => o._id !== id));
  };

  if (!authed) {
    return <AuthScreen onAuth={(u) => { setUser(u); setAuthed(true); }} />;
  }

  const companyOpportunities = opportunities;
  const stats = selectedCompany ? getStats(selectedCompany, companyOpportunities) : {};
  const filteredDocs = selectedCompany?.documents?.filter(d =>
    docFilter === 'all' ? true : d.status === docFilter
  ) || [];

  return (
    <div style={{ minHeight: '100vh', background: '#fafaf8', fontFamily: 'Georgia, serif' }}>
      {/* Header */}
      <div style={{ borderBottom: '1px solid #e5e5e0', background: '#fff' }}>
        <div style={{ maxWidth: 1200, margin: '0 auto', padding: '20px 24px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div>
            <h1 style={{ fontSize: 26, fontWeight: 'bold', color: '#1a1a18', margin: 0 }}>Compliance Vault</h1>
            <p style={{ color: '#7a7a75', fontSize: 13, margin: '4px 0 0' }}>Track documents, deadlines, and bids</p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <button
              onClick={() => setShowNewCompany(!showNewCompany)}
              style={{ padding: '8px 16px', background: '#2a2a28', color: '#fff', border: 'none', borderRadius: 8, fontSize: 13, fontWeight: 'bold', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6 }}
            >
              <Plus size={14} /> New Company
            </button>
            <button
              onClick={logout}
              title="Sign out"
              style={{ padding: '8px 12px', background: '#f0f0ed', color: '#1a1a18', border: 'none', borderRadius: 8, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}
            >
              <LogOut size={14} /> Sign Out
            </button>
          </div>
        </div>
      </div>

      <div style={{ maxWidth: 1200, margin: '0 auto', padding: '32px 24px' }}>

        {/* Company Selector */}
        <div style={{ display: 'flex', gap: 10, marginBottom: 28, overflowX: 'auto', paddingBottom: 4 }}>
          {companies.map(company => (
            <button
              key={company._id}
              onClick={() => setSelectedCompany(company)}
              style={{
                padding: '8px 18px',
                borderRadius: 8,
                fontSize: 13,
                fontWeight: 'bold',
                whiteSpace: 'nowrap',
                cursor: 'pointer',
                border: selectedCompany?._id === company._id ? 'none' : '1px solid #e5e5e0',
                background: selectedCompany?._id === company._id ? '#2a2a28' : '#fff',
                color: selectedCompany?._id === company._id ? '#fff' : '#1a1a18',
              }}
            >
              {company.name}
            </button>
          ))}
          {companies.length === 0 && !loading && (
            <p style={{ color: '#7a7a75', fontSize: 14 }}>No companies yet. Create one to get started.</p>
          )}
        </div>

        {/* New Company Form */}
        {showNewCompany && (
          <div style={{ marginBottom: 28, padding: 24, background: '#fff', border: '1px solid #e5e5e0', borderRadius: 10 }}>
            <h3 style={{ margin: '0 0 16px', fontSize: 16 }}>Add New Company</h3>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              {[
                { key: 'name', placeholder: 'Company Name' },
                { key: 'rcNumber', placeholder: 'RC Number' },
                { key: 'industry', placeholder: 'Industry' },
                { key: 'taxId', placeholder: 'Tax ID' },
              ].map(({ key, placeholder }) => (
                <input
                  key={key}
                  type="text"
                  placeholder={placeholder}
                  value={newCompanyForm[key]}
                  onChange={e => setNewCompanyForm({ ...newCompanyForm, [key]: e.target.value })}
                  style={{ padding: '9px 12px', border: '1px solid #e5e5e0', borderRadius: 8, fontSize: 13, fontFamily: 'Georgia, serif' }}
                />
              ))}
            </div>
            <div style={{ marginTop: 14, display: 'flex', gap: 8 }}>
              <button onClick={addCompany} style={{ padding: '9px 20px', background: '#2a2a28', color: '#fff', border: 'none', borderRadius: 8, fontSize: 13, fontWeight: 'bold', cursor: 'pointer' }}>Create</button>
              <button onClick={() => setShowNewCompany(false)} style={{ padding: '9px 16px', background: '#f0f0ed', color: '#1a1a18', border: 'none', borderRadius: 8, fontSize: 13, cursor: 'pointer' }}>Cancel</button>
            </div>
          </div>
        )}

        {selectedCompany && (
          <>
            {/* Tab Nav */}
            <div style={{ display: 'flex', gap: 0, marginBottom: 28, borderBottom: '1px solid #e5e5e0' }}>
              {['dashboard', 'documents', 'opportunities', 'submissions'].map(tab => (
                <button
                  key={tab}
                  onClick={() => setActiveTab(tab)}
                  style={{
                    padding: '12px 20px',
                    fontSize: 13,
                    fontWeight: 'bold',
                    background: 'none',
                    border: 'none',
                    borderBottom: activeTab === tab ? '2px solid #2a2a28' : '2px solid transparent',
                    color: activeTab === tab ? '#1a1a18' : '#7a7a75',
                    cursor: 'pointer',
                    fontFamily: 'Georgia, serif',
                  }}
                >
                  {tab.charAt(0).toUpperCase() + tab.slice(1)}
                </button>
              ))}
            </div>

            {/* DASHBOARD */}
            {activeTab === 'dashboard' && (
              <div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 16, marginBottom: 28 }}>
                  <StatCard label="Total Documents" value={stats.total} icon="📋" />
                  <StatCard label="Missing" value={stats.missing} icon="⚠️" alert={stats.missing > 0} />
                  <StatCard label="Expiring Soon" value={stats.expiringSoon} icon="⏰" alert={stats.expiringSoon > 0} />
                  <StatCard label="Open Bids" value={companyOpportunities.filter(o => o.status === 'drafting').length} icon="🎯" />
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20 }}>
                  <div style={{ padding: 24, background: '#fff', border: '1px solid #e5e5e0', borderRadius: 10 }}>
                    <h3 style={{ margin: '0 0 16px', display: 'flex', alignItems: 'center', gap: 8, fontSize: 15 }}>
                      <AlertCircle size={16} style={{ color: '#d4423c' }} /> Missing Documents
                    </h3>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                      {selectedCompany.documents.filter(d => d.status === 'missing').slice(0, 5).map(doc => (
                        <div key={doc._id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                          <span style={{ color: '#7a7a75' }}>{doc.name}</span>
                          <button onClick={() => setActiveTab('documents')} style={{ color: '#2a2a28', fontWeight: 'bold', background: 'none', border: 'none', cursor: 'pointer', fontSize: 13, textDecoration: 'underline' }}>Update</button>
                        </div>
                      ))}
                      {selectedCompany.documents.filter(d => d.status === 'missing').length === 0 && (
                        <p style={{ color: '#2a7a3e', fontSize: 13 }}>✓ No missing documents!</p>
                      )}
                    </div>
                  </div>

                  <div style={{ padding: 24, background: '#fff', border: '1px solid #e5e5e0', borderRadius: 10 }}>
                    <h3 style={{ margin: '0 0 16px', display: 'flex', alignItems: 'center', gap: 8, fontSize: 15 }}>
                      <TrendingUp size={16} style={{ color: '#2a7a3e' }} /> Recent Bids
                    </h3>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                      {companyOpportunities.slice(-3).reverse().map(opp => (
                        <div key={opp._id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                          <span style={{ color: '#7a7a75' }}>{opp.title}</span>
                          <span style={{ fontSize: 11, padding: '3px 8px', background: '#f0f0ed', borderRadius: 4 }}>{opp.status}</span>
                        </div>
                      ))}
                      {companyOpportunities.length === 0 && (
                        <p style={{ color: '#7a7a75', fontSize: 13 }}>No bids yet.</p>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* DOCUMENTS */}
            {activeTab === 'documents' && (
              <div>
                <div style={{ display: 'flex', gap: 8, marginBottom: 20 }}>
                  {['all', 'missing', 'available', 'expired', 'in-progress'].map(f => (
                    <button
                      key={f}
                      onClick={() => setDocFilter(f)}
                      style={{
                        padding: '6px 14px',
                        borderRadius: 6,
                        fontSize: 12,
                        fontWeight: 'bold',
                        border: 'none',
                        cursor: 'pointer',
                        background: docFilter === f ? '#2a2a28' : '#f0f0ed',
                        color: docFilter === f ? '#fff' : '#1a1a18',
                        fontFamily: 'Georgia, serif',
                      }}
                    >
                      {f.charAt(0).toUpperCase() + f.slice(1)}
                    </button>
                  ))}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {filteredDocs.map(doc => (
                    <DocumentRow key={doc._id} doc={doc} onUpdate={(updates) => updateDocument(doc._id, updates)} />
                  ))}
                </div>
              </div>
            )}

            {/* OPPORTUNITIES */}
            {activeTab === 'opportunities' && (
              <div>
                <button
                  onClick={() => setShowNewOpp(true)}
                  style={{ marginBottom: 20, padding: '9px 18px', background: '#2a2a28', color: '#fff', border: 'none', borderRadius: 8, fontSize: 13, fontWeight: 'bold', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6 }}
                >
                  <Plus size={14} /> New Bid
                </button>

                {showNewOpp && <NewOppForm onSubmit={addOpportunity} onCancel={() => setShowNewOpp(false)} />}

                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  {companyOpportunities.map(opp => (
                    <div key={opp._id} style={{ padding: 20, background: '#fff', border: '1px solid #e5e5e0', borderRadius: 10 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 12 }}>
                        <div>
                          <h4 style={{ margin: 0, fontSize: 15 }}>{opp.title}</h4>
                          <p style={{ margin: '4px 0 0', fontSize: 13, color: '#7a7a75' }}>{opp.client}</p>
                        </div>
                        <button onClick={() => deleteOpportunity(opp._id)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#d4423c' }}>
                          <Trash2 size={15} />
                        </button>
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12, fontSize: 13 }}>
                        <div><span style={{ color: '#7a7a75' }}>Deadline</span><p style={{ margin: '3px 0 0', fontWeight: 'bold' }}>{opp.deadline?.split('T')[0] || '—'}</p></div>
                        <div><span style={{ color: '#7a7a75' }}>Status</span><p style={{ margin: '3px 0 0', fontWeight: 'bold', textTransform: 'capitalize' }}>{opp.status}</p></div>
                        <div><span style={{ color: '#7a7a75' }}>Notes</span><p style={{ margin: '3px 0 0', fontWeight: 'bold' }}>{opp.notes || '—'}</p></div>
                      </div>
                    </div>
                  ))}
                  {companyOpportunities.length === 0 && (
                    <p style={{ color: '#7a7a75', textAlign: 'center', padding: '40px 0', fontSize: 14 }}>No bids yet. Create one to get started.</p>
                  )}
                </div>
              </div>
            )}

            {/* SUBMISSIONS */}
            {activeTab === 'submissions' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {companyOpportunities.filter(o => o.status !== 'drafting').map(opp => (
                  <div key={opp._id} style={{ padding: 20, background: '#fff', border: '1px solid #e5e5e0', borderRadius: 10 }}>
                    <h4 style={{ margin: '0 0 4px', fontSize: 15 }}>{opp.title}</h4>
                    <p style={{ margin: '0 0 10px', fontSize: 13, color: '#7a7a75' }}>{opp.client} • {opp.deadline?.split('T')[0]}</p>
                    <span style={{ fontSize: 12, padding: '4px 10px', background: '#f0f0ed', borderRadius: 4, textTransform: 'capitalize' }}>{opp.status}</span>
                  </div>
                ))}
                {companyOpportunities.filter(o => o.status !== 'drafting').length === 0 && (
                  <p style={{ color: '#7a7a75', textAlign: 'center', padding: '40px 0', fontSize: 14 }}>No submissions yet.</p>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};

// ─── NEW OPP FORM ────────────────────────────────────────────────
const NewOppForm = ({ onSubmit, onCancel }) => {
  const [form, setForm] = useState({ title: '', client: '', deadline: '', type: 'government', notes: '' });

  return (
    <div style={{ marginBottom: 20, padding: 24, background: '#fff', border: '1px solid #e5e5e0', borderRadius: 10 }}>
      <h3 style={{ margin: '0 0 16px', fontSize: 16 }}>New Bid / Tender</h3>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {[
          { key: 'title', placeholder: 'Bid Title', type: 'text' },
          { key: 'client', placeholder: 'Client / Agency', type: 'text' },
          { key: 'deadline', placeholder: 'Deadline', type: 'date' },
        ].map(({ key, placeholder, type }) => (
          <input
            key={key}
            type={type}
            placeholder={placeholder}
            value={form[key]}
            onChange={e => setForm({ ...form, [key]: e.target.value })}
            style={{ padding: '9px 12px', border: '1px solid #e5e5e0', borderRadius: 8, fontSize: 13, fontFamily: 'Georgia, serif' }}
          />
        ))}
        <select
          value={form.type}
          onChange={e => setForm({ ...form, type: e.target.value })}
          style={{ padding: '9px 12px', border: '1px solid #e5e5e0', borderRadius: 8, fontSize: 13, fontFamily: 'Georgia, serif' }}
        >
          <option value="government">Government</option>
          <option value="private">Private</option>
        </select>
        <textarea
          placeholder="Notes / Requirements"
          value={form.notes}
          onChange={e => setForm({ ...form, notes: e.target.value })}
          style={{ padding: '9px 12px', border: '1px solid #e5e5e0', borderRadius: 8, fontSize: 13, fontFamily: 'Georgia, serif', height: 80, resize: 'vertical' }}
        />
      </div>
      <div style={{ marginTop: 14, display: 'flex', gap: 8 }}>
        <button onClick={() => onSubmit(form)} style={{ padding: '9px 20px', background: '#2a2a28', color: '#fff', border: 'none', borderRadius: 8, fontSize: 13, fontWeight: 'bold', cursor: 'pointer' }}>Create</button>
        <button onClick={onCancel} style={{ padding: '9px 16px', background: '#f0f0ed', color: '#1a1a18', border: 'none', borderRadius: 8, fontSize: 13, cursor: 'pointer' }}>Cancel</button>
      </div>
    </div>
  );
};

// ─── STAT CARD ───────────────────────────────────────────────────
const StatCard = ({ label, value, icon, alert }) => (
  <div style={{
    padding: 20,
    background: '#fff',
    border: alert ? '2px solid #d4423c' : '1px solid #e5e5e0',
    borderRadius: 10,
  }}>
    <div style={{ fontSize: 24, marginBottom: 8 }}>{icon}</div>
    <div style={{ fontSize: 28, fontWeight: 'bold', color: '#1a1a18' }}>{value}</div>
    <div style={{ fontSize: 12, color: '#7a7a75', marginTop: 4 }}>{label}</div>
  </div>
);

// ─── DOCUMENT ROW ─────────────────────────────────────────────────
const DocumentRow = ({ doc, onUpdate }) => {
  const statusColor = { missing: '#d4423c', available: '#2a7a3e', expired: '#d4423c', 'in-progress': '#c89a3c', submitted: '#2a7a3e' };
  const isExpiringSoon = doc.expiryDate && new Date(doc.expiryDate) - new Date() < 90 * 24 * 60 * 60 * 1000 && new Date(doc.expiryDate) > new Date();

  return (
    <div style={{
      padding: '16px 20px',
      background: '#fff',
      border: isExpiringSoon ? '1px solid #c89a3c' : '1px solid #e5e5e0',
      borderRadius: 10,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
    }}>
      <div style={{ flex: 1 }}>
        <h4 style={{ margin: 0, fontSize: 14 }}>{doc.name}</h4>
        <div style={{ display: 'flex', gap: 16, marginTop: 6, fontSize: 12, color: '#7a7a75' }}>
          <span>Category: {doc.category}</span>
          {doc.expiryDate && <span>Expires: {doc.expiryDate?.split('T')[0]}</span>}
          {isExpiringSoon && <span style={{ color: '#c89a3c', fontWeight: 'bold' }}>⏰ Expiring soon</span>}
        </div>
      </div>
      <select
        value={doc.status}
        onChange={e => onUpdate({ status: e.target.value })}
        style={{
          padding: '6px 10px',
          border: '1px solid #e5e5e0',
          borderRadius: 6,
          fontSize: 12,
          fontWeight: 'bold',
          color: statusColor[doc.status] || '#1a1a18',
          fontFamily: 'Georgia, serif',
          cursor: 'pointer',
        }}
      >
        <option value="missing">Missing</option>
        <option value="available">Available</option>
        <option value="expired">Expired</option>
        <option value="in-progress">In Progress</option>
        <option value="submitted">Submitted</option>
      </select>
    </div>
  );
};

// ─── HELPERS ─────────────────────────────────────────────────────
function getStats(company, opportunities) {
  const docs = company.documents || [];
  return {
    total: docs.length,
    missing: docs.filter(d => d.status === 'missing').length,
    available: docs.filter(d => d.status === 'available').length,
    expiringSoon: docs.filter(d => {
      if (!d.expiryDate) return false;
      const days = (new Date(d.expiryDate) - new Date()) / (1000 * 60 * 60 * 24);
      return days > 0 && days < 90;
    }).length,
  };
}

export default ComplianceTracker;
