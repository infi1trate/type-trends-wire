alter table public.read_record_checks
  add column if not exists print jsonb,
  add column if not exists scratch_at timestamptz;

create function public.read_record_sources() returns jsonb
language sql stable security definer set search_path to 'public','pg_catalog' as $$
  select public.story_build_sources() || jsonb_build_object('sites',
    (select jsonb_build_object('n', count(*), 'print', md5(coalesce(string_agg(s::text, ',' order by s.domain), '')))
     from public.library_sites s));
$$;
revoke all on function public.read_record_sources() from public, anon, authenticated;
grant execute on function public.read_record_sources() to service_role;

create function public.study_capture_stamps(p_domain text default '', p_source text default '', p_limit integer default 1000)
returns table(domain text, source text, ids bigint[], ats timestamptz[])
language sql stable security invoker set search_path to 'public' as $$
  select s.domain, s.source, array_agg(s.id order by s.id), array_agg(s.captured_at order by s.id)
  from public.library_snapshots s
  where s.page_type = 'home' and s.viewport = 'desktop' and (s.domain, s.source) > (p_domain, p_source)
  group by s.domain, s.source order by s.domain, s.source
  limit least(greatest(p_limit, 1), 1000);
$$;

create function public.study_snaps(p_ids bigint[])
returns table(id bigint, skeleton boolean, palette jsonb)
language sql stable security invoker set search_path to 'public' as $$
  select s.id,
    (s.signals->'skeleton'->0) is not null and jsonb_typeof(s.signals->'skeleton'->0) <> 'null',
    s.signals->'color'->'palette'
  from public.library_snapshots s where s.id = any(p_ids) order by s.id;
$$;
grant execute on function public.study_capture_stamps(text, text, integer) to anon, authenticated, service_role;
grant execute on function public.study_snaps(bigint[]) to anon, authenticated, service_role;