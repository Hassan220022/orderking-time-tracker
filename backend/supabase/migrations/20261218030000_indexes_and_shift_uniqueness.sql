drop index if exists public.entries_shift;

create unique index entries_shift_unique
  on public.time_entries(shift_id)
  where shift_id is not null;

create index shifts_user_planned_end
  on public.shifts(user_id, planned_end);

create index shifts_planned_end
  on public.shifts(planned_end);

create index time_entries_status_clock_in
  on public.time_entries(status, clock_in desc);

create index time_entries_clock_out_closed
  on public.time_entries(clock_out)
  where clock_out is not null;
