-- create plans and checkins
-- Chhaanv: saved heat-safe shift plans, shared with a crew by an unguessable code,
-- and one-tap check-ins from workers who have no account.

create table public.plans (
  id            bigint generated always as identity primary key,
  owner_id      text not null default auth.uid(),
  share_code    text not null unique default replace(gen_random_uuid()::text, '-', ''),
  site_name     text not null check (char_length(site_name) between 1 and 80),
  place_name    text not null check (char_length(place_name) between 1 and 120),
  lat           double precision not null check (lat between -90 and 90),
  lon           double precision not null check (lon between -180 and 180),
  plan_date     date not null,
  workload      text not null check (workload in ('light', 'moderate', 'heavy', 'very_heavy')),
  crew_size     integer not null check (crew_size between 1 and 500),
  in_shade      boolean not null default false,
  acclimatised  boolean not null default true,
  target_minutes integer not null check (target_minutes between 30 and 960),
  earliest      smallint not null check (earliest between 0 and 23),
  latest        smallint not null check (latest between 1 and 24),
  usual_start   smallint not null check (usual_start between 0 and 23),
  usual_end     smallint not null check (usual_end between 1 and 24),
  -- the hourly weather the plan was made from, so the crew always sees the same plan
  weather       jsonb not null check (
    jsonb_typeof(weather) = 'object'
    and jsonb_typeof(weather -> 't') = 'array'  and jsonb_array_length(weather -> 't') = 24
    and jsonb_typeof(weather -> 'rh') = 'array' and jsonb_array_length(weather -> 'rh') = 24
    and jsonb_typeof(weather -> 'tw') = 'array' and jsonb_array_length(weather -> 'tw') = 24
    and jsonb_typeof(weather -> 'sr') = 'array' and jsonb_array_length(weather -> 'sr') = 24
    and jsonb_typeof(weather -> 'ws') = 'array' and jsonb_array_length(weather -> 'ws') = 24
    and pg_column_size(weather) < 4000
  ),
  -- outcome numbers computed by the planner, kept for the impact page
  usual_unsafe_minutes integer not null check (usual_unsafe_minutes between 0 and 1440),
  productive_minutes   integer not null check (productive_minutes between 0 and 960),
  peak_wbgt     numeric(4, 1) not null check (peak_wbgt between -20 and 60),
  created_at    timestamptz not null default now(),
  check (latest > earliest),
  check (usual_end > usual_start),
  -- the outcome numbers come from the browser: keep them inside what the plan's own hours allow
  check (usual_unsafe_minutes <= (usual_end - usual_start) * 60),
  check (productive_minutes <= (latest - earliest) * 60)
);
create index plans_owner_idx on public.plans (owner_id, created_at desc);

alter table public.plans enable row level security;
create policy "plans_select_own" on public.plans for select
  to authenticated using ((select auth.uid()) = owner_id);
create policy "plans_insert_own" on public.plans for insert
  to authenticated with check ((select auth.uid()) = owner_id);
create policy "plans_delete_own" on public.plans for delete
  to authenticated using ((select auth.uid()) = owner_id);

-- One supervisor cannot plausibly need more plans than this in a day; it also bounds what a
-- throwaway account can add to the public totals.
create function public.plans_daily_cap() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  if (select count(*) from public.plans p
        where p.owner_id = new.owner_id and p.created_at > now() - interval '24 hours') >= 40 then
    raise exception 'daily plan limit reached' using errcode = 'P0001';
  end if;
  return new;
end
$$;
create trigger plans_daily_cap before insert on public.plans
  for each row execute function public.plans_daily_cap();

-- owner_id and share_code always come from their defaults: no column grant for them
grant select, delete on public.plans to authenticated;
grant insert (site_name, place_name, lat, lon, plan_date, workload, crew_size, in_shade, acclimatised,
              target_minutes, earliest, latest, usual_start, usual_end, weather,
              usual_unsafe_minutes, productive_minutes, peak_wbgt)
  on public.plans to authenticated;

create table public.checkins (
  id          bigint generated always as identity primary key,
  plan_id     bigint not null references public.plans (id) on delete cascade,
  worker_name text not null check (char_length(worker_name) between 1 and 40),
  status      text not null check (status in ('ok', 'thirsty', 'unwell', 'stopped')),
  created_at  timestamptz not null default now()
);
create index checkins_plan_idx on public.checkins (plan_id, created_at desc);

alter table public.checkins enable row level security;
-- a supervisor reads the check-ins of their own plans; nobody writes the table directly
create policy "checkins_select_plan_owner" on public.checkins for select to authenticated using (
  exists (select 1 from public.plans p where p.id = checkins.plan_id and p.owner_id = (select auth.uid()))
);
grant select on public.checkins to authenticated;

-- ---------------------------------------------------------------------------
-- Public, deliberately narrow doors. Workers have no account, so the share code
-- (122 random bits) is the capability. Each function returns or accepts only
-- what a person holding the code may see or do.
-- ---------------------------------------------------------------------------

create function public.get_shared_plan(p_code text) returns jsonb
  language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'share_code', p.share_code, 'site_name', p.site_name, 'place_name', p.place_name,
    'plan_date', p.plan_date, 'workload', p.workload, 'crew_size', p.crew_size,
    'in_shade', p.in_shade, 'acclimatised', p.acclimatised, 'target_minutes', p.target_minutes,
    'earliest', p.earliest, 'latest', p.latest, 'usual_start', p.usual_start, 'usual_end', p.usual_end,
    'weather', p.weather)
  from public.plans p
  where p.share_code = p_code and char_length(p_code) between 8 and 64
