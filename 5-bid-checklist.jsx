import React, { useState } from 'react';
import { CheckCircle2, Circle, AlertCircle, Copy, Download } from 'lucide-react';
import { getRecommendedDocuments, checkBidReadiness } from './4-rules-engine';

const BidChecklist = ({ opportunity, company, onUpdate }) => {
  const [selectedDocs, setSelectedDocs] = useState(opportunity.requiredDocs || []);
  const [submittedDocs, setSubmittedDocs] = useState(opportunity.submittedDocs || []);
  const [useSmartRules, setUseSmartRules] = useState(false);

  // Get smart recommendations
  const recommended = useSmartRules 
    ? getRecommendedDocuments(company, opportunity.type)
    : selectedDocs;

  const readiness = checkBidReadiness(company, company.documents, opportunity.type);

  const toggleDoc = (docName) => {
    setSelectedDocs(prev => 
      prev.includes(docName) 
        ? prev.filter(d => d !== docName)
        : [...prev, docName]
    );
  };

  const toggleSubmitted = (docName) => {
    setSubmittedDocs(prev =>
      prev.includes(docName)
        ? prev.filter(d => d !== docName)
        : [...prev, docName]
    );
  };

  const completionPercent = selectedDocs.length > 0 
    ? Math.round((submittedDocs.length / selectedDocs.length) * 100)
    : 0;

  const handleSave = () => {
    onUpdate({
      requiredDocs: selectedDocs,
      submittedDocs: submittedDocs,
      completionPercent,
    });
  };

  return (
    <div className="space-y-6 p-6 rounded-lg" style={{ background: '#fff', border: '1px solid #e5e5e0' }}>
      {/* Header */}
      <div>
        <h3 className="font-bold text-lg mb-2">{opportunity.title}</h3>
        <p className="text-sm" style={{ color: '#7a7a75' }}>
          {opportunity.client} • Deadline: {opportunity.deadline}
        </p>
      </div>

      {/* Quick Actions */}
      <div className="flex gap-2">
        <button
          onClick={() => setUseSmartRules(!useSmartRules)}
          className="px-3 py-2 rounded text-sm flex items-center gap-2"
          style={{
            background: useSmartRules ? '#2a2a28' : '#f0f0ed',
            color: useSmartRules ? '#fff' : '#1a1a18',
          }}
        >
          {useSmartRules ? '✓' : '→'} Smart Recommendations
        </button>
        <button
          onClick={() => {
            setSelectedDocs(recommended);
            setSubmittedDocs([]);
          }}
          className="px-3 py-2 rounded text-sm flex items-center gap-2"
          style={{ background: '#f0f0ed', color: '#1a1a18' }}
        >
          <Copy size={14} /> Auto-populate
        </button>
      </div>

      {/* Progress Bar */}
      <div>
        <div className="flex justify-between mb-2">
          <span className="text-sm font-bold">Submission Progress</span>
          <span className="text-sm">{submittedDocs.length}/{selectedDocs.length}</span>
        </div>
        <div className="h-2 rounded-full" style={{ background: '#e5e5e0' }}>
          <div
            className="h-2 rounded-full transition-all"
            style={{
              width: `${completionPercent}%`,
              background: completionPercent === 100 ? '#2a7a3e' : '#c89a3c',
            }}
          />
        </div>
      </div>

      {/* Document Checklist */}
      <div>
        <h4 className="font-bold mb-3">Required Documents</h4>
        <div className="space-y-2">
          {company.documents.map(doc => {
            const isSelected = selectedDocs.includes(doc.name);
            const isSubmitted = submittedDocs.includes(doc.name);
            const isAvailable = doc.status === 'available';
            const isExpired = doc.status === 'expired';

            return (
              <div key={doc.id} className="flex items-start gap-3 p-3 rounded-lg" style={{ background: '#f9f9f7' }}>
                {/* Checkbox */}
                <button
                  onClick={() => toggleDoc(doc.name)}
                  className="mt-1 flex-shrink-0"
                  style={{ color: isSelected ? '#2a7a3e' : '#e5e5e0' }}
                >
                  {isSelected ? <CheckCircle2 size={18} /> : <Circle size={18} />}
                </button>

                {/* Doc Info */}
                <div className="flex-1 min-w-0">
                  <p className={`text-sm ${isSelected ? 'font-medium' : ''}`}>{doc.name}</p>
                  <p className="text-xs mt-1" style={{ color: '#7a7a75' }}>
                    {doc.category} • Status: {doc.status}
                  </p>
                  {isExpired && (
                    <p className="text-xs mt-1 flex items-center gap-1" style={{ color: '#d4423c' }}>
                      <AlertCircle size={12} /> Expired
                    </p>
                  )}
                  {!isAvailable && isSelected && (
                    <p className="text-xs mt-1" style={{ color: '#c89a3c' }}>
                      ⚠️ Not yet uploaded
                    </p>
                  )}
                </div>

                {/* Submission Toggle */}
                {isSelected && (
                  <button
                    onClick={() => toggleSubmitted(doc.name)}
                    disabled={!isAvailable}
                    className="flex-shrink-0 px-3 py-1 rounded text-xs font-medium transition"
                    style={{
                      background: isSubmitted ? '#2a7a3e' : '#e5e5e0',
                      color: isSubmitted ? '#fff' : '#1a1a18',
                      opacity: isAvailable ? 1 : 0.5,
                      cursor: isAvailable ? 'pointer' : 'not-allowed',
                    }}
                  >
                    {isSubmitted ? '✓ Sent' : 'Send'}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Missing Warnings */}
      {selectedDocs.filter(d => !submittedDocs.includes(d)).length > 0 && (
        <div className="p-3 rounded-lg" style={{ background: '#fef0ee', border: '1px solid #e5d4d0' }}>
          <p className="text-sm font-bold" style={{ color: '#d4423c' }}>
            {selectedDocs.filter(d => !submittedDocs.includes(d)).length} document(s) not submitted
          </p>
          <ul className="text-xs mt-2 space-y-1" style={{ color: '#d4423c' }}>
            {selectedDocs.filter(d => !submittedDocs.includes(d)).map(doc => (
              <li key={doc}>• {doc}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Submission Summary */}
      {submittedDocs.length > 0 && (
        <div className="p-3 rounded-lg" style={{ background: '#f0fdf4', border: '1px solid #dcfce7' }}>
          <p className="text-sm font-bold" style={{ color: '#2a7a3e' }}>
            ✓ {submittedDocs.length} document(s) ready to submit
          </p>
          <button
            onClick={handleSave}
            className="mt-3 w-full px-4 py-2 rounded text-sm font-medium"
            style={{ background: '#2a7a3e', color: '#fff' }}
          >
            Mark as Submitted
          </button>
        </div>
      )}

      {/* Export */}
      <div className="flex gap-2 pt-3 border-t" style={{ borderColor: '#e5e5e0' }}>
        <button
          className="flex-1 px-3 py-2 rounded text-sm flex items-center justify-center gap-2"
          style={{ background: '#f0f0ed', color: '#1a1a18' }}
        >
          <Download size={14} /> Export as PDF
        </button>
      </div>
    </div>
  );
};

export default BidChecklist;
