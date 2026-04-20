// rules-engine.js — Smart document recommendation system

const rules = {
  // Industry-specific docs
  byIndustry: {
    'software-development': [
      'Certificate of Incorporation',
      'CAC Form / Status Report',
      'Tax Clearance Certificate (TCC)',
      'Company Profile',
      'Business Plan',
      'Audited Financial Statements (3 yrs)',
    ],
    'manufacturing': [
      'Certificate of Incorporation',
      'CAC Form / Status Report',
      'Tax Clearance Certificate (TCC)',
      'VAT Registration',
      'ITF Compliance Certificate',
      'NSITF Certificate',
      'Audited Financial Statements (3 yrs)',
      'Company Profile',
    ],
    'agriculture': [
      'Certificate of Incorporation',
      'CAC Form / Status Report',
      'Tax Clearance Certificate (TCC)',
      'Bank Reference Letter',
      'Company Profile',
    ],
    'healthcare': [
      'Certificate of Incorporation',
      'CAC Form / Status Report',
      'Tax Clearance Certificate (TCC)',
      'Company Profile',
      'Audited Financial Statements (3 yrs)',
    ],
    'education': [
      'Certificate of Incorporation',
      'CAC Form / Status Report',
      'Tax Clearance Certificate (TCC)',
      'Company Profile',
    ],
    'construction': [
      'Certificate of Incorporation',
      'CAC Form / Status Report',
      'Tax Clearance Certificate (TCC)',
      'VAT Registration',
      'ITF Compliance Certificate',
      'Past Job Evidence',
      'Award Letters',
      'Certificates of Completion',
      'Company Profile',
      'Audited Financial Statements (3 yrs)',
    ],
    'trading': [
      'Certificate of Incorporation',
      'CAC Form / Status Report',
      'Tax Clearance Certificate (TCC)',
      'VAT Registration',
      'Bank Reference Letter',
      'Company Profile',
    ],
  },

  // Government bid requirements (strict)
  byContractType: {
    'government': [
      'Certificate of Incorporation',
      'CAC Form / Status Report',
      'Tax Clearance Certificate (TCC)',
      'Audited Financial Statements (3 yrs)',
      'Company Profile',
      'Business Plan',
      'Bank Reference Letter',
    ],
    'government-procurement': [
      'Certificate of Incorporation',
      'CAC Form / Status Report',
      'Tax Clearance Certificate (TCC)',
      'VAT Registration',
      'Audited Financial Statements (3 yrs)',
      'Statement of Affairs',
      'Company Profile',
      'Memorandum of Association',
      'Articles of Association',
    ],
    'private': [
      'Certificate of Incorporation',
      'CAC Form / Status Report',
      'Company Profile',
      'Business Plan',
    ],
  },

  // Company age-based requirements
  byCompanyAge: {
    'startup': (age) => age < 1,
    'newly-established': (age) => age >= 1 && age < 2,
    'established': (age) => age >= 2,
  },

  startupDocs: [
    'Certificate of Incorporation',
    'CAC Form / Status Report',
    'Company Profile',
  ],

  establishedDocs: [
    'Certificate of Incorporation',
    'CAC Form / Status Report',
    'Tax Clearance Certificate (TCC)',
    'Audited Financial Statements (3 yrs)',
    'Annual Returns (NK1)',
    'Company Profile',
  ],
};

/**
 * Get recommended documents based on company profile
 * @param {Object} company - Company object with industry, businessType, age, etc.
 * @param {String} contractType - Type of contract (government, private, etc.)
 * @returns {Array} Array of recommended document names
 */
export function getRecommendedDocuments(company, contractType = 'private') {
  const recommended = new Set();

  // 1. Industry-specific
  if (company.industry && rules.byIndustry[company.industry.toLowerCase()]) {
    rules.byIndustry[company.industry.toLowerCase()].forEach(doc => recommended.add(doc));
  }

  // 2. Contract type
  if (contractType && rules.byContractType[contractType.toLowerCase()]) {
    rules.byContractType[contractType.toLowerCase()].forEach(doc => recommended.add(doc));
  }

  // 3. Company age
  if (company.age !== undefined) {
    if (company.age < 2) {
      rules.startupDocs.forEach(doc => recommended.add(doc));
    } else {
      rules.establishedDocs.forEach(doc => recommended.add(doc));
    }
  }

  return Array.from(recommended);
}

