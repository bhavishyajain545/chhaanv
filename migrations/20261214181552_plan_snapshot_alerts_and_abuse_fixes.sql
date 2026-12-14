-- plan snapshot, alerts and abuse fixes (second review)
--
-- 1. plan_snapshot: the plan exactly as the supervisor saw and sent it (work blocks, safe minutes per
--    hour, peak hour, heat-model version). The crew page shows this instead of working the plan out
--    again, so a later change to the heat model cannot change a plan that was already sent.
-- 2. country_code: the site's ISO country code, so the crew page shows the right emergency number.
-- 3. owner_id references the user: deleting an account deletes its plans, and with them their
--    check-ins and share links. NOT VALID because the built-in demo plan belongs to no user;
--    every new or re-owned row is checked.
-- 4. plans_daily_cap takes a per-owner lock, so parallel inserts cannot all slip under the cap.
-- 5. submit_checkin: work is bounded before any pattern matching; invisible and text-direction
--    characters are removed; the same name and status again within 10 minutes is one message;
--    an urgent check-in (unwell, stopped) is refused only past 1000 an hour on one plan, so a
--    flood of fake alerts cannot silence a real one; the retention clean-up skips locked rows and
--    can never undo the check-in it runs after.
-- 6. recent_alerts: the latest unwell/stopped check-in per worker per plan in the last 2 hours,
--    for the supervisor's dashboard, whatever the number of plans or routine check-ins.
-- 7. impact_totals: a crew planned more than once counts once (and once per day in the
--    worker-hours); check-ins are those still kept, i.e. the last 30 days.

alter table public.plans
  add column plan_snapshot jsonb check (
    plan_snapshot is null or (
      jsonb_typeof(plan_snapshot) = 'object'
      and jsonb_typeof(plan_snapshot -> 'blocks') = 'array' and jsonb_array_length(plan_snapshot -> 'blocks') <= 3
      and jsonb_typeof(plan_snapshot -> 'safe') = 'array' and jsonb_array_length(plan_snapshot -> 'safe') = 24
      and pg_column_size(plan_snapshot) < 2000
    )
  ),
  add column country_code text check (country_code is null or country_code ~ '^[A-Z]{2}$');

grant insert (plan_snapshot, country_code) on public.plans to authenticated;

alter table public.plans
  add constraint plans_owner_fk foreign key (owner_id) references auth."user" (id) on delete cascade not valid;

create or replace function public.plans_daily_cap() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  -- one owner's inserts are counted one at a time, so parallel requests cannot all pass the cap
  perform pg_advisory_xact_lock(hashtext('chhaanv.plans_daily_cap'), hashtext(new.owner_id));
  if (select count(*) from public.plans p
        where p.owner_id = new.owner_id and p.created_at > now() - interval '24 hours') >= 40 then
    raise exception 'daily plan limit reached' using errcode = 'P0001';
  end if;
  return new;
end
$$;

create or replace function public.get_shared_plan(p_code text) returns jsonb
  language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'share_code', p.share_code, 'site_name', p.site_name, 'place_name', p.place_name,
    'lat', p.lat, 'lon', p.lon, 'country_code', p.country_code,
    'plan_date', p.plan_date, 'workload', p.workload, 'crew_size', p.crew_size,
    'in_shade', p.in_shade, 'acclimatised', p.acclimatised, 'target_minutes', p.target_minutes,
    'earliest', p.earliest, 'latest', p.latest, 'usual_start', p.usual_start, 'usual_end', p.usual_end,
    'weather', p.weather, 'plan_snapshot', p.plan_snapshot)
  from public.plans p
  where p.share_code = p_code and char_length(p_code) between 8 and 64
$$;

create or replace function public.submit_checkin(p_code text, p_name text, p_status text) returns jsonb
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_plan_id bigint;
  v_owner text;
  v_name text;
  v_urgent boolean;
  v_recent integer;
