# OrderKing Time Tracker Dashboard

Admin and manager workspace for the Time Tracker challenge. A Vite/React/TypeScript SPA with Tailwind CSS, accessible forms and table controls, compact layouts for tablet, and light/dark themes.

## Run locally

1. Use Node.js 24 LTS and npm. Start the repository’s Fastify API according to [backend setup](../backend/README.md). Use only the intended Supabase project.
2. `npm ci`
3. `cp .env.example .env.local`. Adjust `VITE_API_URL` if the API runs on an address other than `http://localhost:4000`. Vite environment variables are visible in the browser; do not put Supabase secret/admin keys or other private credentials here.
4. `npm run dev -- --port 5173`. Open the URL Vite displays. If you change the port or host, allow the corresponding frontend origin in the backend CORS configuration.
5. Sign in with the [demo manager account](../README.md#demo-accounts) and its privately shared password. An employee can sign in to the employee app, but cannot enter the admin workspace.

Use `npm run build` to type-check and build into `dist/`, then `npm run preview` to preview assets locally. Deploy those assets with an HTTPS origin and an HTTPS API. Hash navigation does not require an SPA rewrite.

## Features and rules

- Overview: clocked-in count, weekly hours, overtime and late arrivals, a daily chart, and open entries with ongoing break status.
- Time entries: employee, date and status filters; pagination; details including recorded breaks and the last correction note. Editing requires a note and valid clock times. Open entries cannot be approved. Corrections and approvals are separate actions.
- Shifts & reports: Monday-to-Sunday planner with week and employee navigation, including overnight shifts that began before the displayed week. Create, edit or cancel shifts and review day/week/month summaries and CSV exports. Cancellation retains the record.
- All displays and date inputs are interpreted in Africa/Cairo, independent of browser timezone. The first views use the current Cairo week. During the repeated hour when clocks fall back, verify the original offset before correcting time data.
- The API checks the role independently of client display. The dashboard verifies the signed-in user through `/auth/me` and stores its session for the current tab. Successful renewal rotates the tokens without discarding open forms. A rejected renewal or revoked role returns to sign-in; a temporary outage does not. Clients never access the service role.
- Optional Realtime: set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`. The dashboard authenticates its Realtime subscription with the manager’s token, listens for RLS-controlled changes on `time_entries` and `breaks`, and refreshes data through the protected API. If unavailable, the overview polls every 60 seconds while visible.

## Verify

```sh
npm run lint
npm run typecheck
npm run build
npx playwright install chromium
npm test
```

The Chromium suite uses deterministic API fixtures, not production credentials. It checks employee-denial, sign-in, overview, time correction and approval, filtering, tab-scoped session restore, theme, sign-out, the shift lifecycle, report grouping and actual CSV download. Set `PLAYWRIGHT_CHROMIUM_PATH` if using locally installed Chromium. Live Supabase Auth, RLS, API and Realtime must be verified separately against the scoped project.