/**
 * Check which documents are missing for a specific opportunity
 * @param {Array} companyDocuments - Array of document objects from company
 * @param {String} contractType - Type of contract
 * @returns {Object} { missing: [], available: [], status: 'ready' | 'incomplete' }
 */
export function checkBidReadiness(company, companyDocuments, contractType) {
  const required = getRecommendedDocuments(company, contractType);
  const docMap = new Map(companyDocuments.map(d => [d.name, d]));

  const missing = required.filter(docName => {
    const doc = docMap.get(docName);
    return !doc || doc.status !== 'available';
  });

  const available = required.filter(docName => {
    const doc = docMap.get(docName);
    return doc && doc.status === 'available';
  });

  return {
    missing,
    available,
    completionPercent: Math.round((available.length / required.length) * 100) || 0,
    status: missing.length === 0 ? 'ready' : 'incomplete',
  };
}

/**
 * Get alerts for a company
 * @param {Object} company - Company object
 * @returns {Array} Array of alert objects
 */
export function getAlerts(company) {
  const alerts = [];
  const today = new Date();

  company.documents.forEach(doc => {
    if (!doc.expiryDate) return;

    const expiryDate = new Date(doc.expiryDate);
    const daysUntil = (expiryDate - today) / (1000 * 60 * 60 * 24);

    if (daysUntil < 0) {
      alerts.push({
        level: 'critical',
        message: `${doc.name} has expired`,
        daysUntil,
      });
    } else if (daysUntil < 30) {
      alerts.push({
        level: 'urgent',
        message: `${doc.name} expires in ${Math.ceil(daysUntil)} days`,
        daysUntil,
      });
    } else if (daysUntil < 90) {
      alerts.push({
        level: 'warning',
        message: `${doc.name} expires in ${Math.ceil(daysUntil)} days`,
        daysUntil,
      });
    }
  });

  return alerts.sort((a, b) => a.daysUntil - b.daysUntil);
}

/**
 * UI Component: Smart Recommendations
 */
export const SmartRecommendations = ({ company, contractType = 'government' }) => {
  const recommended = getRecommendedDocuments(company, contractType);
  const readiness = checkBidReadiness(company, company.documents, contractType);
  const alerts = getAlerts(company);

  return (
    <div className="space-y-4 p-6 rounded-lg" style={{ background: '#fff', border: '1px solid #e5e5e0' }}>
      {/* Header */}
      <div>
        <h3 className="font-bold mb-2">Bid Readiness for {contractType} Contracts</h3>
        <div className="flex items-center gap-2">
          <div className="flex-1 h-2 rounded-full" style={{ background: '#e5e5e0' }}>
            <div
              className="h-2 rounded-full transition-all"
              style={{
                width: `${readiness.completionPercent}%`,
                background: readiness.completionPercent === 100 ? '#2a7a3e' : '#c89a3c',
              }}
            />
          </div>
          <span className="text-sm font-bold">{readiness.completionPercent}%</span>
        </div>
      </div>

      {/* Alerts */}
      {alerts.length > 0 && (
        <div className="space-y-2">
          <h4 className="text-sm font-bold" style={{ color: '#d4423c' }}>Urgent: {alerts.length} Document(s) Need Attention</h4>
          {alerts.slice(0, 3).map((alert, i) => (
            <div key={i} className="text-xs px-2 py-1 rounded" style={{ background: '#fef0ee', color: '#d4423c' }}>
              {alert.message}
            </div>
          ))}
        </div>
      )}

      {/* Missing Docs */}
      {readiness.missing.length > 0 && (
        <div>
          <h4 className="text-sm font-bold mb-2">Missing ({readiness.missing.length}):</h4>
          <ul className="text-xs space-y-1" style={{ color: '#7a7a75' }}>
            {readiness.missing.map(doc => (
              <li key={doc}>• {doc}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Status */}
      <div className="pt-3 border-t" style={{ borderColor: '#e5e5e0' }}>
        <p className="text-sm font-medium">
          Status: <span style={{ color: readiness.status === 'ready' ? '#2a7a3e' : '#d4423c' }}>
            {readiness.status === 'ready' ? '✓ Ready to Submit' : '✗ Not Ready'}
          </span>
        </p>
      </div>
    </div>
  );
};
