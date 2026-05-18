/**
 * app.js — Main Frontend Application Logic
 * Handles all tab navigation, upload flow, review panel, dashboard, and history.
 */

// ==========================================
// STATE
// ==========================================
const state = {
  selectedFile: null,
  currentRecord: null,
  records: [],
  historyPage: 0,
  historyLimit: 10,
  historyTotal: 0,
  shiftChart: null,
  activityChart: null
};

// ==========================================
// TAB NAVIGATION
// ==========================================
document.addEventListener('DOMContentLoaded', () => {
  initTabs();
  initUpload();
  initReview();
  initHistory();
  loadRecentUploads();

  // Handle hash routing
  const hash = window.location.hash.replace('#', '');
  if (hash) switchTab(hash);
});

function initTabs() {
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      switchTab(btn.dataset.tab);
    });
  });
}

function switchTab(tabId) {
  // Update buttons
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
  const activeBtn = document.querySelector(`[data-tab="${tabId}"]`);
  if (activeBtn) activeBtn.classList.add('active');

  // Update panels
  document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
  const activePanel = document.getElementById(`panel-${tabId}`);
  if (activePanel) activePanel.classList.add('active');

  window.location.hash = tabId;

  // Load data for specific tabs
  if (tabId === 'review') loadRecords();
  if (tabId === 'dashboard') loadDashboard();
  if (tabId === 'history') loadHistory();
}

// ==========================================
// UPLOAD TAB
// ==========================================
function initUpload() {
  const zone = document.getElementById('upload-zone');
  const fileInput = document.getElementById('file-input');
  const uploadBtn = document.getElementById('upload-btn');
  const removeBtn = document.getElementById('remove-file');

  // Click to browse
  zone.addEventListener('click', () => fileInput.click());

  // Drag and drop
  zone.addEventListener('dragover', (e) => {
    e.preventDefault();
    zone.classList.add('dragover');
  });

  zone.addEventListener('dragleave', () => {
    zone.classList.remove('dragover');
  });

  zone.addEventListener('drop', (e) => {
    e.preventDefault();
    zone.classList.remove('dragover');
    const files = e.dataTransfer.files;
    if (files.length > 0) handleFileSelect(files[0]);
  });

  // File input change
  fileInput.addEventListener('change', (e) => {
    if (e.target.files.length > 0) handleFileSelect(e.target.files[0]);
  });

  // Remove file
  removeBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    clearFileSelection();
  });

  // Upload button
  uploadBtn.addEventListener('click', handleUpload);
}

function handleFileSelect(file) {
  // Validate file type
  const validTypes = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
  if (!validTypes.includes(file.type)) {
    showError('Invalid file type. Please upload JPG, PNG, WebP, or PDF files.');
    return;
  }

  // Validate file size (10MB)
  if (file.size > 10 * 1024 * 1024) {
    showError('File too large. Maximum size is 10MB.');
    return;
  }

  state.selectedFile = file;

  // Show preview
  const preview = document.getElementById('file-preview');
  const previewImg = document.getElementById('preview-image');
  const previewName = document.getElementById('preview-name');
  const previewSize = document.getElementById('preview-size');

  previewName.textContent = file.name;
  previewSize.textContent = formatFileSize(file.size);

  if (file.type.startsWith('image/')) {
    const reader = new FileReader();
    reader.onload = (e) => { previewImg.src = e.target.result; };
    reader.readAsDataURL(file);
    previewImg.style.display = 'block';
  } else {
    previewImg.src = '';
    previewImg.style.display = 'none';
  }

  preview.classList.add('visible');
  document.getElementById('upload-btn').disabled = false;

  // Hide previous messages
  hideMessages();
}

function clearFileSelection() {
  state.selectedFile = null;
  document.getElementById('file-preview').classList.remove('visible');
  document.getElementById('upload-btn').disabled = true;
  document.getElementById('file-input').value = '';
  hideMessages();
}

