# Time Tracker REST contract

All API roles come from Supabase Auth and the protected database profile. Send `Authorization: Bearer <access_token>` on protected routes. Unsuccessful responses are JSON `{statusCode,error,message}`; 400 validation, 401 expired/missing/invalid session, 403 insufficient role, 404 unavailable record, 409 invalid state or conflict. Origin allowlist is configurable. JSON responses are not cacheable.

## Authentication and profile

| Method | Route | Request | Success |
| --- | --- | --- | --- |
| POST | /auth/register | `{name,email,password}` | 201 session shape below (null tokens when email confirmation required) |
| POST | /auth/login | `{email,password}` | `{access_token,refresh_token,expires_at,user:{id,email}}` |
| POST | /auth/forgot-password | `{email}` | Generic confirmation, no account disclosure |
| GET | /auth/me | None | `{id,name,role,weekly_target_hours,avatar_url}` |
| POST | /auth/reset-password | `{password}` using a recovery access token | `{message}` |
| PATCH | /auth/avatar | `{content_type,data_base64}`; PNG/JPEG/WebP, ≤2 MiB decoded | Profile (private signed URL) |

## Shifts and attendance

| Method | Route | Input | Success |
| --- | --- | --- | --- |
| GET | /shifts/my | optional `from,to`, inclusive Cairo dates | `{items:Shift[]}` |
| GET | /shifts | optional `employee_id,week,from,to` (supervisor) | `{items:Shift[]}` |
| POST | /shifts | `{user_id,planned_start,planned_end,location}` (supervisor) | 201 Shift |
| PATCH | /shifts/:id | Partial shift, optional `status:scheduled/cancelled` (supervisor) | Shift |
| GET | /employees | Supervisor | `{items:Profile[]}` |
| GET | /break-rules | None | `{items:[{id,min_work_minutes,required_break_minutes}]}` |
| GET | /time-entries/current | None | `{entry:Entry|null}` |
| POST | /time-entries/clock-in | None | `{entry:Entry}` |
| POST | /time-entries/clock-out | None | `{entry:Entry}` |
| POST | /time-entries/:id/breaks | None | `{entry:Entry}` |
| PATCH | /breaks/:id/end | None | `{entry:Entry}` |
| GET | /time-entries/my | `from,to,page,limit,status,open` | `{items:Entry[],page,limit,total}` |
| GET | /time-entries | Same plus `employee_id` (supervisor) | `{items:Entry[],page,limit,total}` |
| PATCH | /time-entries/:id | `{clock_in,clock_out,correction_note}` (supervisor) | `{entry:Entry}` |
| PATCH | /time-entries/:id/approve | None (supervisor) | `{entry:Entry}` |

Shift fields: `id,user_id,planned_start,planned_end,location,status`. Shift and clock writes use offset-aware ISO timestamps except clock-in/out and break start/end, which accept no timestamp and always use database time. Each entry contains `id,user_id,shift_id,clock_in,clock_out,status,corrected_by,correction_note,breaks,worked_minutes,break_minutes,overtime_minutes,late_minutes,break_warning,employee,shift`. Break fields: `id,time_entry_id,start_at,end_at`. Open entries and breaks have null end dates. Entry pages default to 20 and accept at most 100. Status is `pending`, `approved`, or `corrected`. Closing the clock automatically closes a running break.

## Reporting and live data

- `GET /reports/summary?from=YYYY-MM-DD&to=YYYY-MM-DD&group_by=day|week|month&employee_id=<UUID>`: date filters and employee optional; supervisor only. Response `{items:[{period,hours,overtime_hours,late_arrivals}],kpis:{clocked_in_now,hours_this_week,overtime_hours,late_arrivals_today}}`.
- `GET /reports/export`: same query and rows, stores a private per-supervisor CSV in Supabase Storage, then returns `text/csv` plus `Content-Disposition`. Dashboard can read both `Date` and `Content-Disposition` over CORS.
- Realtime: `postgres_changes` on `public.time_entries` or `public.breaks`, events `*`, authenticated with the same access token; SELECT/RLS still applies.
