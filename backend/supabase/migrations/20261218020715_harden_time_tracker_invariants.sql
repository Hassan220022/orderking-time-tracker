-- Snapshot schedules without rewriting historical times or detaching existing punches.
alter table public.time_entries add column scheduled_start_at_punch timestamptz;
update public.time_entries e set scheduled_start_at_punch=s.planned_start
from public.shifts s where s.id=e.shift_id;

-- Exact timestamp equality matches the original automatic closure behavior.
alter table public.breaks add column closed_with_entry boolean not null default false;
update public.breaks b set closed_with_entry=true
from public.time_entries e where e.id=b.time_entry_id and e.clock_out=b.end_at;

-- Also capture schedule snapshots when a privileged import inserts entries directly.
create function tracker_private.capture_schedule_start() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if new.shift_id is not null and new.scheduled_start_at_punch is null then
    select s.planned_start into new.scheduled_start_at_punch
    from public.shifts s where s.id=new.shift_id;
  end if;
  return new;
end $$;
revoke all on function tracker_private.capture_schedule_start() from public,anon,authenticated;
create trigger tracker_capture_schedule_start before insert on public.time_entries
for each row execute function tracker_private.capture_schedule_start();

create or replace function tracker_private.write_shift(p_id uuid,p_data jsonb) returns public.shifts
language plpgsql security definer set search_path='' as $$
declare result public.shifts; target uuid; starts timestamptz; ends timestamptz; where_at text; state text;
begin
  if not tracker_private.is_supervisor() then raise exception 'Manager access required' using errcode='PT403'; end if;
  -- All planner edits serialize each other. Before locking shifts, lock
  -- affected employees in stable order using the same locks as punches.
  perform pg_advisory_xact_lock(1739, 1742);
  if p_id is not null then
    select * into result from public.shifts s where s.id=p_id;
    if not found then raise exception 'Shift not found' using errcode='PT404'; end if;
  end if;
  target:=coalesce((p_data->>'user_id')::uuid,result.user_id);
  starts:=coalesce((p_data->>'planned_start')::timestamptz,result.planned_start);
  ends:=coalesce((p_data->>'planned_end')::timestamptz,result.planned_end);
  where_at:=btrim(coalesce(p_data->>'location',result.location));
  state:=coalesce(p_data->>'status',result.status,'scheduled');
  if not exists(select 1 from public.profiles p where p.id=target and p.role='employee') then
    raise exception 'Employee not found' using errcode='PT404';
  end if;
  if starts is null or ends is null or not isfinite(starts) or not isfinite(ends) or ends<=starts
    or where_at is null or char_length(where_at) not between 1 and 160 or state not in ('scheduled','cancelled') then
    raise exception 'Invalid shift time, location or status' using errcode='PT400';
  end if;
  if result.user_id is not null and result.user_id <> target then
    perform pg_advisory_xact_lock(hashtextextended(least(result.user_id,target)::text,1742));
    perform pg_advisory_xact_lock(hashtextextended(greatest(result.user_id,target)::text,1742));
  else
    perform pg_advisory_xact_lock(hashtextextended(target::text,1742));
  end if;
  if state='scheduled' and exists(
    select 1 from public.shifts s
    where s.user_id=target and s.status='scheduled'
      and s.id is distinct from p_id and s.planned_start<ends and s.planned_end>starts
  ) then
    raise exception 'Scheduled shifts overlap for this employee' using errcode='PT409';
  end if;
  if p_id is null then
    insert into public.shifts(user_id,planned_start,planned_end,location,status) values(target,starts,ends,where_at,state) returning * into result;
  else
    if target<>result.user_id and exists(select 1 from public.time_entries where shift_id=p_id) then
      raise exception 'Cannot reassign a shift already linked to a time entry' using errcode='PT409';
    end if;
    update public.shifts set user_id=target,planned_start=starts,planned_end=ends,location=where_at,status=state
      where id=p_id returning * into result;
  end if;
  return result;
end $$;

-- No date-only matching: eligible after start (while active) or up to an
-- hour early, even across Cairo midnight. An already-linked shift is spent.
create function tracker_private.shift_for_punch(p_user uuid,p_stamp timestamptz)
returns table(shift_id uuid,planned_start timestamptz)
language sql stable security invoker set search_path='' as $$
  select s.id,s.planned_start from public.shifts s
  where s.user_id=p_user and s.status='scheduled'
    and s.planned_end>p_stamp and s.planned_start<=p_stamp+interval '60 minutes'
    and not exists(select 1 from public.time_entries used where used.shift_id=s.id)
  order by (s.planned_start<=p_stamp) desc,
    abs(extract(epoch from (p_stamp-s.planned_start))),s.id
  limit 1
