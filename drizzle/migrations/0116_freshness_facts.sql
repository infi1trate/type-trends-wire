create function public.freshness_facts(vanguard_prefix text)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  with ok as (
    select r.id, r.computed_at, r.panel_step_id from public.forecast_runs r where r.status = 'ok' order by r.id desc limit 20
  ), last_ind as (
    select o.run_id, o.captured_at from public.outside_series o order by o.captured_at desc limit 1
  )
  select jsonb_build_object(
    'health', public.health_facts(),
    'wire', (select jsonb_build_object('started_at', i.started_at, 'finished_at', i.finished_at) from public.ingest_runs i where i.job = 'ingest-wire' order by i.started_at desc limit 1),
    'gfonts', (select jsonb_build_object('started_at', i.started_at, 'finished_at', i.finished_at) from public.ingest_runs i where i.job = 'ingest-gfonts' order by i.started_at desc limit 1),
    'producthunt', (select jsonb_build_object('started_at', i.started_at, 'finished_at', i.finished_at) from public.ingest_runs i where i.job = 'ingest-producthunt' order by i.started_at desc limit 1),
    'ok_runs', coalesce((select jsonb_agg(jsonb_build_object('id', ok.id, 'computed_at', ok.computed_at, 'panel_step_id', ok.panel_step_id) order by ok.id desc) from ok), '[]'::jsonb),
    'run_outputs', coalesce((select jsonb_agg(x.run_id) from (
        select b.run_id from public.weekly_briefs b where b.run_id in (select ok.id from ok)
        union all
        select c.run_id from public.chart_cards c where c.run_id in (select ok.id from ok)
        union all
        select ok.id from ok where exists (select 1 from public.forecast_calls fc where fc.run_id = ok.id)
      ) x), '[]'::jsonb),
    'job_steps', coalesce((select jsonb_agg(to_jsonb(s) order by s.queued_at desc) from (select js.* from public.job_steps js order by js.queued_at desc limit 60) s), '[]'::jsonb),
    'story_at', (select st.created_at from public.stories st order by st.created_at desc limit 1),
    'crop_seen_at', (select sc.last_seen_at from public.site_crops sc order by sc.last_seen_at desc limit 1),
    'vanguard_at', (select ls.received_at from public.library_snapshots ls where ls.source = 'live' and ls.run_id like vanguard_prefix || '%' order by ls.received_at desc limit 1),
    'indicators', coalesce((select jsonb_build_object('last_run_at', l.captured_at, 'points', (select count(*) from public.outside_series o where o.run_id = l.run_id)) from last_ind l), jsonb_build_object('last_run_at', null, 'points', 0))
  );
$$;

grant execute on function public.freshness_facts(text) to anon, authenticated, service_role;

create index if not exists site_crops_last_seen_at_idx on public.site_crops (last_seen_at desc);