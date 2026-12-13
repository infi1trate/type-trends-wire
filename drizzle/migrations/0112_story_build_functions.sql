-- 1 · For these changes: the latest check, the marks, and the newest live capture of the change's page after p_since.
--     Replaces change_checks_latest_for + library_event_marks + the newest-capture read, each 200 ids a request.
create function public.story_build_checks(p_ids bigint[], p_since timestamptz default null)
returns table (event_id bigint, verdict text, pass_fields text[], fields jsonb, marks jsonb, newest_capture timestamptz)
language sql stable security invoker set search_path = public as $$
  select e.id, c.verdict, c.pass_fields, c.fields,
    (select jsonb_agg(jsonb_build_object('field', m.field, 'kind', m.kind, 'reason', m.reason) order by m.field)
       from public.library_event_marks m where m.event_id = e.id),
    case when p_since is null then null else
      (select max(s.captured_at) from public.library_snapshots s
        where s.source = 'live' and s.domain = e.domain and s.page_type = coalesce(e.page_type, 'home')
          and s.viewport = coalesce(e.viewport, 'desktop') and s.captured_at > p_since) end
  from (select distinct unnest(p_ids) as id) i
  join public.library_events e on e.id = i.id
  left join lateral (select cc.verdict, cc.pass_fields, cc.fields from public.change_checks cc
                     where cc.event_id = e.id order by cc.id desc limit 1) c on true
  order by e.id;
$$;
grant execute on function public.story_build_checks(bigint[], timestamptz) to anon, authenticated, service_role;

-- 2 · The live captures of these brands with the fields the check reads, and the AI tags of home captures of
--     p_tag_domains. Keyset pages by id. Replaces 25 brands a request, then 100 ids, then 200 ids.
create function public.story_build_captures(p_domains text[], p_tag_domains text[], p_after bigint default 0, p_limit integer default 1000)
returns table (id bigint, domain text, page_type text, viewport text, captured_at timestamptz, check_fields jsonb, tags jsonb)
language sql stable security invoker set search_path = public as $$
  with ids as (
    select s.id from public.library_snapshots s
    where s.source = 'live' and s.domain = any(p_domains) and s.id > p_after
    order by s.id limit least(greatest(p_limit, 1), 1000))
  select f.id, f.domain, f.page_type, f.viewport, f.captured_at, f.check_fields,
    case when f.page_type = 'home' and f.domain = any(p_tag_domains)
         then (select t.tags from public.library_tags t where t.snapshot_id = f.id) end
  from ids join public.library_snapshot_fields f on f.id = ids.id
  order by f.id;
$$;
grant execute on function public.story_build_captures(text[], text[], bigint, integer) to anon, authenticated, service_role;

-- 3 · Which of these captures have a carousel first screen: the capture's own flag, or for a live capture
--     without one, the flag of the page's nearest later flagged live capture (carousel.ts inheritedCarousel).
create function public.story_build_carousel(p_ids bigint[])
returns table (id bigint)
language sql stable security invoker set search_path = public as $$
  select c.id from public.library_snapshots c
  where c.id = any(p_ids) and coalesce(
    case when jsonb_typeof(c.signals -> 'layout' -> 'hero_carousel') = 'boolean'
         then (c.signals -> 'layout' -> 'hero_carousel')::boolean end,
    case when c.source = 'live' then (
      select (k.signals -> 'layout' -> 'hero_carousel')::boolean from public.library_snapshots k
      where k.source = 'live' and k.domain = c.domain and k.page_type = c.page_type and k.viewport = c.viewport
        and k.captured_at > c.captured_at and jsonb_typeof(k.signals -> 'layout' -> 'hero_carousel') = 'boolean'
      order by k.captured_at, k.id limit 1) end,
    false)
  order by c.id;
$$;
grant execute on function public.story_build_carousel(bigint[]) to anon, authenticated, service_role;

-- 4 · The identity fields and AI tags of the captures the measured changes cite (rebrands), by id.
create function public.story_build_sides(p_ids bigint[])
returns table (id bigint, captured_at timestamptz, h1 text, body text, theme text, bg text, accent text, palette jsonb,
               hero_media text, archive_url text, lx_h1 text, lx_h2 jsonb, lx_ctas jsonb, tags jsonb)
language sql stable security invoker set search_path = public as $$
  select s.id, s.captured_at,
    s.signals -> 'type' -> 'rendered' -> 'h1' ->> 'family', s.signals -> 'type' -> 'rendered' -> 'body' ->> 'family',
    s.signals -> 'color' ->> 'theme', s.signals -> 'color' ->> 'page_bg', s.signals -> 'color' ->> 'accent',
    s.signals -> 'color' -> 'palette', s.signals -> 'layout' ->> 'hero_media', s.signals -> 'archive' ->> 'wayback_url',
    s.signals -> 'lexicon' ->> 'h1', s.signals -> 'lexicon' -> 'h2', s.signals -> 'lexicon' -> 'ctas',
    (select t.tags from public.library_tags t where t.snapshot_id = s.id)
  from public.library_snapshots s where s.id = any(p_ids)
  order by s.id;
$$;
grant execute on function public.story_build_sides(bigint[]) to anon, authenticated, service_role;

-- 5 · Headline, sub-headline and button labels of these captures (the seasonal check), by id.
create function public.story_build_texts(p_ids bigint[])
returns table (id bigint, lx_h1 text, lx_h2 jsonb, lx_ctas jsonb)
language sql stable security invoker set search_path = public as $$
  select s.id, s.signals -> 'lexicon' ->> 'h1', s.signals -> 'lexicon' -> 'h2', s.signals -> 'lexicon' -> 'ctas'
  from public.library_snapshots s where s.id = any(p_ids)
  order by s.id;
$$;
grant execute on function public.story_build_texts(bigint[]) to anon, authenticated, service_role;

-- 6 · Which of these family names are Google families (instead of reading all 1,940 on every build).
create function public.story_build_google_fonts(p_families text[])
returns table (family text)
language sql stable security invoker set search_path = public as $$
  select distinct f.family from public.font_catalog f
  where f.source = 'google' and lower(f.family) in (select lower(x) from unnest(p_families) x);
$$;
grant execute on function public.story_build_google_fonts(text[]) to anon, authenticated, service_role;