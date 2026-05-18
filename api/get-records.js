/**
 * /api/get-records.js — Vercel Serverless Function
 * 
 * GET handler: Returns all records with their document info joined
 * Supports query params:
 *   - search: search by work_order_number or machine_number
 *   - from_date: filter records from this date
 *   - to_date: filter records up to this date
 *   - offset: pagination offset (default 0)
 *   - limit: pagination limit (default 10)
 */

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY;

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const { search, from_date, to_date, offset = '0', limit = '50' } = req.query;

    // Build the query URL — select records with document info
    let url = `${SUPABASE_URL}/rest/v1/records?select=*,documents(id,file_name,file_url,status,created_at)&order=created_at.desc`;

    // Search filter: work_order_number or machine_number
    if (search) {
      url += `&or=(work_order_number.ilike.*${encodeURIComponent(search)}*,machine_number.ilike.*${encodeURIComponent(search)}*)`;
    }

    // Date range filter on records.created_at
    if (from_date) {
      url += `&created_at=gte.${encodeURIComponent(from_date)}T00:00:00`;
    }
    if (to_date) {
      url += `&created_at=lte.${encodeURIComponent(to_date)}T23:59:59`;
    }

    // Pagination
    const offsetNum = parseInt(offset) || 0;
    const limitNum = parseInt(limit) || 50;

    const headers = {
      'apikey': SUPABASE_ANON_KEY,
      'Authorization': `Bearer ${SUPABASE_ANON_KEY}`,
      'Range': `${offsetNum}-${offsetNum + limitNum - 1}`,
      'Prefer': 'count=exact'
    };

    const response = await fetch(url, { headers });

    if (!response.ok) {
      const err = await response.text();
      console.error('Failed to fetch records:', err);
      return res.status(500).json({ error: 'Failed to fetch records' });
    }

    const records = await response.json();

    // Get total count from Content-Range header
    const contentRange = response.headers.get('content-range');
    let totalCount = records.length;
    if (contentRange) {
      const match = contentRange.match(/\/(\d+)/);
      if (match) totalCount = parseInt(match[1]);
    }

    return res.status(200).json({
      records,
      total: totalCount,
      offset: offsetNum,
      limit: limitNum
    });

  } catch (error) {
    console.error('Get records error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
};
