import React, { useState } from 'react';
import { Upload, X, FileText, CheckCircle2, Clock, AlertCircle } from 'lucide-react';

const FileUploadModule = ({ doc, onUpdate }) => {
  const [isDragging, setIsDragging] = useState(false);
  const [files, setFiles] = useState(doc.files || []);
  const [uploading, setUploading] = useState(false);

  const handleDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    const droppedFiles = Array.from(e.dataTransfer.files);
    processFiles(droppedFiles);
  };

  const handleFileSelect = (e) => {
    const selectedFiles = Array.from(e.target.files);
    processFiles(selectedFiles);
  };

  const processFiles = (fileList) => {
    setUploading(true);
    fileList.forEach(file => {
      const reader = new FileReader();
      reader.onload = (event) => {
        const newFile = {
          id: Date.now() + Math.random(),
          name: file.name,
          size: (file.size / 1024).toFixed(2),
          type: file.type,
          uploadedAt: new Date().toLocaleDateString(),
          data: event.target.result, // Base64
          expiryDate: doc.expiryDate || null,
        };
        setFiles(prev => [...prev, newFile]);
        onUpdate({ files: [...files, newFile], status: 'available' });
      };
      reader.readAsDataURL(file);
    });
    setUploading(false);
  };

  const removeFile = (fileId) => {
    const updated = files.filter(f => f.id !== fileId);
    setFiles(updated);
    onUpdate({ files: updated });
  };

  return (
    <div className="space-y-4">
      {/* Drop Zone */}
      <div
        onDrop={handleDrop}
        onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
        onDragLeave={() => setIsDragging(false)}
        className="p-8 rounded-lg border-2 border-dashed text-center cursor-pointer transition"
        style={{
          borderColor: isDragging ? '#2a2a28' : '#e5e5e0',
          background: isDragging ? '#f9f9f7' : '#fafaf8',
        }}
      >
        <Upload size={24} className="mx-auto mb-2" style={{ color: '#7a7a75' }} />
        <p className="font-medium">Drop files here or click to upload</p>
        <p className="text-xs mt-1" style={{ color: '#7a7a75' }}>PDF, DOCX, JPG — up to 10MB</p>
        <input
          type="file"
          multiple
          onChange={handleFileSelect}
          className="hidden"
          id={`upload-${doc.id}`}
        />
        <label htmlFor={`upload-${doc.id}`} className="block mt-3 cursor-pointer">
          <span className="px-4 py-2 rounded text-sm font-medium inline-block" style={{ background: '#2a2a28', color: '#fff' }}>
            Browse Files
          </span>
        </label>
      </div>

      {/* File List */}
      {files.length > 0 && (
        <div className="space-y-2">
          <h4 className="text-sm font-bold">Uploaded Files ({files.length})</h4>
          {files.map(file => (
            <div key={file.id} className="p-3 rounded-lg flex items-center justify-between" style={{ background: '#f9f9f7', border: '1px solid #e5e5e0' }}>
              <div className="flex items-center gap-3 flex-1">
                <FileText size={16} style={{ color: '#7a7a75' }} />
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium truncate">{file.name}</p>
                  <p className="text-xs" style={{ color: '#7a7a75' }}>
                    {file.size}KB • {file.uploadedAt}
                  </p>
                </div>
              </div>
              <button
                onClick={() => removeFile(file.id)}
                className="p-1 hover:bg-white rounded"
              >
                <X size={16} style={{ color: '#d4423c' }} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default FileUploadModule;
