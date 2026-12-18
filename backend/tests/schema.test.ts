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

const hardeningMigration = () =>
  readFile(
    new URL(
      '../supabase/migrations/20261218020715_harden_time_tracker_invariants.sql',
      import.meta.url,
    ),
    'utf8',
  );

const employee = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-000000000002';
const admin = '00000000-0000-4000-8000-000000000003';
const today = '00000000-0000-4000-8000-000000000004';

test('real PostgreSQL: private roles, transactional transitions, shift match, correction and approval', async () => {
  const db = await PGlite.create();
  try {
    await db.exec(supabaseHarness);
    const migration = await readFile(
      new URL(
        '../supabase/migrations/20261217112642_initialize_time_tracker.sql',
        import.meta.url,
      ),
      'utf8',
    );
    await db.exec(migration);
    await db.exec(await hardeningMigration());
    await db.query(
      'insert into auth.users(id,raw_user_meta_data) values ($1,\'{"name":"Employee","role":"admin"}\'),($2,\'{"name":"Other"}\'),($3,\'{"name":"Admin"}\')',
      [employee, other, admin],
    );
    await db.query("update public.profiles set role='manager' where id=$1", [
      admin,
    ]);
    await db.query(
      "insert into public.shifts(id,user_id,planned_start,planned_end,location) values($1,$2,statement_timestamp()-interval '1 hour',statement_timestamp()+interval '7 hours','Workshop')",
      [today, employee],
    );
    const login = async (id: string, role = 'employee') => {
      await db.exec('set role authenticated');
      await db.query(
        "select set_config('request.jwt.claim.sub',$1,false), set_config('request.jwt.claims',$2,false)",
        [id, JSON.stringify({ app_metadata: { role } })],
      );
    };
    await login(employee);
    assert.equal(
      (await db.query<{ role: string }>('select role from public.profiles'))
        .rows[0]?.role,
      'employee',
    );
    await assert.rejects(db.query("update public.profiles set role='admin'"), {
      code: '42501',
    });
    await assert.rejects(
      db.query("select public.tracker_write_shift(null,'{}')"),
      { code: 'PT403' },
    );
    const first = await db.query<{ id: string }>(
      "select public.tracker_clock('clock_in') as id",
    );
    const id = first.rows[0]!.id;
    const matched = await db.query<{ shift_id: string }>(
      'select shift_id from public.tracker_entry_view',
    );
    assert.equal(matched.rows[0]?.shift_id, today);
    await assert.rejects(db.query("select public.tracker_clock('clock_in')"), {
      code: 'PT409',
    });
    await db.query("select public.tracker_clock('break_start',$1)", [id]);
    const started = await db.query<{ id: string }>(
      'select id from public.breaks',
    );
    const breakId = started.rows[0]!.id;
    await assert.rejects(
      db.query("select public.tracker_clock('break_start',$1)", [id]),
      { code: 'PT409' },
    );
    await login(other);
    assert.equal(
      (await db.query('select * from public.tracker_entry_view')).rows.length,
      0,
    );
    assert.equal(
      (await db.query('select * from public.breaks')).rows.length,
      0,
    );
    await assert.rejects(
      db.query("select public.tracker_clock('break_end',$1)", [breakId]),
      { code: 'PT404' },
    );
    await login(employee);
    await db.query("select public.tracker_clock('break_end',$1)", [breakId]);
    await db.query("select public.tracker_clock('clock_out')");
    assert.equal(
      (
        await db.query<{ status: string }>(
          'select status from public.tracker_entry_view',
        )
      ).rows[0]?.status,
      'pending',
    );
    await login(admin, 'manager');
    const completed = await db.query<{ clock_in: Date; clock_out: Date }>(
      'select clock_in,clock_out from public.tracker_entry_view',
    );
    const times = completed.rows[0]!;
    const correction = {
      clock_in: new Date(times.clock_in.valueOf() - 60000).toISOString(),
      clock_out: times.clock_out.toISOString(),
      correction_note: 'Recorded arrival confirmed by manager',
    };
    await db.query("select public.tracker_clock('correct',$1,$2)", [
      id,
      correction,
    ]);
    const changed = await db.query<{ status: string; corrected_by: string }>(
      'select status,corrected_by from public.tracker_entry_view',
    );
    assert.deepEqual(changed.rows, [
      { status: 'corrected', corrected_by: admin },
    ]);
    await db.query("select public.tracker_clock('approve',$1)", [id]);
    assert.equal(
      (
        await db.query<{ status: string }>(
          'select status from public.tracker_entry_view',
        )
      ).rows[0]?.status,
      'approved',
    );
    await login(employee, 'manager');
    await assert.rejects(
      db.query("select public.tracker_clock('approve',$1)", [id]),
      { code: 'PT403' },
    );
    await db.exec('set role anon');
    await assert.rejects(db.query("select public.tracker_clock('clock_in')"), {
      code: '42501',
    });
  } finally {
    await db.close();
  }
});

