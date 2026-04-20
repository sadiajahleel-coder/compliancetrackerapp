import React, { useState, useEffect } from 'react';
import { AlertCircle, CheckCircle2, Clock, FileText, Plus, Trash2, Eye, X, TrendingUp, Calendar } from 'lucide-react';

const ComplianceTracker = () => {
  const [activeTab, setActiveTab] = useState('dashboard');
  const [companies, setCompanies] = useState(() => {
    const saved = localStorage.getItem('companies');
    return saved ? JSON.parse(saved) : [
      {
        id: 1,
        name: 'TechFlow Solutions',
        rcNumber: 'RC12345',
        industry: 'Software Development',
        taxId: 'FIR/12345',
        createdAt: '2024-01-15',
        documents: getDefaultDocuments(),
      }
    ];
  });

  const [selectedCompany, setSelectedCompany] = useState(companies[0]);
  const [opportunities, setOpportunities] = useState(() => {
    const saved = localStorage.getItem('opportunities');
    return saved ? JSON.parse(saved) : [];
  });

  const [showNewCompany, setShowNewCompany] = useState(false);
  const [showNewOpp, setShowNewOpp] = useState(false);
  const [newCompanyForm, setNewCompanyForm] = useState({
    name: '', rcNumber: '', industry: '', taxId: ''
  });

  // Persist to localStorage
  useEffect(() => {
    localStorage.setItem('companies', JSON.stringify(companies));
  }, [companies]);

  useEffect(() => {
    localStorage.setItem('opportunities', JSON.stringify(opportunities));
  }, [opportunities]);

  const addCompany = () => {
    if (!newCompanyForm.name || !newCompanyForm.rcNumber) return;
    const newCompany = {
      id: Date.now(),
      ...newCompanyForm,
      createdAt: new Date().toISOString().split('T')[0],
      documents: getDefaultDocuments(),
    };
    setCompanies([...companies, newCompany]);
    setSelectedCompany(newCompany);
    setNewCompanyForm({ name: '', rcNumber: '', industry: '', taxId: '' });
    setShowNewCompany(false);
  };

  const updateDocument = (docId, updates) => {
    setSelectedCompany(prev => ({
      ...prev,
      documents: prev.documents.map(d => d.id === docId ? { ...d, ...updates } : d)
    }));
    setCompanies(companies.map(c => c.id === selectedCompany.id ? {
      ...c,
      documents: c.documents.map(d => d.id === docId ? { ...d, ...updates } : d)
    } : c));
  };

  const addOpportunity = () => {
    if (!showNewOpp.title || !showNewOpp.client) return;
    const newOpp = {
      id: Date.now(),
      companyId: selectedCompany.id,
      ...showNewOpp,
      createdAt: new Date().toISOString().split('T')[0],
      status: 'drafting',
      submittedDocs: [],
    };
    setOpportunities([...opportunities, newOpp]);
    setShowNewOpp(false);
  };

  const deleteOpportunity = (id) => {
    setOpportunities(opportunities.filter(o => o.id !== id));
  };

  const companyOpportunities = opportunities.filter(o => o.companyId === selectedCompany.id);
  const stats = getStats(selectedCompany, companyOpportunities);

  return (
    <div className="min-h-screen" style={{ background: '#fafaf8' }}>
      {/* Header */}
      <div className="border-b" style={{ borderColor: '#e5e5e0' }}>
        <div className="max-w-7xl mx-auto px-6 py-6">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-3xl font-bold" style={{ fontFamily: 'Georgia, serif', color: '#1a1a18' }}>
                Compliance Vault
              </h1>
              <p className="text-sm mt-1" style={{ color: '#7a7a75' }}>
                Track documents, deadlines, and bids
              </p>
            </div>
            <button
              onClick={() => setShowNewCompany(!showNewCompany)}
              className="px-4 py-2 rounded text-sm font-medium flex items-center gap-2"
              style={{ background: '#2a2a28', color: '#fff' }}
            >
              <Plus size={16} /> New Company
            </button>
          </div>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-6 py-8">
        {/* Company Selector */}
        <div className="mb-8 flex gap-3 overflow-x-auto pb-2">
          {companies.map(company => (
            <button
              key={company.id}
              onClick={() => setSelectedCompany(company)}
              className="px-4 py-2 rounded text-sm font-medium whitespace-nowrap transition"
              style={{
                background: selectedCompany.id === company.id ? '#2a2a28' : '#fff',
                color: selectedCompany.id === company.id ? '#fff' : '#1a1a18',
                border: selectedCompany.id === company.id ? 'none' : '1px solid #e5e5e0',
              }}
            >
              {company.name}
            </button>
          ))}
        </div>

        {/* New Company Form */}
        {showNewCompany && (
          <div className="mb-8 p-6 rounded-lg" style={{ background: '#fff', border: '1px solid #e5e5e0' }}>
            <h3 className="font-bold mb-4">Add New Company</h3>
            <div className="grid grid-cols-2 gap-4">
              <input
                type="text"
                placeholder="Company Name"
                value={newCompanyForm.name}
                onChange={(e) => setNewCompanyForm({...newCompanyForm, name: e.target.value})}
                className="px-3 py-2 border rounded text-sm"
                style={{ borderColor: '#e5e5e0' }}
              />
              <input
                type="text"
                placeholder="RC Number"
                value={newCompanyForm.rcNumber}
                onChange={(e) => setNewCompanyForm({...newCompanyForm, rcNumber: e.target.value})}
                className="px-3 py-2 border rounded text-sm"
                style={{ borderColor: '#e5e5e0' }}
              />
              <input
                type="text"
                placeholder="Industry"
                value={newCompanyForm.industry}
                onChange={(e) => setNewCompanyForm({...newCompanyForm, industry: e.target.value})}
                className="px-3 py-2 border rounded text-sm"
                style={{ borderColor: '#e5e5e0' }}
              />
              <input
                type="text"
                placeholder="Tax ID"
                value={newCompanyForm.taxId}
                onChange={(e) => setNewCompanyForm({...newCompanyForm, taxId: e.target.value})}
                className="px-3 py-2 border rounded text-sm"
                style={{ borderColor: '#e5e5e0' }}
              />
            </div>
            <div className="mt-4 flex gap-2">
              <button
                onClick={addCompany}
                className="px-4 py-2 rounded text-sm font-medium"
                style={{ background: '#2a2a28', color: '#fff' }}
              >
                Create
              </button>
              <button
                onClick={() => setShowNewCompany(false)}
                className="px-4 py-2 rounded text-sm"
                style={{ background: '#f0f0ed', color: '#1a1a18' }}
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* Tab Navigation */}
        <div className="flex gap-1 mb-8 border-b" style={{ borderColor: '#e5e5e0' }}>
          {['dashboard', 'documents', 'opportunities', 'submissions'].map(tab => (
            <button
              key={tab}
              onClick={() => setActiveTab(tab)}
              className="px-4 py-3 text-sm font-medium border-b-2 transition"
              style={{
                borderColor: activeTab === tab ? '#2a2a28' : 'transparent',
                color: activeTab === tab ? '#1a1a18' : '#7a7a75',
              }}
            >
              {tab.charAt(0).toUpperCase() + tab.slice(1)}
            </button>
          ))}
        </div>

        {/* DASHBOARD TAB */}
        {activeTab === 'dashboard' && (
          <div>
            <div className="grid grid-cols-4 gap-4 mb-8">
              <StatCard label="Total Documents" value={stats.total} icon="📋" />
              <StatCard label="Missing" value={stats.missing} icon="⚠️" alert={stats.missing > 0} />
              <StatCard label="Expiring Soon" value={stats.expiringSoon} icon="⏰" alert={stats.expiringSoon > 0} />
              <StatCard label="Open Bids" value={companyOpportunities.filter(o => o.status === 'drafting').length} icon="🎯" />
            </div>

            <div className="grid grid-cols-2 gap-6">
              {/* Missing Documents */}
              <div className="p-6 rounded-lg" style={{ background: '#fff', border: '1px solid #e5e5e0' }}>
                <h3 className="font-bold mb-4 flex items-center gap-2">
                  <AlertCircle size={18} style={{ color: '#d4423c' }} />
                  Missing Documents
                </h3>
                <div className="space-y-2">
                  {selectedCompany.documents.filter(d => d.status === 'missing').slice(0, 5).map(doc => (
                    <div key={doc.id} className="text-sm flex justify-between">
                      <span style={{ color: '#7a7a75' }}>{doc.name}</span>
                      <button
                        onClick={() => setActiveTab('documents')}
                        className="underline"
                        style={{ color: '#2a2a28' }}
                      >
                        Upload
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* Recent Opportunities */}
              <div className="p-6 rounded-lg" style={{ background: '#fff', border: '1px solid #e5e5e0' }}>
                <h3 className="font-bold mb-4 flex items-center gap-2">
                  <TrendingUp size={18} style={{ color: '#2a7a3e' }} />
                  Recent Bids
                </h3>
                <div className="space-y-2">
                  {companyOpportunities.slice(-3).reverse().map(opp => (
                    <div key={opp.id} className="text-sm flex justify-between">
                      <span style={{ color: '#7a7a75' }}>{opp.title}</span>
                      <span className="text-xs px-2 py-1 rounded" style={{ background: '#f0f0ed', color: '#1a1a18' }}>
                        {opp.status}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* DOCUMENTS TAB */}
        {activeTab === 'documents' && (
          <div>
            <div className="mb-6 flex gap-3">
              {['all', 'missing', 'available', 'expired'].map(filter => (
                <button
                  key={filter}
                  className="px-3 py-1 text-sm rounded"
                  style={{
                    background: filter === 'all' ? '#2a2a28' : '#f0f0ed',
                    color: filter === 'all' ? '#fff' : '#1a1a18',
                  }}
                >
                  {filter.charAt(0).toUpperCase() + filter.slice(1)}
                </button>
              ))}
            </div>

            <div className="space-y-3">
              {selectedCompany.documents.map(doc => (
                <DocumentRow
                  key={doc.id}
                  doc={doc}
                  onUpdate={(updates) => updateDocument(doc.id, updates)}
                />
              ))}
            </div>
          </div>
        )}

        {/* OPPORTUNITIES TAB */}
        {activeTab === 'opportunities' && (
          <div>
            <button
              onClick={() => setShowNewOpp({title: '', client: '', deadline: '', requiredDocs: [], notes: ''})}
              className="mb-6 px-4 py-2 rounded text-sm font-medium flex items-center gap-2"
              style={{ background: '#2a2a28', color: '#fff' }}
            >
              <Plus size={16} /> New Bid
            </button>

            {showNewOpp && typeof showNewOpp === 'object' && (
              <div className="mb-6 p-6 rounded-lg" style={{ background: '#fff', border: '1px solid #e5e5e0' }}>
                <h3 className="font-bold mb-4">New Bid/Tender</h3>
                <div className="space-y-4">
                  <input
                    type="text"
                    placeholder="Bid Title"
                    value={showNewOpp.title}
                    onChange={(e) => setShowNewOpp({...showNewOpp, title: e.target.value})}
                    className="w-full px-3 py-2 border rounded text-sm"
                    style={{ borderColor: '#e5e5e0' }}
                  />
                  <input
                    type="text"
                    placeholder="Client/Agency Name"
                    value={showNewOpp.client}
                    onChange={(e) => setShowNewOpp({...showNewOpp, client: e.target.value})}
                    className="w-full px-3 py-2 border rounded text-sm"
                    style={{ borderColor: '#e5e5e0' }}
                  />
                  <input
                    type="date"
                    value={showNewOpp.deadline}
                    onChange={(e) => setShowNewOpp({...showNewOpp, deadline: e.target.value})}
                    className="w-full px-3 py-2 border rounded text-sm"
                    style={{ borderColor: '#e5e5e0' }}
                  />
                  <textarea
                    placeholder="Notes / Requirements"
                    value={showNewOpp.notes}
                    onChange={(e) => setShowNewOpp({...showNewOpp, notes: e.target.value})}
                    className="w-full px-3 py-2 border rounded text-sm h-24"
                    style={{ borderColor: '#e5e5e0' }}
                  />
                </div>
                <div className="mt-4 flex gap-2">
                  <button
                    onClick={addOpportunity}
                    className="px-4 py-2 rounded text-sm font-medium"
                    style={{ background: '#2a2a28', color: '#fff' }}
                  >
                    Create
                  </button>
                  <button
                    onClick={() => setShowNewOpp(false)}
                    className="px-4 py-2 rounded text-sm"
                    style={{ background: '#f0f0ed', color: '#1a1a18' }}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            <div className="space-y-4">
              {companyOpportunities.map(opp => (
                <div key={opp.id} className="p-4 rounded-lg" style={{ background: '#fff', border: '1px solid #e5e5e0' }}>
                  <div className="flex justify-between items-start mb-3">
                    <div>
                      <h4 className="font-bold">{opp.title}</h4>
                      <p className="text-sm" style={{ color: '#7a7a75' }}>{opp.client}</p>
                    </div>
                    <button
                      onClick={() => deleteOpportunity(opp.id)}
                      className="p-1 hover:bg-gray-100 rounded"
                    >
                      <Trash2 size={16} style={{ color: '#d4423c' }} />
                    </button>
                  </div>
                  <div className="grid grid-cols-3 gap-4 text-sm">
                    <div>
                      <span style={{ color: '#7a7a75' }}>Deadline</span>
                      <p className="font-medium">{opp.deadline}</p>
                    </div>
                    <div>
                      <span style={{ color: '#7a7a75' }}>Status</span>
                      <p className="font-medium capitalize">{opp.status}</p>
                    </div>
                    <div>
                      <span style={{ color: '#7a7a75' }}>Notes</span>
                      <p className="font-medium truncate">{opp.notes || '—'}</p>
                    </div>
                  </div>
                </div>
              ))}
              {companyOpportunities.length === 0 && (
                <div className="text-center py-12" style={{ color: '#7a7a75' }}>
                  <p>No bids yet. Create one to get started.</p>
                </div>
              )}
            </div>
          </div>
        )}

        {/* SUBMISSIONS TAB */}
        {activeTab === 'submissions' && (
          <div>
            <div className="space-y-4">
              {companyOpportunities.filter(o => o.status !== 'drafting').map(opp => (
                <div key={opp.id} className="p-4 rounded-lg" style={{ background: '#fff', border: '1px solid #e5e5e0' }}>
                  <div className="mb-3">
                    <h4 className="font-bold">{opp.title}</h4>
                    <p className="text-sm" style={{ color: '#7a7a75' }}>{opp.client} • {opp.deadline}</p>
                  </div>
                  <div className="text-sm">
                    <span style={{ color: '#7a7a75' }}>Status: </span>
                    <span className="font-medium capitalize">{opp.status}</span>
                  </div>
                </div>
              ))}
              {companyOpportunities.filter(o => o.status !== 'drafting').length === 0 && (
                <div className="text-center py-12" style={{ color: '#7a7a75' }}>
                  <p>No submissions yet.</p>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

// Helper Components
const StatCard = ({ label, value, icon, alert }) => (
  <div className="p-4 rounded-lg" style={{ background: '#fff', border: alert ? '2px solid #d4423c' : '1px solid #e5e5e0' }}>
    <div className="text-2xl mb-2">{icon}</div>
    <div className="text-2xl font-bold">{value}</div>
    <div className="text-xs mt-1" style={{ color: '#7a7a75' }}>{label}</div>
  </div>
);

const DocumentRow = ({ doc, onUpdate }) => {
  const statusColor = {
    missing: '#d4423c',
    available: '#2a7a3e',
    expired: '#d4423c',
    'in-progress': '#c89a3c',
    submitted: '#2a7a3e',
  };

  const isExpiringSoon = doc.expiryDate && new Date(doc.expiryDate) - new Date() < 90 * 24 * 60 * 60 * 1000 && new Date(doc.expiryDate) > new Date();

  return (
    <div className="p-4 rounded-lg flex items-center justify-between" style={{ background: '#fff', border: isExpiringSoon ? '1px solid #c89a3c' : '1px solid #e5e5e0' }}>
      <div className="flex-1">
        <h4 className="font-medium">{doc.name}</h4>
        <div className="flex gap-4 mt-2 text-xs" style={{ color: '#7a7a75' }}>
          <span>Category: {doc.category}</span>
          {doc.expiryDate && <span>Expires: {doc.expiryDate}</span>}
        </div>
      </div>
      <div className="flex items-center gap-3">
        <select
          value={doc.status}
          onChange={(e) => onUpdate({ status: e.target.value })}
          className="px-3 py-1 rounded text-sm border"
          style={{
            borderColor: '#e5e5e0',
            color: statusColor[doc.status] || '#1a1a18',
            fontWeight: 'bold',
          }}
        >
          <option value="missing">Missing</option>
          <option value="available">Available</option>
          <option value="expired">Expired</option>
          <option value="in-progress">In Progress</option>
          <option value="submitted">Submitted</option>
        </select>
      </div>
    </div>
  );
};

// Default Documents
function getDefaultDocuments() {
  return [
    { id: 1, name: 'Certificate of Incorporation', category: 'Legal', status: 'missing', required: true, expiryDate: null },
    { id: 2, name: 'CAC Form / Status Report', category: 'Legal', status: 'missing', required: true, expiryDate: null },
    { id: 3, name: 'Memorandum of Association', category: 'Legal', status: 'missing', required: true, expiryDate: null },
    { id: 4, name: 'Articles of Association', category: 'Legal', status: 'missing', required: true, expiryDate: null },
    { id: 5, name: 'Annual Returns (NK1)', category: 'Compliance', status: 'missing', required: true, expiryDate: '2024-12-31' },
    { id: 6, name: 'Tax Clearance Certificate (TCC)', category: 'Tax', status: 'missing', required: true, expiryDate: '2024-06-30' },
    { id: 7, name: 'VAT Registration', category: 'Tax', status: 'missing', required: false, expiryDate: '2025-01-15' },
    { id: 8, name: 'ITF Compliance Certificate', category: 'Compliance', status: 'missing', required: false, expiryDate: null },
    { id: 9, name: 'NSITF Certificate', category: 'Compliance', status: 'missing', required: false, expiryDate: '2024-08-20' },
    { id: 10, name: 'Audited Financial Statements (3 yrs)', category: 'Financial', status: 'missing', required: true, expiryDate: null },
    { id: 11, name: 'Bank Reference Letter', category: 'Financial', status: 'missing', required: false, expiryDate: null },
    { id: 12, name: 'Company Profile', category: 'Business', status: 'missing', required: true, expiryDate: null },
    { id: 13, name: 'Business Plan', category: 'Business', status: 'missing', required: false, expiryDate: null },
  ];
}

function getStats(company, opportunities) {
  const docs = company.documents;
  return {
    total: docs.length,
    missing: docs.filter(d => d.status === 'missing').length,
    available: docs.filter(d => d.status === 'available').length,
    expiringSoon: docs.filter(d => {
      if (!d.expiryDate) return false;
      const daysUntilExpiry = (new Date(d.expiryDate) - new Date()) / (1000 * 60 * 60 * 24);
      return daysUntilExpiry > 0 && daysUntilExpiry < 90;
    }).length,
  };
}

export default ComplianceTracker;
