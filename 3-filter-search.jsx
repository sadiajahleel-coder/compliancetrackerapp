import React, { useState, useMemo } from 'react';
import { Search, Filter, X } from 'lucide-react';

const FilterAndSearch = ({ documents, opportunities }) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [activeFilters, setActiveFilters] = useState({
    status: [],
    category: [],
    expiry: null,
  });

  // Document Filters
  const filteredDocuments = useMemo(() => {
    return documents.filter(doc => {
      // Search
      if (searchQuery && !doc.name.toLowerCase().includes(searchQuery.toLowerCase())) {
        return false;
      }
      // Status filter
      if (activeFilters.status.length > 0 && !activeFilters.status.includes(doc.status)) {
        return false;
      }
      // Category filter
      if (activeFilters.category.length > 0 && !activeFilters.category.includes(doc.category)) {
        return false;
      }
      // Expiry filter
      if (activeFilters.expiry) {
        const expiryDate = new Date(doc.expiryDate);
        const today = new Date();
        if (activeFilters.expiry === 'expiring-soon') {
          const daysUntil = (expiryDate - today) / (1000 * 60 * 60 * 24);
          if (daysUntil > 90 || daysUntil < 0) return false;
        } else if (activeFilters.expiry === 'expired') {
          if (expiryDate > today) return false;
        }
      }
      return true;
    });
  }, [documents, searchQuery, activeFilters]);

  // Opportunity Filters
  const filteredOpportunities = useMemo(() => {
    return opportunities.filter(opp => {
      if (searchQuery && !opp.title.toLowerCase().includes(searchQuery.toLowerCase())) {
        return false;
      }
      return true;
    });
  }, [opportunities, searchQuery]);

  const toggleFilter = (filterType, value) => {
    setActiveFilters(prev => ({
      ...prev,
      [filterType]: prev[filterType].includes(value)
        ? prev[filterType].filter(v => v !== value)
        : [...prev[filterType], value]
    }));
  };

  const clearFilters = () => {
    setSearchQuery('');
    setActiveFilters({ status: [], category: [], expiry: null });
  };

  return (
    <div className="space-y-6">
      {/* Search Bar */}
      <div className="relative">
        <Search size={18} className="absolute left-3 top-3" style={{ color: '#7a7a75' }} />
        <input
          type="text"
          placeholder="Search documents, bids..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="w-full pl-10 pr-4 py-2 rounded border"
          style={{ borderColor: '#e5e5e0' }}
        />
      </div>

      {/* Filter Chips */}
      <div className="space-y-4">
        <div>
          <h4 className="text-sm font-bold mb-2">Status</h4>
          <div className="flex flex-wrap gap-2">
            {['missing', 'available', 'expired', 'submitted'].map(status => (
              <button
                key={status}
                onClick={() => toggleFilter('status', status)}
                className="px-3 py-1 rounded text-sm transition"
                style={{
                  background: activeFilters.status.includes(status) ? '#2a2a28' : '#f0f0ed',
                  color: activeFilters.status.includes(status) ? '#fff' : '#1a1a18',
                }}
              >
                {status.charAt(0).toUpperCase() + status.slice(1)}
              </button>
            ))}
          </div>
        </div>

        <div>
          <h4 className="text-sm font-bold mb-2">Category</h4>
          <div className="flex flex-wrap gap-2">
            {['Legal', 'Compliance', 'Tax', 'Financial', 'Business'].map(cat => (
              <button
                key={cat}
                onClick={() => toggleFilter('category', cat)}
                className="px-3 py-1 rounded text-sm transition"
                style={{
                  background: activeFilters.category.includes(cat) ? '#2a2a28' : '#f0f0ed',
                  color: activeFilters.category.includes(cat) ? '#fff' : '#1a1a18',
                }}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        <div>
          <h4 className="text-sm font-bold mb-2">Expiry</h4>
          <div className="flex flex-wrap gap-2">
            {['expiring-soon', 'expired'].map(opt => (
              <button
                key={opt}
                onClick={() => toggleFilter('expiry', opt)}
                className="px-3 py-1 rounded text-sm transition"
                style={{
                  background: activeFilters.expiry === opt ? '#2a2a28' : '#f0f0ed',
                  color: activeFilters.expiry === opt ? '#fff' : '#1a1a18',
                }}
              >
                {opt === 'expiring-soon' ? 'Expiring Soon (90d)' : 'Expired'}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Clear Button */}
      {(searchQuery || activeFilters.status.length > 0 || activeFilters.category.length > 0 || activeFilters.expiry) && (
        <button
          onClick={clearFilters}
          className="w-full px-4 py-2 rounded text-sm"
          style={{ background: '#f0f0ed', color: '#1a1a18' }}
        >
          Clear All Filters
        </button>
      )}

      {/* Results Summary */}
      <div className="text-sm" style={{ color: '#7a7a75' }}>
        <p>Documents: {filteredDocuments.length} | Opportunities: {filteredOpportunities.length}</p>
      </div>

      {/* Results */}
      <div className="space-y-3">
        {filteredDocuments.length === 0 && filteredOpportunities.length === 0 && (
          <div className="text-center py-8" style={{ color: '#7a7a75' }}>
            <p>No results found</p>
          </div>
        )}
        {filteredDocuments.map(doc => (
          <div key={doc.id} className="p-3 rounded-lg" style={{ background: '#fff', border: '1px solid #e5e5e0' }}>
            <p className="font-medium text-sm">{doc.name}</p>
            <p className="text-xs" style={{ color: '#7a7a75' }}>
              {doc.category} • {doc.status}
            </p>
          </div>
        ))}
        {filteredOpportunities.map(opp => (
          <div key={opp.id} className="p-3 rounded-lg" style={{ background: '#fff', border: '1px solid #e5e5e0' }}>
            <p className="font-medium text-sm">{opp.title}</p>
            <p className="text-xs" style={{ color: '#7a7a75' }}>
              {opp.client} • {opp.deadline}
            </p>
          </div>
        ))}
      </div>
    </div>
  );
};

export default FilterAndSearch;