$$;
revoke execute on function public.get_shared_plan(text) from public;
grant execute on function public.get_shared_plan(text) to anon, authenticated;

create function public.submit_checkin(p_code text, p_name text, p_status text) returns jsonb
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_plan_id bigint;
  v_name text;
  v_recent integer;
begin
  if p_code is null or char_length(p_code) not between 8 and 64 then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  select p.id into v_plan_id from public.plans p where p.share_code = p_code;
  if v_plan_id is null then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  if p_status is null or p_status not in ('ok', 'thirsty', 'unwell', 'stopped') then
    return jsonb_build_object('ok', false, 'reason', 'bad_status');
  end if;
  -- keep letters, digits, spaces and a few name marks; drop control characters and markup
  v_name := btrim(regexp_replace(coalesce(p_name, ''), '[[:cntrl:]<>&"''`\\]', '', 'g'));
  v_name := btrim(left(regexp_replace(v_name, '\s+', ' ', 'g'), 40));
  if v_name = '' then
    return jsonb_build_object('ok', false, 'reason', 'name_required');
  end if;
  -- A crew cannot plausibly send more than this in an hour; it stops a script from flooding a
  -- supervisor. Routine and urgent check-ins are counted apart, so a flood of "ok" taps can
  -- never block someone who needs to say they are unwell.
  select count(*) into v_recent from public.checkins c
    where c.plan_id = v_plan_id and c.created_at > now() - interval '1 hour'
      and (c.status in ('unwell', 'stopped')) = (p_status in ('unwell', 'stopped'));
  if v_recent >= 120 then
    return jsonb_build_object('ok', false, 'reason', 'too_many');
  end if;
  insert into public.checkins (plan_id, worker_name, status) values (v_plan_id, v_name, p_status);
  return jsonb_build_object('ok', true);
end
$$;
revoke execute on function public.submit_checkin(text, text, text) from public;
grant execute on function public.submit_checkin(text, text, text) to anon, authenticated;

-- counts only: names stay with the supervisor
create function public.crew_status(p_code text) returns jsonb
  language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'ok', count(*) filter (where c.status = 'ok'),
    'thirsty', count(*) filter (where c.status = 'thirsty'),
    'unwell', count(*) filter (where c.status = 'unwell'),
    'stopped', count(*) filter (where c.status = 'stopped'),
    'last_at', max(c.created_at))
  from public.plans p
  left join public.checkins c on c.plan_id = p.id and c.created_at > now() - interval '18 hours'
  where p.share_code = p_code and char_length(p_code) between 8 and 64
  group by p.id
$$;
revoke execute on function public.crew_status(text) from public;
grant execute on function public.crew_status(text) to anon, authenticated;

-- Totals for the public impact page: sums only, no rows. Counted: plans made for the day they
-- were saved or later (not replays of past days), and never the built-in demo plan.
create function public.impact_totals() returns jsonb
  language sql stable security definer set search_path = ''
as $$
  with counted as (
    select p.id, p.crew_size, p.usual_unsafe_minutes, p.place_name
    from public.plans p
    where p.owner_id <> 'chhaanv-demo'
      and p.plan_date >= (p.created_at at time zone 'utc')::date - 1
  )
  select jsonb_build_object(
    'plans', (select count(*) from counted),
    'workers', (select coalesce(sum(crew_size), 0) from counted),
    'usual_unsafe_worker_hours', (select coalesce(round(sum(crew_size * usual_unsafe_minutes) / 60.0, 1), 0) from counted),
    'checkins', (select count(*) from public.checkins c where c.plan_id in (select id from counted)),
    'places', (select count(distinct place_name) from counted))
$$;
revoke execute on function public.impact_totals() from public;
grant execute on function public.impact_totals() to anon, authenticated;

-- A demo plan every environment has, so the crew page can be tried without an account:
-- New Delhi on 29 May 2024, the peak of the 2024 heat wave (Open-Meteo historical data, CC BY 4.0).
insert into public.plans (owner_id, share_code, site_name, place_name, lat, lon, plan_date, workload, crew_size,
  in_shade, acclimatised, target_minutes, earliest, latest, usual_start, usual_end, weather,
  usual_unsafe_minutes, productive_minutes, peak_wbgt)
values ('chhaanv-demo', 'demo-delhi-heatwave', 'Demo site: road repair crew', 'New Delhi, India', 28.61, 77.21,
  '2024-05-29', 'moderate', 12, false, true, 420, 5, 21, 9, 17,
  '{"t":[32.5,31.7,31.1,31.5,33.3,32.9,34.5,37.1,38.1,39.2,41.1,43.1,44.6,45.6,45.7,45.6,45.7,44.9,41.6,38.8,38.2,38.7,36.8,34.5],"rh":[16,17,17,16,18,22,29,29,30,29,25,20,16,12,10,9,9,9,21,17,16,12,13,17],"tw":[16.2,16.1,15.9,15.7,17.7,18.6,21.4,23.3,24.5,25.0,25.1,24.8,24.2,22.7,21.6,21.3,21.2,20.8,24.0,20.9,19.8,18.4,18.0,18.0],"sr":[0.0,0.0,0.0,0.0,0.0,0.0,42.0,174.0,358.0,546.0,705.0,818.0,872.0,767.0,635.0,552.0,430.0,278.0,20.0,8.0,0.0,0.0,0.0,0.0],"ws":[5.9,6.6,9.0,10.6,13.6,12.7,11.2,14.4,15.3,8.8,9.6,10.5,11.3,13.7,16.2,17.9,12.4,11.0,2.6,8.6,11.7,9.9,8.4,10.5]}'::jsonb, 440, 270, 34.9);
