# Verification log

Target: OrderKing → Time_Tracker_Task (eu-central-1), synthetic demo data only. No other Supabase project was changed.

## Audit fixes

- Hosted migration `20261218020715` was applied and read back. It preserved all 53 existing entries, 53 breaks, 86 shifts, and both legacy exports. All previously linked entries have a schedule snapshot.
- Fastify and embedded PostgreSQL regressions covered email-code-only recovery, safe pagination, separate reporting windows, clock write acknowledgement, manager closure of unfinished entries, Cairo midnight assignments, historic lateness, indexed queries, and private Storage policies.
- Chromium dashboard fixtures covered rotating refresh tokens, role revocation, overnight planner entries, filtering/export, and live-event refresh with polling fallback over a simulated WebSocket.
- Mobile unit and browser fixtures covered recovery-code inputs, token renewal, attendance transitions, Cairo midnight, offline view caching, and confirmations. Expo web and iOS bundles were exported; the walkthrough uses Expo web, not an installed iPhone app.

## Previously verified on the initial demo build

- Live database: five RLS-protected tables, two private Storage buckets, and both attendance tables configured for Realtime.
- Seed: five employee accounts, one manager account, 85 planned shifts, 50 historical entries across two weeks, 13 late entries and eight overtime entries before smoke tests.
- Live Fastify/Supabase test: employee and manager sign-in; validation and role denials; employee-only reads; clock-in, duplicate-action protections, break start/end, clock-out, mandatory correction note, approval, employee visibility of approval, manager CSV export, and manager shift create/edit/cancel reflected for the employee.
- Supabase REST checks: anonymous access blocked; employee sees only their own rows; manager sees other demo employees, shifts and entries. The CSV was verified in the private export bucket. Synthetic avatar create and replace, profile persistence, signed-file access and unsigned-file denial passed.
- Dashboard: production build and three Chromium fixture workflows, including team permissions, time review, schedule edits, report grouping, CSV download, and tablet layout.
- Mobile: TypeScript, five unit tests, Metro bundles for iOS/Android/web, and Chromium fixture workflow at phone width. Browser demo keeps the session in memory. Native app uses Expo SecureStore.
- API: TypeScript build and nine tests, including isolated PostgreSQL schema/seed checks and Fastify request tests.
- Initial connected browser capture: the Expo web preview clocked in, started and ended a break, clocked out, and showed pending history. The dashboard found that exact entry, corrected and approved it, and exported the weekly report. The [current recording links](../README.md#demo-recordings) point to the newer audit-fix demonstrations.

## Hosted and device checks still outstanding

- No physical iOS or Android device tests for SecureStore, image picker, or local reminder delivery. Metro bundles do not prove native installation.
- Hosted signup-confirmation and password-reset email receipt were not tested. Enable password recovery only after approved SMTP delivery and the recovery email code template have been verified.
- Hosted project has the Realtime publication enabled; distinguish that configuration from a verified device-to-dashboard live subscription.
- Supabase's advisor reports its preexisting RLS auto-enable event-trigger function as visible in grants. It was not added or modified by this application. App mutation helpers are kept in a non-exposed schema, behind role and ownership checks.
- No public deployment or external submission. Demo reviewers should use the synthetic accounts, then rotate or remove them when review ends.

See [ACCEPTANCE.md](ACCEPTANCE.md) for detailed verification steps.
