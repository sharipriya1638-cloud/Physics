# Physics Arena — Architecture, Setup & Deployment Guide

## 1. Architecture Overview
- **Web & Installable PWA**: React 19, TypeScript, Tailwind CSS v4, KaTeX (mathematical notation), Chart.js (analytics), HTML5 Canvas simulations, and `vite-plugin-pwa` (Service Worker, Web App Manifest, offline pack caching + queued sync).
- **Cross-Platform Scaffolds**:
  - `/mobile`: React Native + Expo (`app.json`, `eas.json`) for Android APK/AAB and iOS/iPadOS builds, sharing `src/shared/apiClient.ts` and `src/shared/offlineSync.ts`.
  - `/desktop`: Hardened Electron (`electron-builder.yml`) and Tauri v2 (`src-tauri/tauri.conf.json`) wrappers for Windows, macOS, and Linux.
- **Unified Backend (`/api/v1` & `/api`)**: Node.js + Express + TypeScript (`backend/server.ts`, `backend/server/routes.ts`, `backend/server/auth.ts`, `backend/server/supabaseAuth.ts`, `backend/server/docParser.ts`, `backend/server/db.ts`), Supabase PostgreSQL storage via `pg` (`DATABASE_URL`) with canonical schema migration (`supabase/migrations/0001_initial_schema.sql`).
- **Security**: `scrypt` salted password hashing, HMAC-SHA256 Bearer tokens held in memory, rate-limited login, forced first-login password change for DOB initial credentials, optional server-side Supabase Auth verification for Admin (`ADMIN001`), server-side timer & scoring enforcement, and atomic transaction deduplication (`client_submission_id`).

## 2. Environment Variables (`backend/.env`)
Copy `backend/.env.example` to `backend/.env` and configure secrets on the server only (never expose service keys in `VITE_*` variables):
- `SESSION_SECRET`: Signing secret for HMAC Bearer tokens.
- `ADMIN_DEFAULT_PASSCODE`: Fallback admin passcode when Supabase Auth is not configured.
- `DATABASE_URL`: The PostgreSQL connection URI copied from Supabase **Project Settings → Database → Connection string**. Keep it server-side.
- `DATABASE_SSL` (optional): Remote database connections use SSL by default. Set to `false` only for local, non-SSL PostgreSQL.
- `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `ADMIN_SUPABASE_EMAIL` (optional): Enables server-side Supabase Auth verification for `ADMIN001`.
- `SUPABASE_SERVICE_ROLE_KEY`, `MYSQL_URL` (optional): Server-only infrastructure credentials.

### Supabase connection troubleshooting

- **`Invalid URL`**: `DATABASE_URL` must be the full PostgreSQL URI, including the `postgresql://` scheme, username, host, port, and database name. Copy the URI from Supabase rather than using the project API URL or a URI template. Remove placeholder brackets and surrounding quotes.
- **`password authentication failed`**: In Supabase, reset or verify the database password, then replace the password in `DATABASE_URL`. If using a pooler, use the complete pooler URI and its supplied username; pooler usernames may include the project reference. If the password contains reserved URI characters (such as `@`, `:`, `/`, `#`, or `%`), percent-encode them before putting it in the URI. Do not paste the connection URI or password into logs, issues, or chat.
- The generated 32-byte hex value from `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` can be used as `SESSION_SECRET`; it is not the Supabase database password.
- Once the connection is corrected, rerun `npm run db:push-supabase`, then `npm run dev`. The migration script connects before applying the schema, so the authentication failure shown before step 2 means no migration was applied by that attempt.

## 3. Sample Accounts
- **Student (Already Onboarded)**: `BU24PHY002` / `Physics@2026` (DOB: `2006-08-21`, demo seed only)
- **Student (First-Login Forced Password Change)**: `BU24PHY001` / `2006-04-15`
- **Faculty**: `FAC001` / `Faculty@2026`
- **Admin**: `ADMIN001` (demo seed only; an empty database requires the one-time setup passcode `ADMIN_DEFAULT_PASSCODE` and creates a new admin password)

## 4. Localhost Execution
From the repository root, create `backend/.env` from the backend template, then edit
it and replace the `DATABASE_URL` template with the real PostgreSQL connection URI
from your Supabase project's **Project Settings → Database → Connection string**.
Keep the URI private; do not commit it or put it in a frontend environment file.

```powershell
if (-not (Test-Path backend\.env)) {
  Copy-Item backend\.env.example backend\.env
} else {
  Write-Output 'backend\.env already exists; edit it in place and preserve its other settings.'
}
npm install
npm run dev
```

Before starting the server for the first time, apply
`supabase/migrations/0001_initial_schema.sql` in the Supabase SQL Editor, or set
`AUTO_RUN_MIGRATIONS=true` in `backend/.env`.
Open `http://localhost:3000`.

The server seeds demonstration users and content when the database has no academic years. After an intentional full reset, `backend/data/.seed-disabled` keeps that database empty; remove the marker only if you want demo data seeded again. New videos are saved as drafts and remain hidden from students until an admin publishes them.

## 5. Production Build & Automated Testing
```bash
npm run build
npm start
npx --yes tsx --test src/shared/physicsRules.test.ts
npm run lint
```

See `/docs/API_DOCUMENTATION.md` and `/docs/PLATFORM_BUILD_GUIDE.md` for `/api/v1` contracts and native packaging instructions.