$$;
revoke all on function tracker_private.shift_for_punch(uuid,timestamptz) from public,anon,authenticated;

create or replace function tracker_private.clock_action(p_action text,p_id uuid,p_data jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); owner_id uuid; entry public.time_entries; stamp timestamptz; starts timestamptz; ends timestamptz; note text; linked_shift uuid; shift_start timestamptz;
begin
  if uid is null then raise exception 'Sign-in required' using errcode='PT401'; end if;
  if p_action in ('correct','approve') then
    if not tracker_private.is_supervisor() then raise exception 'Manager access required' using errcode='PT403'; end if;
    select user_id into owner_id from public.time_entries where id=p_id;
    if not found then raise exception 'Entry not found' using errcode='PT404'; end if;
  else
    if not exists(select 1 from public.profiles where id=uid and role='employee') then
      raise exception 'Employee access required' using errcode='PT403';
    end if;
    owner_id:=uid;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(owner_id::text,1742));
  stamp:=clock_timestamp();
  if p_action='clock_in' then
    if exists(select 1 from public.time_entries where user_id=uid and clock_out is null) then
      raise exception 'Already clocked in' using errcode='PT409';
    end if;
    select matched.shift_id,matched.planned_start into linked_shift,shift_start
    from tracker_private.shift_for_punch(uid,stamp) matched;
    insert into public.time_entries(user_id,shift_id,clock_in,scheduled_start_at_punch)
      values(uid,linked_shift,stamp,shift_start) returning * into entry;
  elsif p_action='clock_out' then
    select * into entry from public.time_entries where user_id=uid and clock_out is null;
    if not found then raise exception 'No open time entry' using errcode='PT409'; end if;
    update public.breaks set end_at=stamp, closed_with_entry=true where time_entry_id=entry.id and end_at is null;
    update public.time_entries set clock_out=stamp where id=entry.id;
  elsif p_action='break_start' then
    select * into entry from public.time_entries where id=p_id and user_id=uid;
    if not found then raise exception 'Entry not found' using errcode='PT404'; end if;
    if entry.clock_out is not null then raise exception 'Time entry is already closed' using errcode='PT409'; end if;
    if exists(select 1 from public.breaks where time_entry_id=entry.id and end_at is null) then
      raise exception 'A break is already running' using errcode='PT409';
    end if;
    insert into public.breaks(time_entry_id,start_at) values(entry.id,stamp);
  elsif p_action='break_end' then
    select e.* into entry from public.time_entries e join public.breaks b on b.time_entry_id=e.id where b.id=p_id and e.user_id=uid;
    if not found then raise exception 'Break not found' using errcode='PT404'; end if;
    update public.breaks set end_at=stamp where id=p_id and end_at is null;
    if not found then raise exception 'Break is already closed' using errcode='PT409'; end if;
  elsif p_action in ('correct','approve') then
    select * into entry from public.time_entries where id=p_id;
    if not found then raise exception 'Entry not found' using errcode='PT404'; end if;
    if p_action='approve' then
      if entry.clock_out is null then raise exception 'Clock out before approving an entry' using errcode='PT409'; end if;
      update public.time_entries set status='approved' where id=p_id;
    else
      starts:=(p_data->>'clock_in')::timestamptz; ends:=(p_data->>'clock_out')::timestamptz; note:=btrim(p_data->>'correction_note');
      if starts is null or ends is null or not isfinite(starts) or not isfinite(ends)
        or ends<=starts or ends>stamp or note is null or char_length(note) not between 1 and 500 then
        raise exception 'Provide valid past times and a correction note' using errcode='PT400';
      end if;
      if exists(select 1 from public.breaks where time_entry_id=p_id and (start_at<starts or start_at>ends or (end_at>ends and not closed_with_entry))) then
        raise exception 'Corrected times must contain the recorded breaks' using errcode='PT400';
      end if;
      if exists(select 1 from public.time_entries e where e.user_id=owner_id and e.id<>p_id
        and e.clock_in<ends and coalesce(e.clock_out,'infinity'::timestamptz)>starts) then
        raise exception 'Corrected times overlap another entry' using errcode='PT409';
      end if;
      -- Explicit break ends are preserved. An unfinished break (or one
      -- ended automatically at clock-out) finishes at the corrected end.
      update public.breaks set end_at=ends,closed_with_entry=true
      where time_entry_id=p_id and (end_at is null or closed_with_entry);
      update public.time_entries set clock_in=starts,clock_out=ends,status='corrected',
        corrected_by=uid,correction_note=note where id=p_id;
    end if;
  else raise exception 'Invalid clock action' using errcode='PT400';
  end if;
  return entry.id;