async function handleUpload() {
  if (!state.selectedFile) return;

  const uploadBtn = document.getElementById('upload-btn');
  const loading = document.getElementById('upload-loading');
  const statusText = document.getElementById('upload-status-text');

  hideMessages();
  uploadBtn.disabled = true;
  loading.classList.add('visible');

  try {
    // Step 1: Upload to Supabase Storage
    statusText.textContent = 'Uploading file to storage...';
    const { path, publicUrl, error: uploadError } = await uploadFileToStorage(state.selectedFile);

    if (uploadError) {
      throw new Error(`Upload failed: ${uploadError}`);
    }

    // Step 2: Save document record
    statusText.textContent = 'Saving document record...';
    const document_ = await saveDocumentRecord(state.selectedFile.name, publicUrl);

    // Step 3: Trigger AI extraction
    statusText.textContent = 'Extracting data with AI... This may take a moment.';
    const extractResponse = await fetch('/api/extract', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        document_id: document_.id,
        file_url: publicUrl
      })
    });

    const extractResult = await extractResponse.json();

    if (!extractResponse.ok) {
      throw new Error(extractResult.error || 'Extraction failed');
    }

    // Step 4: Success — switch to Review tab and show extracted records
    statusText.textContent = 'Done! Opening review...';
    loading.classList.remove('visible');
    clearFileSelection();
    loadRecentUploads();

    // Auto-switch to Review tab and select the first extracted record
    switchTab('review');
    await loadRecords();

    // Find and select the first record from this extraction
    const extractedRecords = extractResult.records || [];
    if (extractedRecords.length > 0) {
      const firstRecordId = extractedRecords[0].id;
      const firstRecord = state.records.find(r => r.id === firstRecordId);
      if (firstRecord) {
        // Expand the document group and select the record
        selectRecord(firstRecord);
        // Re-render to ensure the correct group is expanded
        renderRecordList();
        selectRecord(firstRecord);
      }
    }

  } catch (err) {
    loading.classList.remove('visible');
    showError(err.message);
  }

  uploadBtn.disabled = false;
}

async function loadRecentUploads() {
  const container = document.getElementById('recent-uploads-list');
  const emptyState = document.getElementById('recent-empty');

  try {
    const docs = await fetchRecentDocuments(5);

    if (docs.length === 0) {
      emptyState.style.display = 'block';
      return;
    }

    emptyState.style.display = 'none';

    // Remove existing upload items (keep empty state)
    container.querySelectorAll('.upload-item').forEach(el => el.remove());

    docs.forEach(doc => {
      const item = document.createElement('div');
      item.className = 'upload-item';
      item.innerHTML = `
        <div class="upload-file-info">
          <div class="upload-file-icon">📄</div>
          <div>
            <div class="upload-file-name">${escapeHtml(doc.file_name)}</div>
            <div class="upload-file-date">${formatDate(doc.created_at)}</div>
          </div>
        </div>
        <span class="badge badge-${doc.status}">${doc.status}</span>
      `;
      container.appendChild(item);
    });
  } catch (err) {
    console.error('Failed to load recent uploads:', err);
  }
}

// ==========================================
// REVIEW TAB
// ==========================================
function initReview() {
  document.getElementById('save-record-btn').addEventListener('click', saveRecord);
  document.getElementById('mark-reviewed-btn').addEventListener('click', markAsReviewed);
}

async function loadRecords() {
  try {
    const response = await fetch('/api/get-records?limit=100');
    const data = await response.json();

    if (!response.ok) throw new Error(data.error);

    state.records = data.records || [];
    renderRecordList();
    updateReviewBadge();
  } catch (err) {
    console.error('Failed to load records:', err);
  }
}

