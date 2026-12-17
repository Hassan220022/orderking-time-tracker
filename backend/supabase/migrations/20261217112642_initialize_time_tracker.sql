create schema tracker_private;
revoke all on schema tracker_private from public, anon;
grant usage on schema tracker_private to authenticated;

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 100),
  role text not null default 'employee' check (role in ('employee','admin','manager')),
  weekly_target_hours numeric(5,2) not null default 40 check (weekly_target_hours between 0 and 168),
  avatar_path text
);
create table public.shifts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  planned_start timestamptz not null,
  planned_end timestamptz not null,
  location text not null check (char_length(btrim(location)) between 1 and 160),
  status text not null default 'scheduled' check (status in ('scheduled','cancelled')),
  check (planned_end > planned_start),
  unique (id,user_id)
);
create table public.time_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  shift_id uuid,
  clock_in timestamptz not null,
  clock_out timestamptz,
  status text not null default 'pending' check (status in ('pending','approved','corrected')),
  corrected_by uuid references public.profiles(id) on delete set null,
  correction_note text check (correction_note is null or char_length(btrim(correction_note)) between 1 and 500),
  foreign key (shift_id,user_id) references public.shifts(id,user_id),
  check (clock_out is null or clock_out >= clock_in)
);
create table public.breaks (
  id uuid primary key default gen_random_uuid(),
  time_entry_id uuid not null references public.time_entries(id) on delete cascade,
  start_at timestamptz not null,
  end_at timestamptz,
  check (end_at is null or end_at >= start_at)
);
create table public.break_rules (
  id uuid primary key default gen_random_uuid(),
  min_work_minutes integer unique not null check (min_work_minutes > 0),
  required_break_minutes integer not null check (required_break_minutes > 0)
);
insert into public.break_rules(min_work_minutes,required_break_minutes) values(360,30);

create index shifts_user_planned on public.shifts(user_id,planned_start);
create index shifts_planned on public.shifts(planned_start);
create index entries_user_clock on public.time_entries(user_id,clock_in desc);
create index entries_clock on public.time_entries(clock_in desc);
create index entries_shift on public.time_entries(shift_id);
create unique index one_open_entry on public.time_entries(user_id) where clock_out is null;
create index breaks_entry_start on public.breaks(time_entry_id,start_at);
create unique index one_open_break on public.breaks(time_entry_id) where end_at is null;

alter table public.profiles enable row level security;
alter table public.shifts enable row level security;
alter table public.time_entries enable row level security;
alter table public.breaks enable row level security;
alter table public.break_rules enable row level security;
revoke all on public.profiles,public.shifts,public.time_entries,public.breaks,public.break_rules from public,anon,authenticated;
grant select on public.profiles,public.shifts,public.time_entries,public.breaks,public.break_rules to authenticated;

create function tracker_private.new_profile() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  insert into public.profiles(id,name)
  values(new.id,coalesce(nullif(left(btrim(new.raw_user_meta_data->>'name'),100),''),'Employee'));
  return new;
end $$;
revoke all on function tracker_private.new_profile() from public,anon,authenticated;
create trigger tracker_auth_profile after insert on auth.users for each row execute function tracker_private.new_profile();

create function tracker_private.is_supervisor() returns boolean
language sql stable security definer set search_path='' as $$
  select coalesce(
    (select (auth.jwt()->'app_metadata'->>'role')=p.role and p.role in ('admin','manager')
     from public.profiles p where p.id=auth.uid()),false)
$$;
revoke all on function tracker_private.is_supervisor() from public,anon,authenticated;
grant execute on function tracker_private.is_supervisor() to authenticated;

create policy profiles_read on public.profiles for select to authenticated
  using (id=(select auth.uid()) or (select tracker_private.is_supervisor()));
create policy shifts_read on public.shifts for select to authenticated
  using (user_id=(select auth.uid()) or (select tracker_private.is_supervisor()));
create policy entries_read on public.time_entries for select to authenticated
  using (user_id=(select auth.uid()) or (select tracker_private.is_supervisor()));
create policy breaks_read on public.breaks for select to authenticated
  using (exists(select 1 from public.time_entries e where e.id=time_entry_id));
create policy rules_read on public.break_rules for select to authenticated using ((select auth.uid()) is not null);

insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('tracker-avatars','tracker-avatars',false,2097152,array['image/jpeg','image/png','image/webp']),
       ('tracker-exports','tracker-exports',false,10485760,array['text/csv']);
