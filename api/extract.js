/**
 * /api/extract.js — Vercel Serverless Function
 * 
 * POST handler: Receives { document_id, file_url }
 * 1. Fetches the image from Supabase Storage
 * 2. Converts to base64
 * 3. Sends to Gemini 1.5 Flash for OCR extraction
 * 4. Validates extracted data
 * 5. Saves record to Supabase records table
 * 6. Updates document status
 */

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY;

const EXTRACTION_PROMPT = `You are an OCR and data extraction system for manufacturing operational documents. This document may contain MULTIPLE rows or entries. Extract ALL rows/records from this document image. CRITICAL: You MUST return the records in the EXACT same order as they appear in the document, from TOP to BOTTOM. The first row at the top of the document must be the first element in the records array, the second row must be the second element, and so on. Do NOT reverse the order. Return ONLY a valid JSON object with no markdown, no backticks, no explanation. Use this exact structure: { "records": [ { "date": "extracted date or null", "shift": "A or B or C or null", "employee_number": "extracted value or null", "operation_code": "extracted value or null", "machine_number": "extracted value or null", "work_order_number": "extracted value or null", "quantity_produced": "extracted numeric value or null", "time_taken": "extracted value or null", "confidence_scores": { "date": 0.0, "shift": 0.0, "employee_number": 0.0, "operation_code": 0.0, "machine_number": 0.0, "work_order_number": 0.0, "quantity_produced": 0.0, "time_taken": 0.0 } } ], "notes": "any observations about document quality or unclear fields" } IMPORTANT: If the document has multiple rows, include each row as a separate object in the records array, maintaining TOP-to-BOTTOM order from the document. Even if there is only one row, still wrap it in the records array. Confidence scores must be between 0.0 and 1.0. Use 0.9-1.0 for clearly visible fields, 0.5-0.8 for partially visible or uncertain fields, 0.1-0.4 for guessed or very unclear fields, 0.0 for fields not found.`;

