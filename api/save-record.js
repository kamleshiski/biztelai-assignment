/**
 * /api/save-record.js — Vercel Serverless Function
 * 
 * PUT handler: Receives updated record fields
 * Updates the record in Supabase records table
 * Sets is_reviewed = true
 * Updates linked document status to 'reviewed'
 */

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY;

module.exports = async function handler(req, res) {
  if (req.method !== 'PUT') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const {
    id,
    document_id,
    date,
    shift,
    employee_number,
    operation_code,
    machine_number,
    work_order_number,
    quantity_produced,
    time_taken,
    is_reviewed
  } = req.body;

  if (!id) {
    return res.status(400).json({ error: 'Missing record id' });
  }

  try {
    // Re-validate on save
    const validationErrors = [];

    const mandatoryFields = { date, shift, work_order_number, quantity_produced };
    for (const [field, value] of Object.entries(mandatoryFields)) {
      if (!value || value === 'null' || value.trim() === '') {
        validationErrors.push({ field, error: `Missing mandatory field: ${field.replace(/_/g, ' ')}` });
      }
    }

    if (shift && !['A', 'B', 'C'].includes(shift.toUpperCase())) {
      validationErrors.push({ field: 'shift', error: 'Invalid shift value. Must be A, B, or C' });
    }

    if (quantity_produced) {
      const qty = parseFloat(quantity_produced);
      if (isNaN(qty) || qty <= 0) {
        validationErrors.push({ field: 'quantity_produced', error: 'Quantity produced must be a positive number' });
      }
    }

    if (machine_number && !/^[a-zA-Z0-9\-]+$/.test(machine_number)) {
      validationErrors.push({ field: 'machine_number', error: 'Machine number must be alphanumeric only' });
    }

    // Check for duplicate work order (excluding current record)
    if (work_order_number) {
      const checkResponse = await fetch(
        `${SUPABASE_URL}/rest/v1/records?work_order_number=eq.${encodeURIComponent(work_order_number)}&id=neq.${id}&select=id`,
        {
          headers: {
            'apikey': SUPABASE_ANON_KEY,
            'Authorization': `Bearer ${SUPABASE_ANON_KEY}`
          }
        }
      );
      if (checkResponse.ok) {
        const existing = await checkResponse.json();
        if (existing.length > 0) {
          validationErrors.push({ field: 'work_order_number', error: 'Duplicate work order number found in existing records' });
        }
      }
    }

    // Update the record
    const updateData = {
      date: date || null,
      shift: shift || null,
      employee_number: employee_number || null,
      operation_code: operation_code || null,
      machine_number: machine_number || null,
      work_order_number: work_order_number || null,
      quantity_produced: quantity_produced || null,
      time_taken: time_taken || null,
      is_reviewed: is_reviewed !== undefined ? is_reviewed : true,
      validation_errors: validationErrors
    };

    const updateResponse = await fetch(
      `${SUPABASE_URL}/rest/v1/records?id=eq.${id}`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'apikey': SUPABASE_ANON_KEY,
          'Authorization': `Bearer ${SUPABASE_ANON_KEY}`,
          'Prefer': 'return=representation'
        },
        body: JSON.stringify(updateData)
      }
    );

    if (!updateResponse.ok) {
      const err = await updateResponse.text();
      console.error('Failed to update record:', err);
      return res.status(500).json({ error: 'Failed to update record' });
    }

    const updatedRecords = await updateResponse.json();

    // Update document status to 'reviewed' ONLY if ALL records for this document are reviewed
    if (document_id && (is_reviewed === true || is_reviewed === undefined)) {
      try {
        // Check if any sibling records are still un-reviewed
        const siblingResponse = await fetch(
          `${SUPABASE_URL}/rest/v1/records?document_id=eq.${document_id}&is_reviewed=eq.false&id=neq.${id}&select=id`,
          {
            headers: {
              'apikey': SUPABASE_ANON_KEY,
              'Authorization': `Bearer ${SUPABASE_ANON_KEY}`
            }
          }
        );

        let allReviewed = true;
        if (siblingResponse.ok) {
          const unreviewed = await siblingResponse.json();
          allReviewed = unreviewed.length === 0;
        }

        // Only mark document as 'reviewed' if all its records are now reviewed
        const newDocStatus = allReviewed ? 'reviewed' : 'extracted';
        await fetch(`${SUPABASE_URL}/rest/v1/documents?id=eq.${document_id}`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            'apikey': SUPABASE_ANON_KEY,
            'Authorization': `Bearer ${SUPABASE_ANON_KEY}`
          },
          body: JSON.stringify({ status: newDocStatus })
        });
      } catch (e) {
        console.error('Failed to update document status:', e);
      }
    }

    return res.status(200).json({
      success: true,
      record: updatedRecords[0],
      validation_errors: validationErrors
    });

  } catch (error) {
    console.error('Save record error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
};
