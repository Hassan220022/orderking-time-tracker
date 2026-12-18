# Time Tracker REST contract

All API roles come from Supabase Auth and the protected database profile. Send `Authorization: Bearer <access_token>` on protected routes. Unsuccessful responses are JSON `{statusCode,error,message}`; 400 validation, 401 expired/missing/invalid session, 403 insufficient role, 404 unavailable record, 409 invalid state or conflict. Origin allowlist is configurable. JSON responses are not cacheable.

## Authentication and profile

| Method | Route                 | Request                                                                              | Success                                                         |
| ------ | --------------------- | ------------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| POST   | /auth/register        | `{name,email,password}`                                                              | 201 generic result with null session fields; sign in separately |
| POST   | /auth/login           | `{email,password}`                                                                   | `{access_token,refresh_token,expires_at,user:{id,email}}`       |
| POST   | /auth/refresh         | `{refresh_token}`                                                                    | Same shape as login, including the rotated refresh token        |
| POST   | /auth/forgot-password | `{email}`                                                                            | Generic confirmation, no account disclosure                     |
| GET    | /auth/me              | None                                                                                 | `{id,name,role,weekly_target_hours,avatar_url}`                 |
| POST   | /auth/reset-password  | `{email,code,password}`; emailed numeric code (6–10 digits), no Authorization header | `{message}`                                                     |
| PATCH  | /auth/avatar          | `{content_type,data_base64}`; PNG/JPEG/WebP, ≤2 MiB decoded                          | Profile (private signed URL)                                    |

Recovery endpoints are disabled by default and return 503 until SMTP and the Supabase recovery email template sending the numeric `{{ .Token }}` are configured and `PASSWORD_RESET_ENABLED=true`. The backend never accepts a normal sign-in token in place of a recovery code. Refresh returns 401 for an invalid or expired refresh session and does not treat provider unavailability as an invalid session.

## Shifts and attendance

| Method | Route                     | Input                                                                                 | Success                                                  |
| ------ | ------------------------- | ------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| GET    | /shifts/my                | required `from,to`, inclusive Cairo dates (at most 367 days)                          | `{items:Shift[]}`                                        |
| GET    | /shifts                   | required `from,to` (at most 367 days), or `week`; optional `employee_id` (supervisor) | `{items:Shift[]}`                                        |
| POST   | /shifts                   | `{user_id,planned_start,planned_end,location}` (supervisor)                           | 201 Shift                                                |
| PATCH  | /shifts/:id               | Partial shift, optional `status:scheduled/cancelled` (supervisor)                     | Shift                                                    |
| GET    | /employees                | Supervisor                                                                            | `{items:Profile[]}`                                      |
| GET    | /break-rules              | None                                                                                  | `{items:[{id,min_work_minutes,required_break_minutes}]}` |
| GET    | /time-entries/current     | None                                                                                  | `{entry:Entry \| null}`                                  |
| POST   | /time-entries/clock-in    | None                                                                                  | `{entry:Entry}`                                          |
| POST   | /time-entries/clock-out   | None                                                                                  | `{entry:Entry}`                                          |
| POST   | /time-entries/:id/breaks  | None                                                                                  | `{entry:Entry}`                                          |
| PATCH  | /breaks/:id/end           | None                                                                                  | `{entry:Entry}`                                          |
| GET    | /time-entries/my          | `from,to,page,limit,status,open,overlaps`                                             | `{items:Entry[],page,limit,total}`                       |
| GET    | /time-entries             | Same plus `employee_id` (supervisor)                                                  | `{items:Entry[],page,limit,total}`                       |
| PATCH  | /time-entries/:id         | `{clock_in,clock_out,correction_note}` (supervisor)                                   | `{entry:Entry}`                                          |
| PATCH  | /time-entries/:id/approve | None (supervisor)                                                                     | `{entry:Entry}`                                          |

Shift fields: `id,user_id,planned_start,planned_end,location,status`. Shift and clock writes use offset-aware ISO timestamps except clock-in/out and break start/end, which accept no timestamp and always use database time. Each entry contains `id,user_id,shift_id,clock_in,clock_out,status,corrected_by,correction_note,breaks,worked_minutes,break_minutes,overtime_minutes,late_minutes,break_warning,employee,shift`. Break fields: `id,time_entry_id,start_at,end_at`. Open entries and breaks have null end dates. Entry pages default to 20 and accept at most 100. Requests past the last page return an empty `items` array and the matching count. Date filtering defaults to Cairo clock-in dates; with `overlaps=true`, entries crossing into the selected dates are also included. Status is `pending`, `approved`, or `corrected`. Closing the clock automatically closes a running break.

## Reporting and live data

- `GET /reports/summary?from=YYYY-MM-DD&to=YYYY-MM-DD&group_by=day|week|month&employee_id=<UUID>`: date filters and employee optional; supervisor only. Response `{items:[{period,hours,overtime_hours,late_arrivals}],kpis:{clocked_in_now,hours_this_week,overtime_hours,late_arrivals_today}}`.
- `GET /reports/export`: same query and rows, updates the requesting supervisor’s private `latest.csv` in Supabase Storage, then returns `text/csv` plus `Content-Disposition`. Dashboard can read both `Date` and `Content-Disposition` over CORS.
- Realtime: `postgres_changes` on `public.time_entries` or `public.breaks`, events `*`, authenticated with the same access token; SELECT/RLS still applies.