module.exports = async function handler(req, res) {
  // Only allow POST
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { document_id, file_url } = req.body;

  if (!document_id || !file_url) {
    return res.status(400).json({ error: 'Missing document_id or file_url' });
  }

  try {
    // 1. Fetch the image from Supabase Storage
    const imageResponse = await fetch(file_url);
    if (!imageResponse.ok) {
      await updateDocumentStatus(document_id, 'failed');
      return res.status(400).json({ error: 'Failed to fetch image from storage' });
    }

    const imageBuffer = await imageResponse.arrayBuffer();
    const base64Image = Buffer.from(imageBuffer).toString('base64');

    // Determine MIME type from URL
    const mimeType = getMimeType(file_url);

    // 2. Call Gemini API
    const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${GEMINI_API_KEY}`;

    // DEBUG: Log API details
    console.log('--- GEMINI DEBUG ---');
    console.log('GEMINI_API_KEY loaded:', GEMINI_API_KEY ? `${GEMINI_API_KEY.substring(0, 10)}...` : 'NOT SET');
    console.log('Gemini URL:', geminiUrl.replace(GEMINI_API_KEY, 'REDACTED'));
    console.log('Image MIME type:', mimeType);
    console.log('Base64 size:', base64Image.length, 'chars');

    const geminiPayload = {
      contents: [
        {
          parts: [
            { text: EXTRACTION_PROMPT },
            {
              inline_data: {
                mime_type: mimeType,
                data: base64Image
              }
            }
          ]
        }
      ],
      generationConfig: {
        temperature: 0.1,
        maxOutputTokens: 8192
      }
    };

    const geminiResponse = await fetch(geminiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(geminiPayload)
    });

    // DEBUG: Log response status
    console.log('Gemini response status:', geminiResponse.status, geminiResponse.statusText);

    // Handle non-OK responses with full error details
    if (!geminiResponse.ok) {
      const errorText = await geminiResponse.text();
      console.error('Gemini API error body:', errorText);

      let errorMessage;
      try {
        const errorJson = JSON.parse(errorText);
        errorMessage = errorJson.error?.message || errorText;
      } catch {
        errorMessage = errorText;
      }

      await updateDocumentStatus(document_id, 'failed');
      return res.status(geminiResponse.status).json({
        error: `Gemini API error (${geminiResponse.status}): ${errorMessage}`
      });
    }

    const geminiData = await geminiResponse.json();

    // 3. Parse the response
    let extractedText = geminiData.candidates?.[0]?.content?.parts?.[0]?.text || '';

    // Clean potential markdown wrapping
    extractedText = extractedText.replace(/```json\s*/g, '').replace(/```\s*/g, '').trim();

    let extractedData;
    try {
      extractedData = JSON.parse(extractedText);
    } catch (parseError) {
      console.error('Failed to parse Gemini response:', extractedText);
      await updateDocumentStatus(document_id, 'failed');
      return res.status(500).json({ error: 'AI returned invalid data format. Please retry.' });
    }

    // 4. Normalize to array of records
    // Handle both new format { records: [...] } and legacy single-object format
    let recordsArray = [];
    if (extractedData.records && Array.isArray(extractedData.records)) {
      recordsArray = extractedData.records;
    } else if (Array.isArray(extractedData)) {
      recordsArray = extractedData;
    } else {
      // Single record object (legacy format)
      recordsArray = [extractedData];
    }

    const globalNotes = extractedData.notes || '';
    console.log(`Extracted ${recordsArray.length} record(s) from document`);

    // 5. Validate and save each record
    const allSavedRecords = [];
    let totalValidationErrors = 0;

    for (let i = 0; i < recordsArray.length; i++) {
      const row = recordsArray[i];

      // Run validation on this individual record
      const validationErrors = await validateExtraction(row);
      totalValidationErrors += validationErrors.length;

      const record = {
        document_id: document_id,
        date: row.date || null,
        shift: row.shift || null,
        employee_number: row.employee_number || null,
        operation_code: row.operation_code || null,
        machine_number: row.machine_number || null,
        work_order_number: row.work_order_number || null,
        quantity_produced: row.quantity_produced || null,
        time_taken: row.time_taken || null,
        confidence_scores: row.confidence_scores || {},
        validation_errors: validationErrors,
        is_reviewed: false,
        raw_extraction: { ...row, notes: globalNotes, row_index: i + 1, total_rows: recordsArray.length }
      };

      const saveResponse = await fetch(`${SUPABASE_URL}/rest/v1/records`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'apikey': SUPABASE_ANON_KEY,
          'Authorization': `Bearer ${SUPABASE_ANON_KEY}`,
          'Prefer': 'return=representation'
        },
        body: JSON.stringify(record)
      });

      if (!saveResponse.ok) {
        const saveError = await saveResponse.text();
        console.error(`Failed to save record ${i + 1}:`, saveError);
        continue; // Continue saving other records even if one fails
      }

      const saved = await saveResponse.json();
      allSavedRecords.push(saved[0]);
    }

    if (allSavedRecords.length === 0) {
      await updateDocumentStatus(document_id, 'failed');
      return res.status(500).json({ error: 'Failed to save any extracted records' });
    }

    // 6. Update document status to 'extracted'
    await updateDocumentStatus(document_id, 'extracted');

    return res.status(200).json({
      success: true,
      records: allSavedRecords,
      record_count: allSavedRecords.length,
      total_validation_errors: totalValidationErrors
    });

  } catch (error) {
    console.error('Extraction error:', error);
    await updateDocumentStatus(document_id, 'failed');
    return res.status(500).json({ error: 'Internal server error during extraction' });
  }
};

/**
 * Validate extracted data against business rules
 */
async function validateExtraction(data) {
  const errors = [];

  // Mandatory fields check
  const mandatoryFields = ['date', 'shift', 'work_order_number', 'quantity_produced'];
  for (const field of mandatoryFields) {
    if (!data[field] || data[field] === 'null') {
      errors.push({ field, error: `Missing mandatory field: ${field.replace(/_/g, ' ')}` });
    }
  }

  // Shift must be A, B, or C
  if (data.shift && !['A', 'B', 'C'].includes(data.shift.toUpperCase())) {
    errors.push({ field: 'shift', error: 'Invalid shift value. Must be A, B, or C' });
  }

  // Quantity produced must be a positive number
  if (data.quantity_produced) {
    const qty = parseFloat(data.quantity_produced);
    if (isNaN(qty) || qty <= 0) {
      errors.push({ field: 'quantity_produced', error: 'Quantity produced must be a positive number' });
    }
  }

  // Machine number must be alphanumeric only
  if (data.machine_number && !/^[a-zA-Z0-9\-]+$/.test(data.machine_number)) {
    errors.push({ field: 'machine_number', error: 'Machine number must be alphanumeric only' });
  }

  // Duplicate work order check
  if (data.work_order_number) {
    try {
      const checkResponse = await fetch(
        `${SUPABASE_URL}/rest/v1/records?work_order_number=eq.${encodeURIComponent(data.work_order_number)}&select=id`,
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
          errors.push({ field: 'work_order_number', error: 'Duplicate work order number found in existing records' });
        }
      }
    } catch (e) {
      console.error('Duplicate check failed:', e);
    }
  }

  return errors;
}

/**
 * Update document status in Supabase
 */
async function updateDocumentStatus(documentId, status) {
  try {
    await fetch(`${SUPABASE_URL}/rest/v1/documents?id=eq.${documentId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'apikey': SUPABASE_ANON_KEY,
        'Authorization': `Bearer ${SUPABASE_ANON_KEY}`
      },
      body: JSON.stringify({ status })
    });
  } catch (e) {
    console.error('Failed to update document status:', e);
  }
}

/**
 * Determine MIME type from file URL
 */
function getMimeType(url) {
  const lower = url.toLowerCase();
  if (lower.includes('.png')) return 'image/png';
  if (lower.includes('.webp')) return 'image/webp';
  if (lower.includes('.pdf')) return 'application/pdf';
  return 'image/jpeg'; // default
}