function renderRecordList() {
  const list = document.getElementById('record-list');
  const empty = document.getElementById('records-empty');

  // Clear existing items
  list.querySelectorAll('.record-item, .doc-group').forEach(el => el.remove());

  if (state.records.length === 0) {
    empty.style.display = 'block';
    return;
  }

  empty.style.display = 'none';

  // Group records by document_id
  const grouped = {};
  state.records.forEach(record => {
    const docId = record.document_id || 'unknown';
    if (!grouped[docId]) {
      grouped[docId] = {
        document: record.documents || {},
        records: []
      };
    }
    grouped[docId].records.push(record);
  });

  // Render each document group
  Object.entries(grouped).forEach(([docId, group]) => {
    const docName = group.document.file_name || 'Unknown Document';
    const recordCount = group.records.length;
    const totalErrors = group.records.reduce((sum, r) => sum + (r.validation_errors?.length || 0), 0);
    const allReviewed = group.records.every(r => r.is_reviewed);

    // Determine if this group should be expanded (if it contains the active record)
    const hasActiveRecord = state.currentRecord && group.records.some(r => r.id === state.currentRecord.id);

    const groupEl = document.createElement('div');
    groupEl.className = 'doc-group';
    groupEl.dataset.docId = docId;

    // Document header (accordion toggle)
    const header = document.createElement('div');
    header.className = `doc-group-header ${hasActiveRecord ? 'expanded' : ''}`;
    header.innerHTML = `
      <div class="doc-group-toggle">
        <span class="doc-group-arrow">${hasActiveRecord ? '▼' : '▶'}</span>
        <div class="doc-group-info">
          <div class="doc-group-name">${escapeHtml(docName)}</div>
          <div class="doc-group-meta">
            ${recordCount} record${recordCount > 1 ? 's' : ''}
            ${totalErrors > 0 ? ` · <span class="doc-group-errors">${totalErrors} error${totalErrors > 1 ? 's' : ''}</span>` : ''}
          </div>
        </div>
      </div>
      <span class="badge ${allReviewed ? 'badge-reviewed' : 'badge-extracted'}">${allReviewed ? 'Done' : 'Pending'}</span>
    `;

    // Records container (collapsible)
    const recordsContainer = document.createElement('div');
    recordsContainer.className = `doc-group-records ${hasActiveRecord ? 'expanded' : ''}`;

    // Render individual records within the group
    group.records.forEach((record, idx) => {
      const errorCount = record.validation_errors?.length || 0;
      const isReviewed = record.is_reviewed;

      const item = document.createElement('div');
      item.className = 'record-item';
      if (state.currentRecord?.id === record.id) item.classList.add('active');

      item.innerHTML = `
        <div class="record-row-indicator">Row ${idx + 1}</div>
        <div class="record-wo">${escapeHtml(record.work_order_number || 'No WO#')}</div>
        <div class="record-date">${record.date || 'No date'} · Shift ${record.shift || '?'}</div>
        <div class="record-meta">
          <span class="badge ${isReviewed ? 'badge-reviewed' : 'badge-extracted'}">${isReviewed ? 'Reviewed' : 'Pending'}</span>
          ${errorCount > 0 ? `<span class="badge-error">${errorCount} error${errorCount > 1 ? 's' : ''}</span>` : ''}
        </div>
      `;

      item.addEventListener('click', (e) => {
        e.stopPropagation();
        selectRecord(record);
        // Re-highlight in list
        list.querySelectorAll('.record-item').forEach(el => el.classList.remove('active'));
        item.classList.add('active');
      });

      recordsContainer.appendChild(item);
    });

    // Toggle accordion on header click
    header.addEventListener('click', () => {
      const isExpanded = header.classList.contains('expanded');
      header.classList.toggle('expanded');
      recordsContainer.classList.toggle('expanded');
      header.querySelector('.doc-group-arrow').textContent = isExpanded ? '▶' : '▼';
    });

    groupEl.appendChild(header);
    groupEl.appendChild(recordsContainer);
    list.appendChild(groupEl);
  });
}

