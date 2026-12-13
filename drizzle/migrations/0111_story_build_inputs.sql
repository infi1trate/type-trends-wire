-- 1 · Stored build inputs, one row per input. Access as job_runs: RLS on, no policy, service role only.
create table public.story_build_inputs (
  key   text primary key,
  print jsonb not null,
  value jsonb not null,
  at    timestamptz not null default now()
);
alter table public.story_build_inputs enable row level security;
revoke all on table public.story_build_inputs from anon, authenticated;
grant select, insert, update, delete on table public.story_build_inputs to service_role;

-- 2 · One request for every source table's print: rows ever written per table, and the newest row of six.
--     Returns counts, ids and times only. Service role only.
create function public.story_build_sources() returns jsonb
language sql stable security definer set search_path = public, pg_catalog as $$
  select jsonb_build_object(
    'writes', (select coalesce(jsonb_object_agg(relname, n_tup_ins + n_tup_upd + n_tup_del), '{}'::jsonb)
               from pg_stat_user_tables where schemaname = 'public'),
    'newest', jsonb_build_object(
      'library_snapshots',   (select max(id)         from public.library_snapshots),
      'library_tags',        (select max(created_at) from public.library_tags),
      'library_events',      (select max(id)         from public.library_events),
      'change_checks',       (select max(id)         from public.change_checks),
      'library_event_marks', (select max(marked_at)  from public.library_event_marks),
      'change_judged',       (select max(judged_at)  from public.change_judged)));
$$;
revoke execute on function public.story_build_sources() from public, anon, authenticated;
grant execute on function public.story_build_sources() to service_role;

-- 3 · What a forecast run "read" per homepage: the newest live desktop home capture at or before p_at whose AI
--     reading was written at or before p_at, is fresh (not carried), not low confidence and not blocked.
--     Reads only public tables, as the caller (RLS applies).
create function public.story_build_readings(p_at timestamptz)
returns table (domain text, captured_at timestamptz, tags jsonb)
language sql stable security invoker set search_path = public as $$
  select distinct on (s.domain) s.domain, s.captured_at, t.tags
  from public.library_snapshots s
  join public.library_tags t on t.snapshot_id = s.id
  where s.source = 'live' and s.page_type = 'home' and s.viewport = 'desktop'
    and s.captured_at <= p_at and t.created_at <= p_at
    and jsonb_typeof(t.tags) = 'object'
    and t.carried_from is null
    and not coalesce(t.tags -> 'low_confidence' = 'true'::jsonb, false)
    and (t.tags -> 'blocked_reason' is null or t.tags -> 'blocked_reason' in ('null'::jsonb, '""'::jsonb))
  order by s.domain, s.captured_at desc, s.id;
$$;
grant execute on function public.story_build_readings(timestamptz) to anon, authenticated, service_role;