create policy tracker_avatar_read on storage.objects for select to authenticated
  using (bucket_id='tracker-avatars' and (select auth.uid())::text=(storage.foldername(name))[1]);
create policy tracker_avatar_add on storage.objects for insert to authenticated
  with check (bucket_id='tracker-avatars' and (select auth.uid())::text=(storage.foldername(name))[1]);
create policy tracker_avatar_edit on storage.objects for update to authenticated
  using (bucket_id='tracker-avatars' and (select auth.uid())::text=(storage.foldername(name))[1])
  with check (bucket_id='tracker-avatars' and (select auth.uid())::text=(storage.foldername(name))[1]);
create policy tracker_avatar_remove on storage.objects for delete to authenticated
  using (bucket_id='tracker-avatars' and (select auth.uid())::text=(storage.foldername(name))[1]);
create policy tracker_export_read on storage.objects for select to authenticated
  using (bucket_id='tracker-exports' and (select tracker_private.is_supervisor()) and (select auth.uid())::text=(storage.foldername(name))[1]);
create policy tracker_export_add on storage.objects for insert to authenticated
  with check (bucket_id='tracker-exports' and (select tracker_private.is_supervisor()) and (select auth.uid())::text=(storage.foldername(name))[1]);

create function tracker_private.set_avatar(p_path text) returns void
language plpgsql security definer set search_path='' as $$
declare uid uuid:= auth.uid();
begin
  if uid is null then raise exception 'Sign-in required' using errcode='PT401'; end if;
  if p_path not in (uid||'/avatar.png',uid||'/avatar.jpeg',uid||'/avatar.webp') or p_path is null then
    raise exception 'Invalid avatar path' using errcode='PT400';
  end if;
  if not exists(select 1 from storage.objects where bucket_id='tracker-avatars' and name=p_path) then
    raise exception 'Avatar file does not exist' using errcode='PT400';
  end if;
  update public.profiles set avatar_path=p_path where id=uid;
end $$;
revoke all on function tracker_private.set_avatar(text) from public,anon,authenticated;
grant execute on function tracker_private.set_avatar(text) to authenticated;
create function public.tracker_set_avatar(p_path text) returns void language sql security invoker set search_path=''
as $$ select tracker_private.set_avatar(p_path) $$;
revoke all on function public.tracker_set_avatar(text) from public,anon,authenticated;
grant execute on function public.tracker_set_avatar(text) to authenticated;

