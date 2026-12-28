# PHYSICS ARENA — Unified `/api/v1` REST API Documentation

All clients (Web, Installable PWA, Mobile, and Desktop) connect to the same centralized backend under `/api/v1/*` (with `/api/*` mounted identically for backward compatibility).

## 1. Authentication & Security Model

- **Role Resolution**: Roles (`student`, `faculty`, `admin`) are resolved strictly from server-side database records. Any role supplied by a client payload is ignored.
- **Bearer Tokens**: `POST /api/v1/auth/login` returns `{ token, user }`. Clients pass `Authorization: Bearer <token>` and optional `X-Client-Platform: web | pwa | android | ios | windows | macos | linux`.
- **Student Onboarding**: Student User IDs (`BU*`) authenticate initially using their registered Date of Birth (`YYYY-MM-DD`). First login sets `mustChangePassword: true` and requires calling `POST /api/v1/auth/change-password`.
- **Admin Supabase Auth Mapping**:
  - When `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `ADMIN_SUPABASE_EMAIL` are configured on the server, Admin login maps `ADMIN001` to `ADMIN_SUPABASE_EMAIL` and verifies credentials against `${SUPABASE_URL}/auth/v1/token?grant_type=password`.
  - When Supabase env vars are omitted in local/preview environments, the server falls back to `ADMIN_DEFAULT_PASSCODE` / hashed local admin credentials.
  - Supabase keys and admin mapping emails never leave the server.

## 2. Core Endpoints (`/api/v1/*`)

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/meta/platforms` | Public | Platform metadata, scoring rules (`+50` correct, `+10` wrong, `0` unanswered), timezone (`Asia/Kolkata`). |
| `GET` | `/api/v1/docs` | Public | OpenAPI-style endpoint index. |
| `POST` | `/api/v1/auth/login` | Public | Universal login (`{ userCode, password }`). |
| `POST` | `/api/v1/auth/change-password` | Bearer | Updates initial or current password (`{ newPassword }`). |
| `POST` | `/api/v1/auth/reset-password` | Public | Resets student password using `userCode`, `registerNumber`, and `dob`. |
| `GET` | `/api/v1/auth/me` | Bearer | Returns the authenticated user profile. |
| `GET` | `/api/v1/academics/overview` | Bearer | Academic years, visible Physics units (admins also receive hidden units), and challenge timer/count settings. |
| `GET` | `/api/v1/student/dashboard` | Bearer | Student profile, points, coin balance, streaks (`Asia/Kolkata`), daily challenges, leaderboards, videos, announcements. |
| `POST` | `/api/v1/challenges/start` | Bearer | Starts a server-tracked challenge session (`10 | 15 | 20 | 25 | 50` questions, `10s–50s` per question). |
| `POST` | `/api/v1/challenges/start-daily` | Bearer | Starts one of the 4 Daily Challenges (`question`, `equation`, `numerical`, `five_quiz`). |
| `POST` | `/api/v1/challenges/:sessionId/hint` | Bearer | Purchases a Numerical Challenge formula hint for 50 coins per question; repeat requests for the same question do not charge again. Formula Challenge hints are free. |
| `POST` | `/api/v1/challenges/:sessionId/submit` | Bearer | Validates elapsed time, grades answers, and awards 10 coins per correct answer in eligible challenges transactionally. |
| `GET` | `/api/v1/offline/pack` | Bearer | Downloads published practice questions & unit study materials for offline play. |
| `POST` | `/api/v1/sync/offline-challenges` | Bearer | Idempotent batch sync for offline attempts using `clientSubmissionId`. |
| `GET` | `/api/v1/leaderboards` | Bearer | College, academic year, unit, weekly, and monthly rankings. |
| `GET` | `/api/v1/reports/data` | Bearer | Filterable challenge history & analytics (`student` scoped to self; `faculty`/`admin` department-scoped). |
| `GET` | `/api/v1/reports/export` | Bearer | Downloads filtered CSV reports. |
| `GET` | `/api/v1/faculty/overview` | Faculty/Admin | Question bank, document import logs, student analytics. |
| `GET` | `/api/v1/admin/overview` | Admin | Full academic, user, question approval, video, announcement, and audit control. |
| `GET` | `/api/v1/admin/project-sync` | Admin | Local branch/remotes, synchronization status, recent commit/file history, and recent administrator activity. Remote URLs and credentials are never returned. |
| `POST` | `/api/v1/admin/project-sync/refresh` | Admin | Fetches each configured remote's `main` branch without modifying the working tree and refreshes the project activity summary. |
| `POST` | `/api/v1/admin/project-sync/pull` | Admin | Fast-forward-only pull from `{ remote }` to local `main`; refuses dirty trees, non-main branches, and diverged history. |
| `POST` | `/api/v1/admin/project-sync/push` | Admin | Pushes already-committed changes from a clean local `main` to `{ remote }`; force-push is disabled. |
| `POST` | `/api/v1/admin/units` | Admin | Creates a Physics unit in an academic year. |
| `PUT` | `/api/v1/admin/units/:id` | Admin | Updates a unit name, academic year, description, syllabus, and materials. |
| `PATCH` | `/api/v1/admin/units/:id/visibility` | Admin | Hides or restores a unit (`{ isHidden }`). |
| `DELETE` | `/api/v1/admin/units/:id` | Admin | Permanently deletes a unit and its dependent content. |

## 3. Offline Pack & Idempotent Sync Contract

### `GET /api/v1/offline/pack`
Returns `{ downloadedAt, userCode, years, units, questions }` scoped to published records so clients can render unit notes and grade offline practice attempts locally with a **Pending Sync** indicator.

### `POST /api/v1/sync/offline-challenges`
Request body:
```json
{
  "platform": "pwa",
  "submissions": [
    {
      "clientSubmissionId": "offline-1734200000-ab12cd",
      "academicYearId": 1,
      "unitId": 2,
      "category": "physics_quiz",
      "difficulty": "mixed",
      "timerSeconds": 15,
      "timeTakenSeconds": 42,
      "answers": [
        { "questionId": 12, "selectedAnswer": "Newton", "timeSpentSeconds": 4 }
      ]
    }
  ]
}
```

Response:
```json
{
  "ok": true,
  "synced": [
    { "clientSubmissionId": "offline-1734200000-ab12cd", "sessionId": 41, "pointsAwarded": 60 }
  ],
  "skippedDuplicates": []
}
```
Server enforcement:
- Answers are always re-graded against published `questions` rows on the server (never trusting client-calculated points).
- Student dashboards only include published study materials, questions, and videos; newly added videos stay in draft until an administrator publishes them.
- Unique constraint on `(user_id, client_submission_id)` guarantees retries never award duplicate points.

### Project Git synchronization

The Admin Portal reads commit authors, messages, timestamps, and changed paths from local Git history, and team activity from the existing `audit_logs` table. Synchronization fetches only update remote-tracking refs; pulls require a clean working tree and use `git merge --ff-only`. Diverged branches and uncommitted changes must be handled in VS Code. The portal does not stage files or create commits. Push uses the machine's configured Git credential manager and never returns remote URLs or credentials to clients.
