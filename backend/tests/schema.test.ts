import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const supabaseHarness = `
create role anon;
create role authenticated;
create schema auth;
grant usage on schema auth to authenticated,anon;
create table auth.users(
  instance_id uuid,id uuid primary key,aud text,role text,email text,encrypted_password text,email_confirmed_at timestamptz,
  confirmation_token text,recovery_token text,email_change text,email_change_token_new text,email_change_token_current text,
  raw_app_meta_data jsonb,raw_user_meta_data jsonb,created_at timestamptz,updated_at timestamptz
);
create table auth.identities(
  id uuid primary key,provider_id text,user_id uuid references auth.users(id),identity_data jsonb,provider text,
  last_sign_in_at timestamptz,created_at timestamptz,updated_at timestamptz,unique(provider_id,provider)
);
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
create function auth.jwt() returns jsonb language sql stable as
  $$ select coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb,'{}'::jsonb) $$;
create schema storage;
grant usage on schema storage to authenticated;
create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
create table storage.objects(id uuid default gen_random_uuid(),bucket_id text,name text);
alter table storage.objects enable row level security;
grant select,insert,update,delete on storage.objects to authenticated;
create function storage.foldername(name text) returns text[] language sql immutable as
  $$ select case when position('/' in name)=0 then '{}'::text[] else string_to_array(name,'/') end $$;
create publication supabase_realtime;`;

const employee = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-000000000002';
const admin = '00000000-0000-4000-8000-000000000003';
const today = '00000000-0000-4000-8000-000000000004';

test('real PostgreSQL: private roles, transactional transitions, shift match, correction and approval', async () => {
  const db = await PGlite.create();
  try {
    await db.exec(supabaseHarness);
    const migration = await readFile(new URL('../supabase/migrations/20261217112642_initialize_time_tracker.sql', import.meta.url), 'utf8');
    await db.exec(migration);
    await db.query("insert into auth.users(id,raw_user_meta_data) values ($1,'{\"name\":\"Employee\",\"role\":\"admin\"}'),($2,'{\"name\":\"Other\"}'),($3,'{\"name\":\"Admin\"}')",[employee,other,admin]);
    await db.query("update public.profiles set role='manager' where id=$1",[admin]);
    await db.query("insert into public.shifts(id,user_id,planned_start,planned_end,location) values($1,$2,statement_timestamp()-interval '1 hour',statement_timestamp()+interval '7 hours','Workshop')",[today,employee]);
    const login = async (id:string, role = 'employee') => {
      await db.exec('set role authenticated');
      await db.query("select set_config('request.jwt.claim.sub',$1,false), set_config('request.jwt.claims',$2,false)",[id,JSON.stringify({app_metadata:{role}})]);
    };
    await login(employee);
    assert.equal((await db.query<{role:string}>('select role from public.profiles')).rows[0]?.role,'employee');
    await assert.rejects(db.query("update public.profiles set role='admin'"),{code:'42501'});
    await assert.rejects(db.query("select public.tracker_write_shift(null,'{}')"),{code:'PT403'});
    const first = await db.query<{id:string}>("select public.tracker_clock('clock_in') as id");
    const id=first.rows[0]!.id;
    const matched = await db.query<{shift_id:string}>('select shift_id from public.tracker_entry_view');
    assert.equal(matched.rows[0]?.shift_id,today);
    await assert.rejects(db.query("select public.tracker_clock('clock_in')"),{code:'PT409'});
    await db.query("select public.tracker_clock('break_start',$1)",[id]);
    const started = await db.query<{id:string}>('select id from public.breaks');
    const breakId=started.rows[0]!.id;
    await assert.rejects(db.query("select public.tracker_clock('break_start',$1)",[id]),{code:'PT409'});
    await login(other);
    assert.equal((await db.query('select * from public.tracker_entry_view')).rows.length,0);
    assert.equal((await db.query('select * from public.breaks')).rows.length,0);
    await assert.rejects(db.query("select public.tracker_clock('break_end',$1)",[breakId]),{code:'PT404'});
    await login(employee);
    await db.query("select public.tracker_clock('break_end',$1)",[breakId]);
    await db.query("select public.tracker_clock('clock_out')");
    assert.equal((await db.query<{status:string}>('select status from public.tracker_entry_view')).rows[0]?.status,'pending');
    await login(admin,'manager');
    const completed=await db.query<{clock_in:Date;clock_out:Date}>('select clock_in,clock_out from public.tracker_entry_view');
    const times=completed.rows[0]!;
    const correction={clock_in:new Date(times.clock_in.valueOf()-60000).toISOString(),clock_out:times.clock_out.toISOString(),correction_note:'Recorded arrival confirmed by manager'};
    await db.query("select public.tracker_clock('correct',$1,$2)",[id,correction]);
    const changed=await db.query<{status:string;corrected_by:string}>('select status,corrected_by from public.tracker_entry_view');
    assert.deepEqual(changed.rows,[{status:'corrected',corrected_by:admin}]);
    await db.query("select public.tracker_clock('approve',$1)",[id]);
    assert.equal((await db.query<{status:string}>('select status from public.tracker_entry_view')).rows[0]?.status,'approved');
    await login(employee,'manager');
    await assert.rejects(db.query("select public.tracker_clock('approve',$1)",[id]),{code:'PT403'});
    await db.exec('set role anon');
    await assert.rejects(db.query("select public.tracker_clock('clock_in')"),{code:'42501'});
  } finally { await db.close(); }
});

test('demo seed has 50 completed entries, all review states, overtime and visible late arrivals',async()=>{
  const db=await PGlite.create();
  try {
    await db.exec(supabaseHarness);
    await db.exec(await readFile(new URL('../supabase/migrations/20261217112642_initialize_time_tracker.sql',import.meta.url),'utf8'));
    const template=await readFile(new URL('../supabase/seed.template.sql',import.meta.url),'utf8');
    await assert.rejects(db.exec(template),/Render the seed template/);
    const synthetic=template.replace('__DEMO_EMPLOYEE_BCRYPT__','test-hash-a').replace('__DEMO_ADMIN_BCRYPT__','test-hash-b');
    await db.exec(synthetic);
    await db.exec(synthetic); // Reapplying the same seed leaves the same entries.
    const data=await db.query(`select (select count(*)::int from auth.users) as auth_accounts,
      (select count(*)::int from auth.identities) as identities,
      (select count(*)::int from public.profiles where role='employee') as employees,
      (select count(*)::int from public.time_entries where clock_out is null) as open_entries,
      count(*) filter (where clock_out is not null)::int as closed_entries,
      count(distinct status)::int as statuses,
      bool_or(late_minutes>0) as shows_late,
      bool_or(overtime_minutes>0) as shows_overtime,
      bool_or(break_warning) as shows_break_warning from public.tracker_entry_view`);
    assert.deepEqual(data.rows,[{auth_accounts:6,identities:6,employees:5,open_entries:0,closed_entries:50,statuses:3,shows_late:true,shows_overtime:true,shows_break_warning:true}]);
  } finally { await db.close(); }
});