function selectRecord(record) {
  state.currentRecord = record;

  // Update list selection
  document.querySelectorAll('.record-item').forEach(el => el.classList.remove('active'));
  event?.target?.closest('.record-item')?.classList.add('active');

  // Show detail panel
  document.getElementById('detail-empty').style.display = 'none';
  document.getElementById('detail-form-container').style.display = 'block';
  document.getElementById('detail-header').style.display = 'flex';

  // Set title and status
  document.getElementById('detail-title').textContent = `WO: ${record.work_order_number || 'N/A'}`;
  const statusBadge = document.getElementById('detail-status-badge');
  statusBadge.textContent = record.is_reviewed ? 'Reviewed' : 'Pending Review';
  statusBadge.className = `badge ${record.is_reviewed ? 'badge-reviewed' : 'badge-extracted'}`;

  // Populate form fields
  const fields = ['date', 'shift', 'employee_number', 'operation_code', 'machine_number', 'work_order_number', 'quantity_produced', 'time_taken'];
  const errorFields = (record.validation_errors || []).map(e => e.field);

  fields.forEach(field => {
    const input = document.getElementById(`field-${field}`);
    if (input) {
      input.value = record[field] || '';
      input.classList.toggle('has-error', errorFields.includes(field));
    }

    // Confidence badge
    const confBadge = document.getElementById(`conf-${field}`);
    if (confBadge && record.confidence_scores) {
      const score = record.confidence_scores[field];
      if (score !== undefined && score !== null) {
        confBadge.textContent = `${Math.round(score * 100)}%`;
        if (score > 0.7) {
          confBadge.className = 'badge confidence-high';
        } else if (score >= 0.4) {
          confBadge.className = 'badge confidence-medium';
        } else {
          confBadge.className = 'badge confidence-low';
        }
      } else {
        confBadge.textContent = '';
        confBadge.className = 'badge';
      }
    }
  });

  // Validation errors
  const alertBox = document.getElementById('detail-validation-alert');
  const errorList = document.getElementById('detail-validation-list');
  const errors = record.validation_errors || [];

  if (errors.length > 0) {
    errorList.innerHTML = errors.map(e => `<li><strong>${e.field.replace(/_/g, ' ')}:</strong> ${escapeHtml(e.error)}</li>`).join('');
    alertBox.classList.add('visible');
  } else {
    alertBox.classList.remove('visible');
  }

  // Document preview
  const previewContainer = document.getElementById('document-preview');
  const previewImg = document.getElementById('document-preview-img');
  const fileUrl = record.documents?.file_url;

  if (fileUrl && !fileUrl.toLowerCase().endsWith('.pdf')) {
    previewImg.src = fileUrl;
    previewContainer.style.display = 'block';
  } else if (fileUrl) {
    previewImg.src = '';
    previewContainer.innerHTML = `<h4 style="font-size:0.85rem;font-weight:600;color:var(--gray-600);margin-bottom:12px;">Original Document</h4><p style="font-size:0.85rem;color:var(--gray-500);">📎 <a href="${fileUrl}" target="_blank" rel="noopener">${record.documents?.file_name || 'View PDF'}</a></p>`;
    previewContainer.style.display = 'block';
  } else {
    previewContainer.style.display = 'none';
  }
}

