# OrderKing Time Tracker

Timekeeping for employees and one review workspace for managers. Clock in on the Expo app, record a break, and clock out. The same entry appears in the manager's dashboard for correction or approval, then feeds weekly reports and CSV exports.

| Surface                 | What you can do                                                                                                                                                                   |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Employee app**        | Register, sign in, request a password reset, compare planned and actual time, clock in/out, track breaks, check upcoming shifts, and review hours, overtime, and approval status. |
| **Manager dashboard**   | See who is clocked in, filter the team’s history, correct an entry with a note, approve it, plan shifts, and report hours, overtime, and late arrivals by day, week, or month.    |
| **Shared API and data** | Authenticate both roles, record time on the server, enforce employee ownership and manager permissions, and store avatars and exports privately.                                  |

## Architecture

```mermaid
flowchart LR
  M["Expo / React Native<br/>Employee app"] -->|"REST • bearer access token"| API["Fastify / TypeScript<br/>validation and authorization"]
  D["React / Vite / Tailwind<br/>Manager dashboard"] -->|"REST • bearer access token"| API
  API --> AUTH["Supabase Auth"]
  API -->|"User-scoped reads • transactional RPCs"| DB["PostgreSQL<br/>RLS and clock rules"]
  API --> ST["Private Storage<br/>avatars and CSV exports"]
  DB -. "Scoped Realtime attendance events" .-> D
```

**Technical decision:** clock and break transitions are PostgreSQL transactions, not separate client requests to modify rows. An employee-scoped lock and partial unique indexes protect against two clock-ins or two open breaks on simultaneous taps. The client displays a running timer, but the database decides when work starts and ends.

## Quick start

**Requirements:** Node.js 24 LTS, npm, and access to the intended Supabase test project. Install Xcode or Android Studio only if you want a native simulator/emulator. The Expo web preview works in a browser.

1. **Set up Supabase.** For the existing review environment, use **OrderKing → Time_Tracker_Task** and the configuration supplied privately. The schema and demo fixtures are already there. Do not rerun them against an existing project blindly. For a fresh dedicated instance, follow the [migration and fixture setup](backend/README.md).
2. **Install dependencies and prepare local configuration.** From this repository root:

   ```sh
   (cd backend && npm ci && cp -n .env.example .env)
   (cd dashboard && npm ci && cp -n .env.example .env.local)
   (cd mobile && npm ci && cp -n .env.example .env.local)
   ```

3. **Set the environment values:**

   | File                   | Values                                                                                                                                                                                                                     |
   | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | `backend/.env`         | Set `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` for the test project. The default is `PORT=4000`. Times are evaluated in Africa/Cairo. Add any non-default web origins to `CORS_ORIGINS`.                                |
   | `dashboard/.env.local` | Set `VITE_API_URL=http://localhost:4000`. For Realtime, also set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` to the same project.                                                                              |
   | `mobile/.env.local`    | Set `EXPO_PUBLIC_API_URL=http://localhost:4000` for web or iOS simulator, `http://10.0.2.2:4000` for Android emulator, or an address reachable from a physical device. Keep `EXPO_PUBLIC_BUSINESS_TIME_ZONE=Africa/Cairo`. |

4. **Start each service in its own terminal:**

   ```sh
   cd backend && npm run dev                         # http://localhost:4000/health
   cd dashboard && npm run dev -- --port 5173       # http://localhost:5173
   cd mobile && npm run web                        # Expo web preview
   ```

   Run `npm run ios` or `npm run android` from `mobile/` for the corresponding native target. Use a native development build to verify device permissions and delivery of local reminders. See the [mobile setup guide](mobile/README.md).

5. **Try the connected workflow.** Sign into the mobile app as the synthetic employee and into the dashboard as the synthetic manager. Start and end a break inside a completed clock session, open that employee’s entry on the dashboard, then correct or approve it and download a weekly CSV. The synthetic test accounts are listed below. No application needs a Supabase service-role key.

## Demo accounts