test('demo seed has 50 completed entries, all review states, overtime and visible late arrivals', async () => {
  const db = await PGlite.create();
  try {
    await db.exec(supabaseHarness);
    await db.exec(
      await readFile(
        new URL(
          '../supabase/migrations/20261217112642_initialize_time_tracker.sql',
          import.meta.url,
        ),
        'utf8',
      ),
    );
    const template = await readFile(
      new URL('../supabase/seed.template.sql', import.meta.url),
      'utf8',
    );
    await assert.rejects(db.exec(template), /Render the seed template/);
    const synthetic = template
      .replace('__DEMO_EMPLOYEE_BCRYPT__', 'test-hash-a')
      .replace('__DEMO_ADMIN_BCRYPT__', 'test-hash-b');
    await db.exec(synthetic);
    await db.exec(synthetic); // Reapplying the same seed leaves the same entries.
    const before = (
      await db.query(
        'select id,worked_minutes,break_minutes,late_minutes,overtime_minutes from public.tracker_entry_view order by id',
      )
    ).rows;
    await db.exec(await hardeningMigration());
    const after = (
      await db.query(
        'select id,worked_minutes,break_minutes,late_minutes,overtime_minutes from public.tracker_entry_view order by id',
      )
    ).rows;
    assert.deepEqual(after, before);
    await db.exec('set enable_seqscan = off');
    const fullPlan = (
      await db.query(`explain (format json) select * from public.tracker_entry_view
      where clock_in >= '2026-12-01T00:00:00Z' and clock_in < '2026-12-02T00:00:00Z' order by clock_in limit 5`)
    ).rows;
    const plan = JSON.stringify(fullPlan);
    assert.match(plan, /entries_clock/);
    assert.match(plan, /Index Cond.{0,150}clock_in/);
    assert.doesNotMatch(plan, /WindowAgg/);
    const data =
      await db.query(`select (select count(*)::int from auth.users) as auth_accounts,
      (select count(*)::int from auth.identities) as identities,
      (select count(*)::int from public.profiles where role='employee') as employees,
      (select count(*)::int from public.time_entries where clock_out is null) as open_entries,
      count(*) filter (where clock_out is not null)::int as closed_entries,
      count(distinct status)::int as statuses,
      bool_or(late_minutes>0) as shows_late,
      bool_or(overtime_minutes>0) as shows_overtime,
      bool_or(break_warning) as shows_break_warning from public.tracker_entry_view`);
    assert.deepEqual(data.rows, [
      {
        auth_accounts: 6,
        identities: 6,
        employees: 5,
        open_entries: 0,
        closed_entries: 50,
        statuses: 3,
        shows_late: true,
        shows_overtime: true,
        shows_break_warning: true,
      },
    ]);
  } finally {
    await db.close();
  }
});

test('Time Tracker hardening: missed clock-out, forgotten break and privileged Storage constraints', async () => {
  const db = await PGlite.create();
  try {
    await db.exec(supabaseHarness);
    await db.exec(
      await readFile(
        new URL(
          '../supabase/migrations/20261217112642_initialize_time_tracker.sql',
          import.meta.url,
        ),
        'utf8',
      ),
    );
    const open = '00000000-0000-4000-8000-000000000111';
    const closed = '00000000-0000-4000-8000-000000000112';
    const explicit = '00000000-0000-4000-8000-000000000113';
    await db.query('insert into auth.users(id) values ($1),($2),($3)', [
      employee,
      other,
      admin,
    ]);
    await db.query("update public.profiles set role='manager' where id=$1", [
      admin,
    ]);
    await db.query(
      `insert into public.time_entries(id,user_id,clock_in,clock_out)
      values ($1,$4,'2026-11-01 08:00Z',null),($2,$5,'2026-11-02 08:00Z','2026-11-02 20:00Z'),
      ($3,$5,'2026-11-03 08:00Z','2026-11-03 18:00Z')`,
      [open, closed, explicit, employee, other],
    );
    await db.query(
      `insert into public.breaks(time_entry_id,start_at,end_at)
      values ($1,'2026-11-01 12:00Z',null),($2,'2026-11-02 12:00Z','2026-11-02 20:00Z'),
      ($3,'2026-11-03 12:00Z','2026-11-03 15:00Z')`,
      [open, closed, explicit],
    );
    await db.exec(await hardeningMigration());
    const login = async (id: string, role = 'employee') => {
      await db.exec('set role authenticated');
      await db.query(
        "select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claims',$2,false)",
        [id, JSON.stringify({ app_metadata: { role } })],
      );
    };
    const update = (id: string, day: string, out: string) =>
      db.query("select public.tracker_clock('correct',$1,$2)", [
        id,
        {
          clock_in: day + 'T08:00:00Z',
          clock_out: day + 'T' + out + ':00Z',
          correction_note: 'Supervisor adjusted forgotten clock-out',
        },
      ]);
    await login(employee);
    await assert.rejects(update(open, '2026-11-01', '13:00'), {
      code: 'PT403',
    });
    await assert.rejects(
      db.query(
        "insert into storage.objects(bucket_id,name) values ('tracker-avatars',$1)",
        [employee + '/arbitrary.png'],
      ),
      { code: '42501' },
    );
    await assert.rejects(
      db.query(
        "insert into storage.objects(bucket_id,name) values ('tracker-avatars',$1)",
        [other + '/avatar.png'],
      ),
      { code: '42501' },
    );
    await db.query(
      "insert into storage.objects(bucket_id,name) values ('tracker-avatars',$1)",
      [employee + '/avatar.png'],
    );
    await assert.rejects(
      db.query(
        "insert into storage.objects(bucket_id,name) values ('tracker-exports',$1)",
        [employee + '/latest.csv'],
      ),
      { code: '42501' },
    );
    await login(admin, 'manager');
    await assert.rejects(
      db.query("select public.tracker_clock('approve',$1)", [open]),
      { code: 'PT409' },
    );
    await assert.rejects(update(open, '2026-11-01', '11:30'), {
      code: 'PT400',
    });
    await update(open, '2026-11-01', '13:00');
    await update(closed, '2026-11-02', '14:00');
    await assert.rejects(update(explicit, '2026-11-03', '14:00'), {
      code: 'PT400',
    });
    await db.query("select public.tracker_clock('approve',$1)", [open]);
    const result = await db.query<{
      status: string;
      end_matches: boolean;
      clock_out: Date;
    }>(
      `select e.status,b.end_at=e.clock_out as end_matches,e.clock_out from public.time_entries e
      join public.breaks b on b.time_entry_id=e.id order by e.clock_in`,
    );
    assert.deepEqual(
      result.rows.map((x) => [
        x.status,
        x.end_matches,
        x.clock_out.toISOString(),
      ]),
      [
        ['approved', true, '2026-11-01T13:00:00.000Z'],
        ['corrected', true, '2026-11-02T14:00:00.000Z'],
        ['pending', false, '2026-11-03T18:00:00.000Z'],
      ],
    );
    await assert.rejects(
      db.query(
        "insert into storage.objects(bucket_id,name) values ('tracker-exports',$1)",
        [admin + '/anything.csv'],
      ),
      { code: '42501' },
    );
    await db.query(
      "insert into storage.objects(bucket_id,name) values ('tracker-exports',$1)",
      [admin + '/latest.csv'],
    );
    assert.equal(
      (
        await db.query(
          'update storage.objects set id=gen_random_uuid() where name=$1 returning id',
          [admin + '/latest.csv'],
        )
      ).rows.length,
      1,
    );
  } finally {
    await db.close();
  }
});