async function saveRecord() {
  if (!state.currentRecord) return;

  const btn = document.getElementById('save-record-btn');
  btn.disabled = true;
  btn.textContent = '⏳ Saving...';

  try {
    const payload = {
      id: state.currentRecord.id,
      document_id: state.currentRecord.document_id,
      date: document.getElementById('field-date').value,
      shift: document.getElementById('field-shift').value,
      employee_number: document.getElementById('field-employee_number').value,
      operation_code: document.getElementById('field-operation_code').value,
      machine_number: document.getElementById('field-machine_number').value,
      work_order_number: document.getElementById('field-work_order_number').value,
      quantity_produced: document.getElementById('field-quantity_produced').value,
      time_taken: document.getElementById('field-time_taken').value,
      is_reviewed: true
    };

    const response = await fetch('/api/save-record', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    const result = await response.json();
    if (!response.ok) throw new Error(result.error);

    // Refresh records
    await loadRecords();

    // Re-select the updated record
    const updated = state.records.find(r => r.id === state.currentRecord.id);
    if (updated) selectRecord(updated);

    btn.textContent = '✅ Saved!';
    setTimeout(() => { btn.textContent = '💾 Save Changes'; }, 2000);

  } catch (err) {
    console.error('Save failed:', err);
    btn.textContent = '❌ Failed';
    setTimeout(() => { btn.textContent = '💾 Save Changes'; }, 2000);
  }

  btn.disabled = false;
}

async function markAsReviewed() {
  if (!state.currentRecord) return;

  const btn = document.getElementById('mark-reviewed-btn');
  btn.disabled = true;
  btn.textContent = '⏳ Updating...';

  try {
    const payload = {
      id: state.currentRecord.id,
      document_id: state.currentRecord.document_id,
      date: state.currentRecord.date,
      shift: state.currentRecord.shift,
      employee_number: state.currentRecord.employee_number,
      operation_code: state.currentRecord.operation_code,
      machine_number: state.currentRecord.machine_number,
      work_order_number: state.currentRecord.work_order_number,
      quantity_produced: state.currentRecord.quantity_produced,
      time_taken: state.currentRecord.time_taken,
      is_reviewed: true
    };

    const response = await fetch('/api/save-record', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    const result = await response.json();
    if (!response.ok) throw new Error(result.error);

    await loadRecords();
    const updated = state.records.find(r => r.id === state.currentRecord.id);
    if (updated) selectRecord(updated);

    btn.textContent = '✅ Reviewed!';
    setTimeout(() => { btn.textContent = '✅ Mark as Reviewed'; }, 2000);

  } catch (err) {
    console.error('Mark reviewed failed:', err);
    btn.textContent = '❌ Failed';
    setTimeout(() => { btn.textContent = '✅ Mark as Reviewed'; }, 2000);
  }

  btn.disabled = false;
}

function updateReviewBadge() {
  const badge = document.getElementById('review-error-badge');
  const totalErrors = state.records.reduce((sum, r) => {
    return sum + (r.validation_errors?.length || 0);
  }, 0);

  if (totalErrors > 0) {
    badge.textContent = totalErrors;
    badge.style.display = 'inline-flex';
  } else {
    badge.style.display = 'none';
  }
}

// ==========================================
// DASHBOARD TAB
// ==========================================
async function loadDashboard() {
  try {
    const response = await fetch('/api/get-dashboard');
    const data = await response.json();

    if (!response.ok) throw new Error(data.error);

    // Update metric cards
    document.getElementById('metric-total-docs').textContent = data.totalDocuments;
    document.getElementById('metric-total-records').textContent = data.totalRecords;
    document.getElementById('metric-failures').textContent = data.validationFailures;
    document.getElementById('metric-reviewed').textContent = data.reviewedCount;

    // Quantity stats
    document.getElementById('qty-total').textContent = numberFormat(data.quantityStats.total);
    document.getElementById('qty-avg').textContent = numberFormat(data.quantityStats.average);
    document.getElementById('qty-highest').textContent = numberFormat(data.quantityStats.highest);

    // Shift chart
    renderShiftChart(data.shiftBreakdown);

    // Activity chart
    renderActivityChart(data.uploadActivity);

    // Machine table
    renderMachineTable(data.machineSummary);

  } catch (err) {
    console.error('Failed to load dashboard:', err);
  }
}

function renderShiftChart(breakdown) {
  const ctx = document.getElementById('shift-chart').getContext('2d');

  if (state.shiftChart) state.shiftChart.destroy();

  state.shiftChart = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: ['Shift A', 'Shift B', 'Shift C', 'Unknown'],
      datasets: [{
        label: 'Records',
        data: [breakdown.A, breakdown.B, breakdown.C, breakdown.unknown],
        backgroundColor: [
          'rgba(59, 130, 246, 0.8)',
          'rgba(34, 197, 94, 0.8)',
          'rgba(234, 179, 8, 0.8)',
          'rgba(148, 163, 184, 0.8)'
        ],
        borderColor: [
          'rgb(59, 130, 246)',
          'rgb(34, 197, 94)',
          'rgb(234, 179, 8)',
          'rgb(148, 163, 184)'
        ],
        borderWidth: 1,
        borderRadius: 6
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        y: { beginAtZero: true, ticks: { stepSize: 1 } }
      }
    }
  });
}