end $$;

-- Retain the public contract but let client clock_in/user_id predicates reach
-- indexed time_entries before calculating each returned weekly contribution.
-- Earlier entries are bounded to this employee and their Cairo civil week.
create or replace view public.tracker_entry_view with (security_invoker=true) as
select e.id,e.user_id,e.shift_id,e.clock_in,e.clock_out,e.status,e.corrected_by,e.correction_note,
  coalesce(b.items,'[]'::jsonb) as breaks, m.worked_minutes,
  floor(coalesce(b.seconds,0)/60)::int as break_minutes,
  greatest(0,ceil(coalesce(extract(epoch from (e.clock_in-e.scheduled_start_at_punch)),0)/60))::int as late_minutes,
  jsonb_build_object('id',p.id,'name',p.name,'role',p.role,'weekly_target_hours',p.weekly_target_hours,'avatar_url',null) as employee,
  case when s.id is not null then to_jsonb(s) end as shift,
  (greatest(0,w.prior_minutes+m.worked_minutes-p.weekly_target_hours*60)
    -greatest(0,w.prior_minutes-p.weekly_target_hours*60))::int as overtime_minutes,
  exists(select 1 from public.break_rules r where m.worked_minutes>=r.min_work_minutes
    and floor(coalesce(b.seconds,0)/60)<r.required_break_minutes) as break_warning
from public.time_entries e
join public.profiles p on e.user_id=p.id
left join public.shifts s on s.id=e.shift_id
left join lateral (
  select jsonb_agg(to_jsonb(raw)-'closed_with_entry' order by raw.start_at,raw.id) as items,
    sum(extract(epoch from (coalesce(raw.end_at,e.clock_out,statement_timestamp())-raw.start_at))) as seconds
  from public.breaks raw where raw.time_entry_id=e.id
) b on true
cross join lateral (
  select greatest(0,floor((extract(epoch from (coalesce(e.clock_out,statement_timestamp())-e.clock_in))-coalesce(b.seconds,0))/60))::int as worked_minutes
) m
left join lateral (
  select coalesce(sum(greatest(0,floor((extract(epoch from (coalesce(prior.clock_out,statement_timestamp())-prior.clock_in))-coalesce(pb.seconds,0))/60))::int),0) as prior_minutes
  from public.time_entries prior
  left join lateral (
    select sum(extract(epoch from (coalesce(raw.end_at,prior.clock_out,statement_timestamp())-raw.start_at))) as seconds
    from public.breaks raw where raw.time_entry_id=prior.id
  ) pb on true
  where prior.user_id=e.user_id
    and prior.clock_in >= (date_trunc('week',e.clock_in at time zone 'Africa/Cairo') at time zone 'Africa/Cairo')
    and prior.clock_in <= e.clock_in and (prior.clock_in,prior.id)<(e.clock_in,e.id)
) w on true;

-- Bound future avatar writes to three filenames under the caller's UUID.
-- Keep ownership-only SELECT/DELETE so legacy misnamed files can be removed.
alter policy tracker_avatar_add on storage.objects with check (
  bucket_id='tracker-avatars' and name in ((select auth.uid())::text||'/avatar.jpeg',
    (select auth.uid())::text||'/avatar.png',(select auth.uid())::text||'/avatar.webp')
);
alter policy tracker_avatar_edit on storage.objects
using (bucket_id='tracker-avatars' and (select auth.uid())::text=(storage.foldername(name))[1])
with check (
  bucket_id='tracker-avatars' and name in ((select auth.uid())::text||'/avatar.jpeg',
    (select auth.uid())::text||'/avatar.png',(select auth.uid())::text||'/avatar.webp')
);

-- One private, replaceable report object per supervisor. Legacy objects remain
-- readable by their owner; the migration never silently deletes old evidence.
alter policy tracker_export_add on storage.objects with check (
  bucket_id='tracker-exports' and (select tracker_private.is_supervisor())
    and name=(select auth.uid())::text||'/latest.csv'
);
create policy tracker_export_edit on storage.objects for update to authenticated
using (bucket_id='tracker-exports' and (select tracker_private.is_supervisor())
    and name=(select auth.uid())::text||'/latest.csv')
with check (bucket_id='tracker-exports' and (select tracker_private.is_supervisor())
    and name=(select auth.uid())::text||'/latest.csv');
