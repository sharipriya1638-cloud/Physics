<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://ai.google.dev/static/site-assets/images/share-ais-513315318.png" />
</div>

# Run and deploy your AI Studio app

This contains everything you need to run your app locally.

View your app in AI Studio: https://ai.studio/apps/2298be4f-9ea3-4042-9775-8bbb660f4b12

## Run Locally

**Prerequisites:**  Node.js


1. Install dependencies:
   `npm install`
2. Set the `GEMINI_API_KEY` in [.env.local](.env.local) to your Gemini API key
3. Run the app:
   `npm run dev`

## Administrator AI Center

The AI Center is available from the Admin Console. To enable its assistant, question
generation, document analysis, performance analysis, recommendations, and report
summaries, add an OpenAI API key to `backend/.env` and restart the server:

```env
OPENAI_API_KEY=your-server-side-api-key
OPENAI_MODEL=gpt-6.2-sol
```

Never add the API key to frontend environment variables or commit it to source
control. Optional `OPENAI_INPUT_USD_PER_1M` and `OPENAI_OUTPUT_USD_PER_1M`
settings enable estimated usage costs; token counts are tracked without them.
Generated questions and student recommendations remain pending until an
administrator reviews them. Analytics are calculated from the existing
Supabase PostgreSQL records, and unavailable semester/faculty fields are
reported as data limitations.

## Supabase PostgreSQL Migration

1. Run [supabase/migrations/0001_initial_schema.sql](supabase/migrations/0001_initial_schema.sql) in the Supabase SQL Editor.
2. (Optional) To migrate existing local SQLite data, run `npm run db:export-sqlite` and execute the generated `backend/data/supabase_data_migration.sql` in the Supabase SQL Editor.
3. Set `DATABASE_URL` (from Supabase **Project Settings → Database → Connection string**) in `backend/.env` or your host's environment variables.
4. Start the app with `npm run dev` or `npm start`.