function renderActivityChart(activity) {
  const ctx = document.getElementById('activity-chart').getContext('2d');

  if (state.activityChart) state.activityChart.destroy();

  const labels = activity.map(a => {
    const d = new Date(a.date);
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  });

  state.activityChart = new Chart(ctx, {
    type: 'line',
    data: {
      labels,
      datasets: [{
        label: 'Uploads',
        data: activity.map(a => a.count),
        borderColor: 'rgb(59, 130, 246)',
        backgroundColor: 'rgba(59, 130, 246, 0.1)',
        fill: true,
        tension: 0.4,
        pointBackgroundColor: 'rgb(59, 130, 246)',
        pointRadius: 4
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        y: { beginAtZero: true, ticks: { stepSize: 1 } }
      }
    }
  });
}

function renderMachineTable(machines) {
  const tbody = document.getElementById('machine-table-body');

  if (machines.length === 0) {
    tbody.innerHTML = '<tr><td colspan="4" style="text-align:center;color:var(--gray-400);padding:40px;">No machine data available</td></tr>';
    return;
  }

  tbody.innerHTML = machines.map(m => `
    <tr>
      <td><strong>${escapeHtml(m.machine_number)}</strong></td>
      <td>${m.record_count}</td>
      <td>${numberFormat(m.total_quantity)}</td>
      <td>${numberFormat(m.avg_quantity)}</td>
    </tr>
  `).join('');
}

// ==========================================
// HISTORY TAB
// ==========================================
function initHistory() {
  document.getElementById('history-search-btn').addEventListener('click', () => {
    state.historyPage = 0;
    loadHistory();
  });

  // Enter key on search
  document.getElementById('history-search').addEventListener('keypress', (e) => {
    if (e.key === 'Enter') {
      state.historyPage = 0;
      loadHistory();
    }
  });

  document.getElementById('prev-page-btn').addEventListener('click', () => {
    if (state.historyPage > 0) {
      state.historyPage--;
      loadHistory();
    }
  });

  document.getElementById('next-page-btn').addEventListener('click', () => {
    const maxPage = Math.ceil(state.historyTotal / state.historyLimit) - 1;
    if (state.historyPage < maxPage) {
      state.historyPage++;
      loadHistory();
    }
  });
}

async function loadHistory() {
  const search = document.getElementById('history-search').value.trim();
  const fromDate = document.getElementById('history-from-date').value;
  const toDate = document.getElementById('history-to-date').value;

  const params = new URLSearchParams({
    offset: state.historyPage * state.historyLimit,
    limit: state.historyLimit
  });

  if (search) params.set('search', search);
  if (fromDate) params.set('from_date', fromDate);
  if (toDate) params.set('to_date', toDate);

  try {
    const response = await fetch(`/api/get-records?${params}`);
    const data = await response.json();

    if (!response.ok) throw new Error(data.error);

    state.historyTotal = data.total;
    renderHistoryTable(data.records || []);
    updatePagination();

  } catch (err) {
    console.error('Failed to load history:', err);
  }
}

function renderHistoryTable(records) {
  const tbody = document.getElementById('history-table-body');

  if (records.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" class="empty-state">
      <span class="empty-icon">📋</span>
      <h3>No records found</h3>
      <p>Try adjusting your search filters</p>
    </td></tr>`;
    return;
  }

  tbody.innerHTML = records.map(r => {
    const doc = r.documents;
    const errorCount = r.validation_errors?.length || 0;
    // Use the record's own is_reviewed flag, not the document-level status
    const status = r.is_reviewed ? 'reviewed' : 'extracted';

    return `
      <tr class="clickable" data-record-id="${r.id}">
        <td>${escapeHtml(doc?.file_name || 'Unknown')}</td>
        <td>${formatDate(r.created_at)}</td>
        <td><span class="badge badge-${status}">${status}</span></td>
        <td>${escapeHtml(r.work_order_number || '—')}</td>
        <td>${escapeHtml(r.machine_number || '—')}</td>
        <td>${r.quantity_produced || '—'}</td>
        <td>${errorCount > 0 ? `<span class="badge-error">${errorCount}</span>` : '<span style="color:var(--green-500);">✓</span>'}</td>
      </tr>
    `;
  }).join('');

  // Add click handlers to rows
  tbody.querySelectorAll('.clickable').forEach(row => {
    row.addEventListener('click', () => {
      const recordId = row.dataset.recordId;
      const record = records.find(r => r.id === recordId);
      if (record) {
        state.currentRecord = record;
        switchTab('review');
        setTimeout(() => {
          loadRecords().then(() => {
            const rec = state.records.find(r => r.id === recordId);
            if (rec) selectRecord(rec);
          });
        }, 100);
      }
    });
  });
}

function updatePagination() {
  const totalPages = Math.max(1, Math.ceil(state.historyTotal / state.historyLimit));
  const currentPage = state.historyPage + 1;

  document.getElementById('page-info').textContent = `Page ${currentPage} of ${totalPages}`;
  document.getElementById('prev-page-btn').disabled = state.historyPage === 0;
  document.getElementById('next-page-btn').disabled = currentPage >= totalPages;
}

// ==========================================
// UTILITIES
// ==========================================
function formatFileSize(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

function formatDate(dateStr) {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  return d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function numberFormat(n) {
  if (n === null || n === undefined) return '—';
  return Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 });
}

function escapeHtml(str) {
  if (!str) return '';
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

function showError(message) {
  const el = document.getElementById('upload-error');
  document.getElementById('error-text').textContent = message;
  el.classList.add('visible');
}

function hideMessages() {
  document.getElementById('upload-success').classList.remove('visible');
  document.getElementById('upload-error').classList.remove('visible');
  document.getElementById('upload-loading').classList.remove('visible');
}
