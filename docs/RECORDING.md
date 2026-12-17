# Two English screen recordings

Record the real running apps. These are presenter runbooks, not recordings. Use a quiet mic and synthetic accounts, close notification previews, and hide environment files, tokens, email inboxes and private dashboards. An Expo development build or device mirroring makes it easier to show the actual mobile UI. Keep both recordings separate and in MP4.

## 1. Connected walkthrough (4:30 target; required 4–5 minutes)

| Time | Screen/action | Suggested narration |
|---|---|---|
| 0:00–0:25 | Show authenticated employee Clock; identify planned shift vs actual. | “This is Time Tracker. The mobile app records the workday, and the admin dashboard reviews the same entries.” |
| 0:25–1:05 | Clock in and show the running timer; show new status and planned shift. | “The API sets the start time on the server. The timer is a live view of that recorded timestamp, not a timer that starts over when the screen refreshes.” |
| 1:05–1:45 | Start break, show its separate timer, end it, then clock out. Briefly show History and pending badge. | “The break is captured separately from worked time. At clock-out the break rule is evaluated and the entry appears in history for review.” |
| 1:45–2:35 | Admin dashboard: open Entries, filter to the employee/date, find the unique entry just created. | “Here is that same entry. I’m filtering to the test employee and today so it is easy to match both sides.” |
| 2:35–3:10 | Correct timestamps with a meaningful test note or approve; show status/toast. If showing both, correct first. | “The correction requires a note, so the reviewer can see why the time changed. Approval marks the entry reviewed.” |
| 3:10–3:40 | Open weekly report; identify totals, late arrivals and overtime; optionally download the CSV after the required report is clear. | “The weekly view summarizes hours, overtime, and late arrivals. The export uses the same report filters.” |
| 3:40–4:30 | Code tour: mobile, backend, dashboard. Show one relevant implemented invariant and its test, never secrets. | “I kept the clock transitions on the server, with a database invariant preventing two open entries. That keeps the time record consistent even if a request is retried.” |

## 2. Strength Showcase (2:30 target; mandatory 2–3 minutes)

Choose exactly one area: **Backend**. Show running software, not slides. An API client or terminal with redacted output plus the UI triggers is appropriate; do not show tokens or credentials. Adapt the script to what you personally understand and can explain.

| Time | Screen/action | Suggested narration |
|---|---|---|
| 0:00–0:12 | State your area, show the running API/connected mobile app. | “My chosen area is Backend. I’ll show the clock state machine, the admin correction rule, and the code that enforces them.” |
| 0:12–0:55 | Flow 1: clock in, start/end a short break, clock out; display safe API response fields and mobile timing. | “The server owns timestamps and ties the break to the open entry. It calculates work from the recorded intervals.” |
| 0:55–1:37 | Flow 2: try an admin action from the test employee in the smoke test and display only the 403; sign in as synthetic admin and correct with a note, then approve. | “The employee can see their own entries. The admin workflow requires the right role and a correction reason.” |
| 1:37–2:20 | Show the actual Fastify validation/routing and relevant SQL invariant. Explain one design decision and why client-side state is insufficient. | “I made the database enforce the open-entry constraint instead of relying only on a disabled button. Two requests can arrive before either app sees the other.” |
| 2:20–2:30 | End on a passing relevant check or the reviewed status. | “Both clients now see the same reviewed entry.” |

## Final checks

- Watch each exported MP4 end to end. Check duration, English audio, legible UI and code, and absence of credentials, private data, or irrelevant logs.
- Name files distinctly, e.g. `time-tracker-walkthrough.mp4` and `time-tracker-backend-showcase.mp4`. Upload via an approved sharing route and independently verify intended recipient access. Add both links under separate labels in the repository README.
- Do not represent placeholder links, scripted mockups or an unrecorded walkthrough as delivered. Do not send or publish on the applicant’s behalf without authorization.
