# OrderKing Time Tracker

One system for employee timekeeping and manager review. The Expo mobile app and Vite dashboard share the Fastify API, with Supabase Auth, PostgreSQL and private object storage. The business time zone is Africa/Cairo.

| Project | Setup |
| --- | --- |
| Expo mobile app | [mobile/README.md](mobile/README.md) |
| Fastify and Supabase | [backend/README.md](backend/README.md) |
| Vite admin dashboard | [dashboard/README.md](dashboard/README.md) |

## Run locally

1. Use Node.js 22.13+ or 24 LTS. In each of `backend`, `dashboard`, and `mobile`, run `npm ci` and copy that folder’s `.env.example` to `.env`.
2. Follow the backend README to configure the Supabase API URL and publishable key. For the existing OrderKing Time_Tracker_Task project, use that project only. Do not reapply migrations or seeds blindly. To create a fresh environment, follow the migration order and explicitly set unique demo passwords before seeding.
3. Start the API, dashboard and Expo sessions as described in their READMEs. The API uses port 4000 and the dashboard uses port 5173. Android emulators use `10.0.2.2` to reach host services. For a physical device, set the API URL to the reachable development computer and use a development build for the password reset deep link.
4. Sign in on mobile with the demo employee. Use the demo manager in the admin dashboard. Demo passwords are provided privately, not committed to source. Do not reuse them in any other environment.

## Verify

[Verification log](docs/VERIFICATION.md) · [Acceptance checklist](docs/ACCEPTANCE.md) · [Two-role smoke test](scripts/smoke.mjs)

The smoke test defaults to read-only. Enable mutation tests only with dedicated demo users in a designated test project. The app keeps time and authorization decisions on the server; changing a client clock does not change recorded timestamps.

## Submission checklist

- Source code: this repository or the source ZIP.
- [Walkthrough MP4](recordings/time-tracker-walkthrough.mp4) (English, 4–5 minutes).
- [Backend strength showcase MP4](recordings/time-tracker-backend-showcase.mp4) (English, 2–3 minutes).

These are private review drafts with synthesized English narration, captured from the connected app using synthetic data. For final submission, record your own narration using the [two timed runbooks](docs/RECORDING.md) and replace these relative links with reviewer-accessible links. No public upload or submission was made.
