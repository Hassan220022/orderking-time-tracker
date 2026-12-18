# Time Tracker API

Fastify 5 + TypeScript, with Supabase PostgreSQL, Auth, Realtime and private Storage. See [REST contract](CONTRACT.md) and [database guide](supabase/README.md).

## Setup

Use Node.js 24 LTS and the included npm lockfile.

1. Run `npm ci`.
2. Copy `.env.example` to `.env`. Provide the intended Supabase project URL and **publishable** key. No service-role key is needed. Update `CORS_ORIGINS` for the intended dashboard and Expo web origins.
3. Apply the files in `supabase/migrations/` in order to a blank, dedicated project using the Supabase CLI. For an existing Time Tracker installation, apply only pending migrations. Do not apply this schema to a project serving another application.
4. Enable email/password in Supabase Auth. Registration never auto-signs in; confirm the email if required and then sign in. To enable password recovery, configure and verify SMTP and set the Supabase Recovery Email Template to display `{{ .Token }}`. With that email flow verified, set `PASSWORD_RESET_ENABLED=true`. The reset endpoint requires that recovery code and does not accept a regular session as proof.
5. Run `npm run dev`. The API listens on port 4000. Check `curl http://localhost:4000/health`. For the compiled entry point, use `npm run build && npm start`. Point the mobile/dashboard API variables at the same endpoint; physical phones generally need a reachable hostname/LAN IP rather than `localhost`.

## Demo fixtures

On the isolated test project only, set **distinct** `DEMO_EMPLOYEE_PASSWORD` and `DEMO_ADMIN_PASSWORD` (minimum 16 characters; max 72 UTF-8 bytes). Render with:

```sh
umask 077
node --import tsx src/render-seed.ts > /absolute/private/path/time-tracker-seed.sql
```

Use the Supabase SQL interface to apply the rendered artifact and delete it afterward. The renderer emits bcrypt hashes, not plaintext. Never commit the rendered file or place real employee data in this project. Seeded accounts need no email confirmation to sign in. Sign in as `employee1@time-tracker.example` or `manager@time-tracker.example` with the two chosen passwords. All five demo employee logins share the chosen local demo employee password. Replaying the fixture does not rotate existing passwords. The fixture has five employees, two prior weeks of shifts and closed work entries, upcoming shifts, multiple review states, insufficient breaks, overtime and late arrivals.

## Design and rules

- API authenticates Bearer JWTs through Supabase and looks up the user's live profile. Reporting and schedule management require both protected application metadata and the current profile role to agree. Supabase RLS enforces the same role for browser subscriptions and direct REST reads. A user cannot self-promote via editable signup fields, and direct table writes are not granted to clients.
- Clock transitions use database time and an employee-scoped transaction lock; partial unique indexes allow at most one open entry per employee and one ongoing break per entry. Clock-out closes any open break in the same transaction. Clock-in can match an active or upcoming shift up to 60 minutes early, across Cairo midnight. A previously linked shift cannot be reused. New planner edits cannot create overlapping active shifts, and the scheduled start used to compute lateness is saved with the original punch.
- Dates are evaluated in Africa/Cairo. Reports assign overnight work to the date and Monday-based week of clock-in. Overtime counts only beyond the employee's weekly target as work accumulates, not a fixed daily threshold. Reports count work hours only for completed entries; an active late arrival can count immediately. Baseline break rule: 30 minutes total after six net worked hours. Correction requires a note and cannot cut through a recorded break, overlap the employee's other entries, or set future times.
- Avatar uploads use fixed per-user Storage paths and short-lived URLs. CSV exports are private and scoped to the generating supervisor. The server replaces that supervisor’s stored latest CSV rather than accumulating new stored files for each export. The browser still downloads a date-specific filename. For production, review retention of any legacy exports, configure business break/overtime policy and a durable rate-limit store, and monitor Auth/Storage. Default rate limiting is process-local. Behind an approved reverse proxy, set `TRUSTED_PROXY_IPS` to the exact comma-separated proxy IPs for accurate client-IP limits; omit it to trust none.

## Verification

```sh
npm run lint
npm run typecheck
npm run build
npm test
```

These run report/date tests and the real migration against embedded PostgreSQL with local stubs for Supabase Auth/Storage schemas. Fastify tests inject HTTP requests against a controlled transport. Hosted verification is separate and should use the supplied QA smoke command with the demo accounts.
