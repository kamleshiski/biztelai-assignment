/**
 * supabase-client.js — Supabase Client Initialization
 * 
 * IMPORTANT: The 'documents' bucket must be set to PUBLIC in the Supabase Dashboard
 * for file uploads and public URL access to work correctly.
 * 
 * To configure this:
 * 1. Go to your Supabase Dashboard → Storage
 * 2. Click on the 'documents' bucket
 * 3. Go to bucket settings/policies
 * 4. Set the bucket to "Public" OR create the following storage policies:
 *    - Allow public SELECT (download) access for all files
 *    - Allow authenticated/anon INSERT (upload) access for all files
 *    
 * Example RLS policies for the 'documents' bucket:
 *    - Policy name: "Allow public downloads"
 *      Operation: SELECT
 *      Target roles: public (anon)
 *      Policy: true
 *    
 *    - Policy name: "Allow uploads"
 *      Operation: INSERT  
 *      Target roles: public (anon)
 *      Policy: true
 * 
 * Without these policies, file uploads will return 403 Forbidden errors
 * and public URLs will not be accessible.
 * 
 * NOTE: Only SUPABASE_URL and SUPABASE_ANON_KEY are used in the frontend.
 * These are safe to expose as they are public-facing keys protected by
 * Row Level Security (RLS) policies in Supabase.
 * All sensitive operations (Gemini API calls, data writes) go through
 * Vercel serverless functions which use server-side environment variables.
 */

const SUPABASE_URL = 'https://mqrsogbvbgjwmvveleaf.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im1xcnNvZ2J2Ymdqd212dmVsZWFmIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzkwNDA0NzUsImV4cCI6MjA5NDYxNjQ3NX0.y4Bgb_O6htqiVDsVOabo7V7LhwPS2tKEXjkH-qDg40I';

// Initialize the Supabase client using the CDN-loaded library
let supabaseClient = null;
try {
  const sb = window.supabase;
  supabaseClient = sb.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
} catch (e) {
  console.error('Failed to initialize Supabase client:', e);
}

/**
 * Upload a file to Supabase Storage 'documents' bucket
 * @param {File} file - The file to upload
 * @returns {Object} - { path, publicUrl, error }
 */
async function uploadFileToStorage(file) {
  if (!supabaseClient) throw new Error('Supabase client not initialized');
  const timestamp = Date.now();
  const sanitizedName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const filePath = `${timestamp}_${sanitizedName}`;

  const { data, error } = await supabaseClient.storage
    .from('documents')
    .upload(filePath, file, {
      cacheControl: '3600',
      upsert: false
    });

  if (error) {
    console.error('Storage upload error:', error);
    return { path: null, publicUrl: null, error: error.message };
  }

  // Get the public URL
  const { data: urlData } = supabaseClient.storage
    .from('documents')
    .getPublicUrl(filePath);

  return {
    path: filePath,
    publicUrl: urlData.publicUrl,
    error: null
  };
}

/**
 * Save a document record to the documents table via Supabase REST API
 * @param {string} fileName - Original filename
 * @param {string} fileUrl - Public URL of the uploaded file
 * @returns {Object} - The created document record
 */
async function saveDocumentRecord(fileName, fileUrl) {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/documents`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'apikey': SUPABASE_ANON_KEY,
      'Authorization': `Bearer ${SUPABASE_ANON_KEY}`,
      'Prefer': 'return=representation'
    },
    body: JSON.stringify({
      file_name: fileName,
      file_url: fileUrl,
      status: 'pending'
    })
  });

  if (!response.ok) {
    const err = await response.text();
    throw new Error(`Failed to save document: ${err}`);
  }

  const records = await response.json();
  return records[0];
}

/**
 * Fetch recent documents from the documents table
 * @param {number} limit - Number of documents to fetch
 * @returns {Array} - Array of document records
 */
async function fetchRecentDocuments(limit = 5) {
  const response = await fetch(
    `${SUPABASE_URL}/rest/v1/documents?select=*&order=created_at.desc&limit=${limit}`,
    {
      headers: {
        'apikey': SUPABASE_ANON_KEY,
        'Authorization': `Bearer ${SUPABASE_ANON_KEY}`
      }
    }
  );

  if (!response.ok) return [];
  return await response.json();
}
