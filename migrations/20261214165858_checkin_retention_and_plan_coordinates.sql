-- checkin retention and plan coordinates
--
-- 1. The crew page now needs the place's coordinates: the heat model works out the position of
--    the sun for each hour. get_shared_plan returns lat and lon (the town's coordinates from the
--    place search, already implied by place_name).
-- 2. Check-ins are operational messages, not records: they are deleted after 30 days, and the
--    public demo plan keeps only its latest 200. There are no scheduled jobs on this backend, so
--    the clean-up runs inside submit_checkin, which is the only way a check-in is written.
-- 3. The demo plan gets the surface pressure and UTC offset the model uses, and its outcome
--    numbers are brought in line with the current model.

create index checkins_created_idx on public.checkins (created_at);

create or replace function public.get_shared_plan(p_code text) returns jsonb
  language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'share_code', p.share_code, 'site_name', p.site_name, 'place_name', p.place_name,
    'lat', p.lat, 'lon', p.lon,
    'plan_date', p.plan_date, 'workload', p.workload, 'crew_size', p.crew_size,
    'in_shade', p.in_shade, 'acclimatised', p.acclimatised, 'target_minutes', p.target_minutes,
    'earliest', p.earliest, 'latest', p.latest, 'usual_start', p.usual_start, 'usual_end', p.usual_end,
    'weather', p.weather)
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

  -- retention: nothing older than 30 days anywhere, and at most the latest 200 rows on the demo plan
  delete from public.checkins c where c.created_at < now() - interval '30 days';
  if v_owner = 'chhaanv-demo' then
    delete from public.checkins c
      where c.plan_id = v_plan_id
        and c.id not in (select k.id from public.checkins k where k.plan_id = v_plan_id order by k.created_at desc, k.id desc limit 200);
  end if;
  return jsonb_build_object('ok', true);
end
$$;

update public.plans
  set weather = weather || jsonb_build_object('off', 19800, 'p', '[968.4,968.5,968.8,968.7,969.4,969.8,970.5,971.2,971.4,972.0,972.0,971.6,971.1,970.6,970.1,969.7,969.2,969.1,968.8,970.0,970.7,970.9,970.9,970.9]'::jsonb),
      usual_unsafe_minutes = 390,
      productive_minutes = 430,
      peak_wbgt = 33.5
  where share_code = 'demo-delhi-heatwave' and owner_id = 'chhaanv-demo';