| Role                | Email                            |
| ------------------- | -------------------------------- |
| Employee (mobile)   | `employee1@time-tracker.example` |
| Manager (dashboard) | `manager@time-tracker.example`   |

Passwords are provided separately in the private reviewer handoff. For a new test project, [seed your own synthetic accounts](backend/README.md#demo-fixtures) instead.

## Security and time rules

- Employees can read their own data. Supervisor routes require a trusted Supabase JWT app role **and** a matching live profile role; RLS applies the same visibility rules to database reads and Realtime. Clock and review writes go through scoped functions with server-side ownership checks.
- Planned and actual time use **Africa/Cairo**. Overnight work counts toward the Cairo start date and Monday-based week. Worked time excludes breaks; overtime is work beyond the employee’s weekly target. The sample break policy is **30 minutes after six hours worked**, not legal or payroll advice.
- Managers must provide a correction note. They can close an open entry and adjust the end of an unfinished or automatically closed break, but cannot truncate a manually ended break or overlap another entry. Corrections retain the manager ID and remain distinct from approval. CSV exports and avatars stay private.
- Native sessions use Expo SecureStore; the mobile web preview holds its session in memory. Password reset requires a verified email recovery code, not a signed-in access token. The feature is disabled by default until email delivery and the recovery template are configured. See the [backend setup](backend/README.md#setup).

## Verification

```sh
npm ci && npm run format:check
(cd backend && npm run typecheck && npm run build && npm test)
(cd mobile && npm run typecheck && npm test && npm run export:web)
(cd dashboard && npm run build && npx playwright install chromium && npm test)
```

Initial hosted checks covered role enforcement, clock and break transitions, corrections and approval, shifts, avatar access, and a stored CSV export. The audit fixes were tested with embedded PostgreSQL, HTTP and Chromium fixtures, and Expo web/iOS builds. The migration was verified on the dedicated hosted project. Physical-device behavior, password-email receipt, and automatic updates across two live Realtime clients were not verified. See the [verification log](docs/VERIFICATION.md) and [acceptance checklist](docs/ACCEPTANCE.md).

The [two-role smoke script](scripts/smoke.mjs) defaults to read-only checks after sign-in. Keep `SMOKE_API_URL`, `SMOKE_EMPLOYEE_EMAIL`, `SMOKE_EMPLOYEE_PASSWORD`, `SMOKE_ADMIN_EMAIL`, and `SMOKE_ADMIN_PASSWORD` in the shell or an ignored local env file. Enable `SMOKE_MUTATE=1` only with dedicated synthetic accounts in the test environment.

## Demo recordings

- [Connected app walkthrough (English MP4, 4:30)](https://drive.google.com/file/d/19a2Z2Fr3gq3ljUohHhErEvJSjWkI15ez/view?usp=drivesdk): employee clock-in, break, and clock-out; manager approval of the same entry; weekly report and transactional timekeeping code.
- [Dashboard strength showcase (English MP4, 2:30)](https://drive.google.com/file/d/1mMGk0Q8LAjQSP7Gah_VFgVNdAeVWoV33/view?usp=drivesdk): live shift creation and editing, attendance report grouping, CSV download, and the shared report code.

Both recordings use synthetic data and English voice-over. The walkthrough shows the Expo web preview, not a native iPhone installation.

## Repository guide

| Path                                         | Contents                                                                        |
| -------------------------------------------- | ------------------------------------------------------------------------------- |
| [`mobile/`](mobile/README.md)                | Expo client, native session handling, clock/shifts/history/profile              |
| [`backend/`](backend/README.md)              | Fastify app, environment setup, Supabase migration/seed, API and database tests |
| [`dashboard/`](dashboard/README.md)          | React admin workspace and Playwright tests                                      |
| [`backend/CONTRACT.md`](backend/CONTRACT.md) | REST endpoints, filters, response shapes, and error contract                    |
| [`docs/`](docs/ACCEPTANCE.md)                | Acceptance checklist and verification scope                                     |
