# Time Tracker API

Fastify 5 + TypeScript, with Supabase PostgreSQL, Auth, Realtime and private Storage. See [REST contract](CONTRACT.md) and [database guide](supabase/README.md).

## Setup

Requires Node.js ≥22. Pin dependencies with the included npm lockfile.

1. Run `npm ci`.
2. Copy `.env.example` to `.env`. Provide the intended Supabase project URL and **publishable** key. No service-role key is needed. Update `CORS_ORIGINS` for the intended dashboard and Expo web origins.
3. Apply `supabase/migrations/20261217112642_initialize_time_tracker.sql` to a blank, dedicated project using Supabase MCP or the CLI. Do not apply this schema to a project serving another application.
4. Add `timetracker://reset-password` (or the deployed app’s exact scheme configured in `PASSWORD_RESET_REDIRECT`) to Supabase Auth → URL Configuration → Redirect URLs. Enable email/password and configure SMTP for real external users. Supabase’s default SMTP only delivers to authorized project-team addresses; it is not production email delivery. Registration returns no access token if confirmation is enabled. Password recovery depends on both SMTP and redirect configuration.
5. Run `npm run dev`. The API listens on port 4000. Check `curl http://localhost:4000/health`. For the compiled entry point, use `npm run build && npm start`. Point the mobile/dashboard API variables at the same endpoint; physical phones generally need a reachable hostname/LAN IP rather than `localhost`.

## Demo fixtures

On the isolated test project only, set **distinct** `DEMO_EMPLOYEE_PASSWORD` and `DEMO_ADMIN_PASSWORD` (minimum 16 characters; max 72 UTF-8 bytes). Render with:

```sh
umask 077
node --import tsx src/render-seed.ts > /absolute/private/path/time-tracker-seed.sql
```

Use the Supabase SQL interface to apply the rendered artifact and delete it afterward. The renderer emits bcrypt hashes, not plaintext. Never commit the rendered file or place real employee data in this project. Seeded accounts need no email confirmation to sign in. Sign in as `employee1@time-tracker.example` or `manager@time-tracker.example` with the two chosen passwords. All five synthetic employee logins share the chosen local demo employee password. Replaying the fixture does not rotate existing passwords. The fixture has five employees, two prior weeks of shifts and closed work entries, upcoming shifts, multiple review states, insufficient breaks, overtime and late arrivals.

## Design and rules

- API authenticates Bearer JWTs through Supabase and looks up the user's live profile. Reporting and schedule management require both protected application metadata and the current profile role to agree. Supabase RLS enforces the same role for browser subscriptions and direct REST reads. A user cannot self-promote via editable signup fields, and direct table writes are not granted to clients.
- Clock transitions use DB server time and an employee-scoped transaction lock; partial unique indexes guarantee at most one open entry per employee and one ongoing break per entry. Clock-out closes any open break in the same transaction. Overnight active shifts can match across Cairo midnight. Consecutive clock-ins after a closed entry are distinct entries.
- Dates are evaluated in Africa/Cairo. Reports assign overnight work to the date and Monday-based week of clock-in. Overtime counts only beyond the employee's weekly target as work accumulates, not a fixed daily threshold. Reports count work hours only for completed entries; an active late arrival can count immediately. Baseline break rule: 30 minutes total after six net worked hours. Correction requires a note and cannot cut through a recorded break, overlap the employee's other entries, or set future times.
- Avatar uploads use fixed per-user Storage paths and short-lived URLs. CSV exports are private and scoped to the generating supervisor. For production, configure export retention, business break/overtime policy, a durable rate-limit store, and monitor Auth/Storage. Default rate limiting is process-local; configure trusted reverse proxies for accurate client-IP limits.

## Verification

```sh
npm run typecheck
npm run build
npm test
```

These run report/date tests and the real migration against embedded PostgreSQL with local stubs for Supabase Auth/Storage schemas. Fastify tests inject HTTP requests against a controlled transport. Hosted verification is separate and should use the supplied QA smoke command with the synthetic accounts.