begin
  if p_code is null or char_length(p_code) not between 8 and 64 then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  select p.id, p.owner_id into v_plan_id, v_owner from public.plans p where p.share_code = p_code;
  if v_plan_id is null then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  if p_status is null or p_status not in ('ok', 'thirsty', 'unwell', 'stopped') then
    return jsonb_build_object('ok', false, 'reason', 'bad_status');
  end if;
  v_urgent := p_status in ('unwell', 'stopped');

  -- bound the work first: nothing longer than this is a name
  v_name := left(coalesce(p_name, ''), 120);
  -- remove control, invisible and text-direction characters, and markup characters
  v_name := regexp_replace(v_name, '[[:cntrl:]\u00AD\u061C\u180E\u200B-\u200F\u2028-\u202E\u2060-\u2064\u2066-\u206F\uFEFF\uFFF9-\uFFFB<>&"''`\\]', '', 'g');
  v_name := btrim(left(regexp_replace(v_name, '\s+', ' ', 'g'), 40));
  if v_name = '' then
    return jsonb_build_object('ok', false, 'reason', 'name_required');
  end if;

  -- the same person sending the same status again within 10 minutes is one message, not two
  if exists (select 1 from public.checkins c
               where c.plan_id = v_plan_id and c.created_at > now() - interval '10 minutes'
                 and c.status = p_status and lower(c.worker_name) = lower(v_name)) then
    return jsonb_build_object('ok', true);
  end if;

  -- Hourly caps per plan, routine and urgent counted apart. 120 routine check-ins an hour is more
  -- than any crew sends. An urgent one is refused only past 1000 an hour, so a flood of fake alerts
  -- cannot silence a real one; even then the worker is told to tell the supervisor directly.
  select count(*) into v_recent from public.checkins c
    where c.plan_id = v_plan_id and c.created_at > now() - interval '1 hour'
      and (c.status in ('unwell', 'stopped')) = v_urgent;
  if v_recent >= (case when v_urgent then 1000 else 120 end) then
    return jsonb_build_object('ok', false, 'reason', 'too_many');
  end if;

  insert into public.checkins (plan_id, worker_name, status) values (v_plan_id, v_name, p_status);

  -- Retention, best effort: at most 500 rows per call, rows another transaction holds are skipped,
  -- and an error here rolls back only the clean-up, never the check-in above.
  begin
    delete from public.checkins c
      where c.id in (select k.id from public.checkins k
                       where k.created_at < now() - interval '30 days'
                       order by k.id limit 500 for update skip locked);
    if v_owner = 'chhaanv-demo' then
      delete from public.checkins c
        where c.id in (select k.id from public.checkins k
                         where k.plan_id = v_plan_id
                         order by k.created_at desc, k.id desc offset 200 limit 500 for update skip locked);
    end if;
  exception when others then
    null;
  end;
  return jsonb_build_object('ok', true);
end
$$;

-- the latest urgent check-in per worker per plan in the last two hours; the caller's own policies apply
create view public.recent_alerts with (security_invoker = true) as
  select distinct on (c.plan_id, lower(c.worker_name))
         c.id, c.plan_id, p.site_name, c.worker_name, c.status, c.created_at
  from public.checkins c
  join public.plans p on p.id = c.plan_id
  where c.status in ('unwell', 'stopped') and c.created_at > now() - interval '2 hours'
  order by c.plan_id, lower(c.worker_name), c.created_at desc;
grant select on public.recent_alerts to authenticated;

-- Totals for the public impact page: sums only, no rows. Counted: plans made for the day they were
-- saved or later (not replays of past days), never the built-in demo plan. A crew (same owner and
-- site name) counts once in the workers, and once per day in the worker-hours, with its largest plan.
create or replace function public.impact_totals() returns jsonb
  language sql stable security definer set search_path = ''
as $$
  with counted as (
    select p.id, p.owner_id, lower(btrim(p.site_name)) as crew, p.plan_date, p.crew_size, p.usual_unsafe_minutes, p.place_name
    from public.plans p
    where p.owner_id <> 'chhaanv-demo'
      and p.plan_date >= (p.created_at at time zone 'utc')::date - 1
  ),
  crew_days as (
    select max(crew_size * usual_unsafe_minutes) as worker_minutes
    from counted group by owner_id, crew, plan_date
  ),
  crews as (
    select max(crew_size) as crew_size from counted group by owner_id, crew
  )
  select jsonb_build_object(
    'plans', (select count(*) from counted),
    'workers', (select coalesce(sum(crew_size), 0) from crews),
    'usual_unsafe_worker_hours', (select coalesce(round(sum(worker_minutes) / 60.0, 1), 0) from crew_days),
    'checkins', (select count(*) from public.checkins c where c.plan_id in (select id from counted)),
    'places', (select count(distinct place_name) from counted))
$$;

-- The demo plan as the current heat model sends it (a single update: see the note on the foreign key).
update public.plans
  set plan_snapshot = '{"v":1,"model":"liljegren2008-hourly-1","blocks":[[5,8],[16,21]],"safe":[60,60,60,60,60,60,60,35,15,0,0,0,0,0,20,25,35,60,60,60,60,60,60,60],"peak":11}'::jsonb,
      country_code = 'IN',
      usual_unsafe_minutes = 378,
      productive_minutes = 430,
      peak_wbgt = 33.5
  where share_code = 'demo-delhi-heatwave' and owner_id = 'chhaanv-demo';