create function tracker_private.write_shift(p_id uuid,p_data jsonb) returns public.shifts
language plpgsql security definer set search_path='' as $$
declare result public.shifts; target uuid; starts timestamptz; ends timestamptz; where_at text; state text;
begin
  if not tracker_private.is_supervisor() then raise exception 'Manager access required' using errcode='PT403'; end if;
  if p_id is not null then
    select * into result from public.shifts s where s.id=p_id for update;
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
revoke all on function tracker_private.write_shift(uuid,jsonb) from public,anon,authenticated;
grant execute on function tracker_private.write_shift(uuid,jsonb) to authenticated;
create function public.tracker_write_shift(p_id uuid,p_data jsonb) returns public.shifts language sql security invoker set search_path=''
as $$ select tracker_private.write_shift(p_id,p_data) $$;
revoke all on function public.tracker_write_shift(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.tracker_write_shift(uuid,jsonb) to authenticated;

create function tracker_private.clock_action(p_action text,p_id uuid,p_data jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); owner_id uuid; entry public.time_entries; stamp timestamptz; starts timestamptz; ends timestamptz; note text; linked_shift uuid;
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
    select s.id into linked_shift from public.shifts s
    where s.user_id=uid and s.status='scheduled'
      and (stamp between s.planned_start and s.planned_end or (s.planned_start at time zone 'Africa/Cairo')::date=(stamp at time zone 'Africa/Cairo')::date)
    order by (stamp between s.planned_start and s.planned_end) desc,
      abs(extract(epoch from (stamp-s.planned_start))),s.id
    limit 1;
    insert into public.time_entries(user_id,shift_id,clock_in) values(uid,linked_shift,stamp) returning * into entry;
  elsif p_action='clock_out' then
    select * into entry from public.time_entries where user_id=uid and clock_out is null;
    if not found then raise exception 'No open time entry' using errcode='PT409'; end if;
    update public.breaks set end_at=stamp where time_entry_id=entry.id and end_at is null;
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
    if entry.clock_out is null then raise exception 'Clock out before reviewing an entry' using errcode='PT409'; end if;
    if p_action='approve' then
      update public.time_entries set status='approved' where id=p_id;
    else
      starts:=(p_data->>'clock_in')::timestamptz; ends:=(p_data->>'clock_out')::timestamptz; note:=btrim(p_data->>'correction_note');
      if starts is null or ends is null or not isfinite(starts) or not isfinite(ends)
        or ends<=starts or ends>stamp or note is null or char_length(note) not between 1 and 500 then
        raise exception 'Provide valid past times and a correction note' using errcode='PT400';
      end if;
      if exists(select 1 from public.breaks where time_entry_id=p_id and (start_at<starts or end_at>ends or end_at is null)) then
        raise exception 'Corrected times must contain the recorded breaks' using errcode='PT400';
      end if;
      if exists(select 1 from public.time_entries e where e.user_id=owner_id and e.id<>p_id
        and e.clock_in<ends and coalesce(e.clock_out,'infinity'::timestamptz)>starts) then
        raise exception 'Corrected times overlap another entry' using errcode='PT409';
      end if;
      update public.time_entries set clock_in=starts,clock_out=ends,status='corrected',
        corrected_by=uid,correction_note=note where id=p_id;
    end if;
  else raise exception 'Invalid clock action' using errcode='PT400';
  end if;
  return entry.id;
end $$;
revoke all on function tracker_private.clock_action(text,uuid,jsonb) from public,anon,authenticated;
grant execute on function tracker_private.clock_action(text,uuid,jsonb) to authenticated;
create function public.tracker_clock(p_action text,p_id uuid default null,p_data jsonb default '{}') returns uuid
language sql security invoker set search_path=''
as $$ select tracker_private.clock_action(p_action,p_id,p_data) $$;
revoke all on function public.tracker_clock(text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.tracker_clock(text,uuid,jsonb) to authenticated;

create view public.tracker_entry_view with (security_invoker=true) as
with measured as (
  select e.*, coalesce(b.items,'[]'::jsonb) as breaks,
    greatest(0,floor((extract(epoch from (coalesce(e.clock_out,statement_timestamp())-e.clock_in))-coalesce(b.seconds,0))/60))::int as worked_minutes,
    floor(coalesce(b.seconds,0)/60)::int as break_minutes,
    greatest(0,ceil(coalesce(extract(epoch from (e.clock_in-s.planned_start)),0)/60))::int as late_minutes,
    p.weekly_target_hours*60 as weekly_target_minutes,
    jsonb_build_object('id',p.id,'name',p.name,'role',p.role,'weekly_target_hours',p.weekly_target_hours,'avatar_url',null) as employee,
    case when s.id is not null then to_jsonb(s) end as shift
  from public.time_entries e join public.profiles p on e.user_id=p.id
  left join public.shifts s on s.id=e.shift_id
  left join lateral (
    select jsonb_agg(to_jsonb(raw) order by raw.start_at,raw.id) as items,
      sum(extract(epoch from (coalesce(raw.end_at,e.clock_out,statement_timestamp())-raw.start_at))) as seconds
    from public.breaks raw where raw.time_entry_id=e.id
  ) b on true
), running as (
  select *,sum(worked_minutes) over (partition by user_id,date_trunc('week',clock_in at time zone 'Africa/Cairo')
    order by clock_in,id rows between unbounded preceding and current row) as weekly_minutes_so_far
  from measured
)
select id,user_id,shift_id,clock_in,clock_out,status,corrected_by,correction_note,breaks,worked_minutes,break_minutes,late_minutes,employee,shift,
  (greatest(0,weekly_minutes_so_far-weekly_target_minutes)-greatest(0,weekly_minutes_so_far-worked_minutes-weekly_target_minutes))::int as overtime_minutes,
  exists(select 1 from public.break_rules r where worked_minutes>=r.min_work_minutes and break_minutes<r.required_break_minutes) as break_warning
from running;
revoke all on public.tracker_entry_view from public,anon,authenticated;
grant select on public.tracker_entry_view to authenticated;

do $$ begin
  if exists(select 1 from pg_publication where pubname='supabase_realtime') then
    alter publication supabase_realtime add table public.time_entries, public.breaks;
  end if;
end $$;
