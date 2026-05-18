/**
 * /api/get-dashboard.js — Vercel Serverless Function
 * 
 * GET handler: Returns aggregated analytics data
 * - Total documents, total records, validation failures, reviewed count
 * - Shift-wise breakdown
 * - Daily upload activity (last 7 days)
 * - Machine-wise summary
 * - Quantity stats
 */

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY;

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const headers = {
    'apikey': SUPABASE_ANON_KEY,
    'Authorization': `Bearer ${SUPABASE_ANON_KEY}`
  };

  try {
    // Fetch all required data in parallel
    const [documentsRes, recordsRes] = await Promise.all([
      fetch(`${SUPABASE_URL}/rest/v1/documents?select=id,status,created_at`, { headers }),
      fetch(`${SUPABASE_URL}/rest/v1/records?select=*`, { headers })
    ]);

    if (!documentsRes.ok || !recordsRes.ok) {
      return res.status(500).json({ error: 'Failed to fetch dashboard data' });
    }

    const documents = await documentsRes.json();
    const records = await recordsRes.json();

    // Total documents uploaded
    const totalDocuments = documents.length;

    // Total records extracted
    const totalRecords = records.length;

    // Validation failures (records with non-empty validation_errors)
    const validationFailures = records.filter(r =>
      r.validation_errors && Array.isArray(r.validation_errors) && r.validation_errors.length > 0
    ).length;

    // Successfully reviewed
    const reviewedCount = records.filter(r => r.is_reviewed === true).length;

    // Shift-wise breakdown
    const shiftBreakdown = { A: 0, B: 0, C: 0, unknown: 0 };
    records.forEach(r => {
      const shift = r.shift ? r.shift.toUpperCase() : null;
      if (shift === 'A' || shift === 'B' || shift === 'C') {
        shiftBreakdown[shift]++;
      } else {
        shiftBreakdown.unknown++;
      }
    });

    // Upload activity for last 7 days
    const uploadActivity = [];
    for (let i = 6; i >= 0; i--) {
      const date = new Date();
      date.setDate(date.getDate() - i);
      const dateStr = date.toISOString().split('T')[0];
      const count = documents.filter(d => {
        const docDate = new Date(d.created_at).toISOString().split('T')[0];
        return docDate === dateStr;
      }).length;
      uploadActivity.push({ date: dateStr, count });
    }

    // Machine-wise summary
    const machineMap = {};
    records.forEach(r => {
      const machine = r.machine_number || 'Unknown';
      if (!machineMap[machine]) {
        machineMap[machine] = { machine_number: machine, record_count: 0, total_quantity: 0 };
      }
      machineMap[machine].record_count++;
      const qty = parseFloat(r.quantity_produced);
      if (!isNaN(qty)) {
        machineMap[machine].total_quantity += qty;
      }
    });
    const machineSummary = Object.values(machineMap).map(m => ({
      ...m,
      avg_quantity: m.record_count > 0 ? Math.round(m.total_quantity / m.record_count * 100) / 100 : 0
    }));

    // Quantity produced summary
    const quantities = records
      .map(r => parseFloat(r.quantity_produced))
      .filter(q => !isNaN(q));

    const quantityStats = {
      total: quantities.reduce((a, b) => a + b, 0),
      average: quantities.length > 0 ? Math.round(quantities.reduce((a, b) => a + b, 0) / quantities.length * 100) / 100 : 0,
      highest: quantities.length > 0 ? Math.max(...quantities) : 0
    };

    return res.status(200).json({
      totalDocuments,
      totalRecords,
      validationFailures,
      reviewedCount,
      shiftBreakdown,
      uploadActivity,
      machineSummary,
      quantityStats
    });

  } catch (error) {
    console.error('Dashboard error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
};
