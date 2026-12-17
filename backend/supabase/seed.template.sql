-- Demo fixtures for an isolated Time Tracker project. Render with npm run seed:render.
-- Never apply sample accounts or sample records to a production roster.
do $seed$
declare
  uid uuid; address text; display_name text; role_name text; password_hash text;
  employee_number integer; day_index integer; day_at date; week_start date;
  shift_uid uuid; entry_uid uuid; schedule_start timestamptz; schedule_end timestamptz;
  worked_start timestamptz; worked_end timestamptz; rest_minutes integer;
  manager_uid uuid:='7ac2b2b7-e44e-4f63-9654-67b6674a0006';
  demo_date date:=(now() at time zone 'Africa/Cairo')::date;
begin
  for employee_number in 1..6 loop
    uid:=('7ac2b2b7-e44e-4f63-9654-67b6674a000'||employee_number)::uuid;
    address:=case when employee_number=6 then 'manager@time-tracker.example' else 'employee'||employee_number||'@time-tracker.example' end;
    display_name:=(array['Nour Hassan','Omar Adel','Salma Nabil','Karim Youssef','Mariam Ahmed','Laila Mansour'])[employee_number];
    role_name:=case when employee_number=6 then 'manager' else 'employee' end;
    password_hash:=case when employee_number=6 then '__DEMO_ADMIN_BCRYPT__' else '__DEMO_EMPLOYEE_BCRYPT__' end;
    if password_hash like '__DEMO_%' then raise exception 'Render the seed template before applying it'; end if;
    if exists(select 1 from auth.users u where (lower(u.email)=lower(address) and u.id<>uid) or (u.id=uid and coalesce(lower(u.email),'')<>lower(address))) then
      raise exception 'Demo account identity collision; no demo fixtures were installed';
    end if;
    insert into auth.users(instance_id,id,aud,role,email,encrypted_password,email_confirmed_at,
      confirmation_token,recovery_token,email_change,email_change_token_new,email_change_token_current,
      raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
    values('00000000-0000-0000-0000-000000000000',uid,'authenticated','authenticated',address,password_hash,now(),
      '','','','','', jsonb_build_object('provider','email','providers',array['email'],'role',role_name),
      jsonb_build_object('name',display_name),now(),now())
    on conflict (id) do nothing;
    insert into auth.identities(id,provider_id,user_id,identity_data,provider,last_sign_in_at,created_at,updated_at)
    values(uid,uid::text,uid,jsonb_build_object('sub',uid::text,'email',address,'email_verified',true,'phone_verified',false),'email',now(),now(),now())
    on conflict (provider_id,provider) do nothing;
    update public.profiles set role=role_name,name=display_name where id=uid;
  end loop;

  week_start:=date_trunc('week',now() at time zone 'Africa/Cairo')::date;
  for employee_number in 1..5 loop
    uid:=('7ac2b2b7-e44e-4f63-9654-67b6674a000'||employee_number)::uuid;
    for day_index in 0..13 loop
      if day_index % 7 > 4 then continue; end if;
      day_at:=week_start-14+day_index;
      shift_uid:=md5('tracker-demo-shift-'||day_at||'-'||employee_number)::uuid;
      entry_uid:=md5('tracker-demo-entry-'||day_at||'-'||employee_number)::uuid;
      schedule_start:=(day_at+time '09:00') at time zone 'Africa/Cairo';
      schedule_end:=(day_at+time '17:30') at time zone 'Africa/Cairo';
      worked_start:=schedule_start+make_interval(mins=>case when (employee_number+day_index)%4=0 then 14 else 0 end);
      worked_end:=schedule_end+make_interval(mins=>case when employee_number in (1,3) then 60 else 0 end);
      rest_minutes:=case when (employee_number+day_index)%6=0 then 15 else 30 end;
      insert into public.shifts(id,user_id,planned_start,planned_end,location)
      values(shift_uid,uid,schedule_start,schedule_end,(array['Cairo HQ','New Cairo','Remote','Cairo HQ','New Cairo'])[employee_number])
      on conflict (id) do nothing;
      insert into public.time_entries(id,user_id,shift_id,clock_in,clock_out,status,corrected_by,correction_note)
      values(entry_uid,uid,shift_uid,worked_start,worked_end,
        case when day_index%4=0 then 'pending' when day_index%4=1 then 'corrected' else 'approved' end,
        case when day_index%4=1 then manager_uid end,
        case when day_index%4=1 then 'Confirmed scheduled end time with shift lead.' end)
      on conflict (id) do nothing;
      insert into public.breaks(id,time_entry_id,start_at,end_at)
      values(md5('tracker-demo-break-'||entry_uid)::uuid,entry_uid,
        (day_at+time '13:00') at time zone 'Africa/Cairo',
        ((day_at+time '13:00') at time zone 'Africa/Cairo')+make_interval(mins=>rest_minutes))
      on conflict (id) do nothing;
    end loop;
    -- Add current and future planned shifts without any matching live entries.
    for day_index in 0..6 loop
      day_at:=demo_date+day_index;
      shift_uid:=md5('tracker-demo-shift-'||day_at||'-'||employee_number)::uuid;
      insert into public.shifts(id,user_id,planned_start,planned_end,location)
      values(shift_uid,uid,(day_at+time '09:00') at time zone 'Africa/Cairo',(day_at+time '17:30') at time zone 'Africa/Cairo',
        (array['Cairo HQ','New Cairo','Remote','Cairo HQ','New Cairo'])[employee_number])
      on conflict (id) do nothing;
    end loop;
  end loop;
end $seed$;