test('Cairo midnight assignment, shift reuse, overlap guard, and historical lateness', async () => {
  const db = await PGlite.create();
  try {
    await db.exec(supabaseHarness);
    await db.exec(
      await readFile(
        new URL(
          '../supabase/migrations/20261217112642_initialize_time_tracker.sql',
          import.meta.url,
        ),
        'utf8',
      ),
    );
    await db.exec(await hardeningMigration());
    await db.query('insert into auth.users(id) values ($1),($2)', [
      employee,
      admin,
    ]);
    await db.query("update public.profiles set role='manager' where id=$1", [
      admin,
    ]);
    const previous = '00000000-0000-4000-8000-000000000211';
    const next = '00000000-0000-4000-8000-000000000212';
    await db.query(
      `insert into public.shifts(id,user_id,planned_start,planned_end,location)
      values ($1,$3,'2026-12-01 06:00Z','2026-12-01 14:00Z','Workshop'),
      ($2,$3,'2026-12-01 22:05Z','2026-12-02 02:00Z','Workshop')`,
      [previous, next, employee],
    );
    const choose = async () =>
      (
        await db.query<{ shift_id: string }>(
          "select shift_id from tracker_private.shift_for_punch($1,'2026-12-01 21:55Z')",
          [employee],
        )
      ).rows[0]?.shift_id;
    assert.equal(await choose(), next); // 23:55 Cairo sees the next day's 00:05 shift.
    await db.query(
      `insert into public.time_entries(user_id,shift_id,clock_in,clock_out)
      values ($1,$2,'2026-12-01 22:15Z','2026-12-01 23:00Z')`,
      [employee, next],
    );
    assert.equal(await choose(), undefined);
    await db.exec('set role authenticated');
    await db.query(
      "select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claims',$2,false)",
      [admin, JSON.stringify({ app_metadata: { role: 'manager' } })],
    );
    const write = (id: string | null, data: object) =>
      db.query('select public.tracker_write_shift($1,$2)', [id, data]);
    await assert.rejects(
      write(null, {
        user_id: employee,
        planned_start: '2026-12-01T23:00:00Z',
        planned_end: '2026-12-02T03:00:00Z',
        location: 'Workshop',
      }),
      { code: 'PT409' },
    );
    await write(null, {
      user_id: employee,
      planned_start: '2026-12-02T02:00:00Z',
      planned_end: '2026-12-02T05:00:00Z',
      location: 'Workshop',
    });
    await write(next, {
      planned_start: '2026-12-01T22:10:00Z',
      status: 'cancelled',
    });
    assert.deepEqual(
      (await db.query('select late_minutes from public.tracker_entry_view'))
        .rows,
      [{ late_minutes: 10 }],
    );
  } finally {
    await db.close();
  }
});
