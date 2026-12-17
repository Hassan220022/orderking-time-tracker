# OrderKing Time Tracker Dashboard

Admin and manager workspace for the Time Tracker challenge. A Vite/React/TypeScript SPA with Tailwind CSS, accessible forms and table controls, compact layouts for tablet, and light/dark themes.

## Run locally

1. Use Node 22.12+ (or Node 24) and npm. Start the repository’s Fastify API according to [backend setup](../backend/README.md). Use only the intended Supabase project.
2. `npm ci`
3. `cp .env.example .env.local`. Adjust `VITE_API_URL` if the API runs on an address other than `http://localhost:4000`. Vite environment variables are visible in the browser; do not put Supabase secret/admin keys or other private credentials here.
4. `npm run dev -- --port 5173`. Open the URL Vite displays. If you change the port or host, allow the corresponding frontend origin in the backend CORS configuration.
5. Sign in with an admin or manager account from the backend's seeding instructions. An employee can sign in to the employee app, but cannot enter the admin workspace.

Use `npm run build` to type-check and build into `dist/`, then `npm run preview` to preview assets locally. Deploy those assets with an HTTPS origin and an HTTPS API. Hash navigation does not require an SPA rewrite.

## Features and rules

- Overview: clocked-in count, weekly hours, overtime and late arrivals, a daily chart, and open entries with ongoing break status.
- Time entries: employee, date and status filters; pagination; details including recorded breaks and the last correction note. Editing requires a note and valid clock times. Open entries cannot be approved. Corrections and approvals are separate actions.
- Shifts & reports: Monday-to-Sunday planner with week and employee navigation, create/edit/cancel actions, and day/week/month summaries and CSV exports. Cancellation retains the record.
- All displays and date inputs are interpreted in Africa/Cairo, independent of browser timezone. The first views use the current Cairo week. During the repeated hour when clocks fall back, verify the original offset before correcting time data.
- The API checks the role independently of client display. The dashboard verifies the signed-in user through `/auth/me`, stores only the access token and expiry for the current tab, and returns to login after expiry. Clients never access the service role.
- Optional Realtime: set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`. The dashboard authenticates its Realtime subscription with the manager’s token, listens for RLS-controlled changes on `time_entries` and `breaks`, and refreshes data through the protected API. If unavailable, the overview polls every 60 seconds while visible.

## Verify

```sh
npx playwright install chromium
npm test
```

The Chromium suite uses deterministic API fixtures, not production credentials. It checks employee-denial, sign-in, overview, time correction and approval, filtering, tab-scoped session restore, theme, sign-out, the shift lifecycle, report grouping and actual CSV download. Set `PLAYWRIGHT_CHROMIUM_PATH` if using locally installed Chromium. Live Supabase Auth, RLS, API and Realtime must be verified separately against the scoped project.
