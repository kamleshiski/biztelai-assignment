# DocuFlow AI — Manufacturing Document Digitizer

A B2B web application that digitizes handwritten manufacturing documents using AI-powered OCR. Upload scanned production logs, and the system automatically extracts structured data (work orders, shift info, quantities) using Google Gemini 1.5 Flash, validates it against business rules, and provides a review interface for human verification.

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Frontend | HTML, CSS, Vanilla JavaScript (no frameworks) |
| Backend | Vercel Serverless Functions (Node.js) |
| Database | Supabase (PostgreSQL) |
| File Storage | Supabase Storage (public bucket) |
| AI/OCR | Google Gemini 2.5 Flash (REST API) |
| Charts | Chart.js (CDN) |
| Deployment | Vercel |

## Setup Instructions

### Prerequisites
- A Supabase project with the `documents` and `records` tables already created
- A Google Cloud project with the Gemini API enabled
- A Vercel account for deployment
- Node.js installed locally (for Vercel CLI)

### 1. Clone the Repository
```bash
git clone <your-repo-url>
cd biztelai-assignment
```

### 2. Set Environment Variables
Copy the example env file and fill in your values:
```bash
cp .env.example .env
```

Edit `.env` with your credentials:
```
GEMINI_API_KEY=your_gemini_api_key
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_ANON_KEY=your_supabase_anon_key
```

### 3. Configure Supabase Storage
1. Go to **Supabase Dashboard → Storage**
2. Create a bucket called `documents` (if not already created)
3. Set the bucket to **Public**
4. Add these storage policies:
   - **Allow public downloads**: SELECT, target role `anon`, policy `true`
   - **Allow uploads**: INSERT, target role `anon`, policy `true`

### 4. Update Frontend Config
Open `supabase-client.js` and verify the `SUPABASE_URL` and `SUPABASE_ANON_KEY` constants match your project.

### 5. Run Locally
Install the Vercel CLI and run the development server:
```bash
npm i -g vercel
vercel dev
```
The app will be available at `http://localhost:3000`.

### 6. Deploy to Vercel
```bash
vercel --prod
```
Make sure to set the environment variables (`GEMINI_API_KEY`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`) in your Vercel project settings under **Settings → Environment Variables**.

## Architecture Overview

```
┌─────────────────────────────────────────────────────┐
│                    Browser (SPA)                     │
│  ┌──────────┬──────────┬───────────┬──────────────┐  │
│  │ Upload   │ Review   │ Dashboard │   History     │  │
│  └────┬─────┴────┬─────┴─────┬─────┴──────┬───────┘  │
└───────┼──────────┼───────────┼────────────┼──────────┘
        │          │           │            │
        ▼          ▼           ▼            ▼
┌───────────────────────────────────────────────────────┐
│              Vercel Serverless Functions               │
│  /api/extract.js    → Gemini OCR + validation + save  │
│  /api/save-record.js → Update record + mark reviewed  │
│  /api/get-records.js → Fetch records with filters     │
│  /api/get-dashboard.js → Aggregate analytics          │
└───────────┬──────────────────────┬────────────────────┘
            │                      │
            ▼                      ▼
   ┌─────────────────┐    ┌────────────────┐
   │ Supabase DB      │    │ Google Gemini   │
   │ (PostgreSQL)     │    │ 2.5 Flash API   │
   │ - documents      │    └────────────────┘
   │ - records         │
   └─────────────────┘
            │
   ┌─────────────────┐
   │ Supabase Storage │
   │ (documents bucket)│
   └─────────────────┘
```

### Data Flow: Upload → Extract → Review

1. **Upload**: User drops/selects a file → file uploaded to Supabase Storage → document record saved with status `pending`
2. **Extract**: Frontend calls `/api/extract` with document ID and file URL → serverless function fetches image, converts to base64, sends to Gemini → parses JSON response → validates against business rules → saves record to `records` table → updates document status to `extracted`
3. **Review**: User opens Review tab → sees all extracted records → clicks to view details → edits fields if needed → saves changes → record marked as `is_reviewed: true` → document status updated to `reviewed`

## Assumptions & Tradeoffs

- **No authentication**: This prototype does not include user authentication. In production, you'd add Supabase Auth and RLS policies.
- **Public storage bucket**: The documents bucket is public for simplicity. In production, use signed URLs.
- **No build step**: Pure HTML/CSS/JS frontend loaded from CDN. No bundling, minification, or tree-shaking.
- **Client-side Supabase keys**: Only the anon key is exposed (safe with RLS). All sensitive operations go through serverless functions.
- **Gemini rate limits**: The app handles 429 errors gracefully but doesn't implement automatic retry/backoff.
- **Single-document extraction**: Each upload processes one document at a time. Batch processing would be a future enhancement.
- **Validation is re-run on save**: When a user saves edits, validation rules are re-applied to ensure data integrity.
