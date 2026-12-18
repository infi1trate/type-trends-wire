CREATE FUNCTION public.story_build_sides_v2(p_ids bigint[])
 RETURNS TABLE(id bigint, captured_at timestamp with time zone, h1 text, body text, theme text, bg text, accent text, palette jsonb, hero_media text, archive_url text, lx_h1 text, lx_h2 jsonb, lx_ctas jsonb, tags jsonb)
 LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO 'public'
AS $function$
  select s.id, s.captured_at,
    x.j -> 'type' -> 'rendered' -> 'h1' ->> 'family', x.j -> 'type' -> 'rendered' -> 'body' ->> 'family',
    x.j -> 'color' ->> 'theme', x.j -> 'color' ->> 'page_bg', x.j -> 'color' ->> 'accent',
    x.j -> 'color' -> 'palette', x.j -> 'layout' ->> 'hero_media', x.j -> 'archive' ->> 'wayback_url',
    x.j -> 'lexicon' ->> 'h1', x.j -> 'lexicon' -> 'h2', x.j -> 'lexicon' -> 'ctas',
    (select t.tags from public.library_tags t where t.snapshot_id = s.id)
  from public.library_snapshots s
  cross join lateral (select s.signals #> '{}'::text[] as j offset 0) x
  where s.id = any(p_ids)
  order by s.id;
$function$;

CREATE FUNCTION public.study_snaps_v2(p_ids bigint[])
 RETURNS TABLE(id bigint, skeleton boolean, palette jsonb)
 LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO 'public'
AS $function$
  select s.id,
    (x.j->'skeleton'->0) is not null and jsonb_typeof(x.j->'skeleton'->0) <> 'null',
    x.j->'color'->'palette'
  from public.library_snapshots s
  cross join lateral (select s.signals #> '{}'::text[] as j offset 0) x
  where s.id = any(p_ids) order by s.id;
$function$;

CREATE FUNCTION public.story_build_carousel_v2(p_ids bigint[])
 RETURNS TABLE(id bigint)
 LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO 'public'
AS $function$
  select c.id from public.library_snapshots c
  cross join lateral (select c.signals -> 'layout' -> 'hero_carousel' as hc offset 0) x
  where c.id = any(p_ids) and coalesce(
    case when jsonb_typeof(x.hc) = 'boolean' then x.hc::boolean end,
    case when c.source = 'live' then (
      select y.hc::boolean from public.library_snapshots k
      cross join lateral (select k.signals -> 'layout' -> 'hero_carousel' as hc offset 0) y
      where k.source = 'live' and k.domain = c.domain and k.page_type = c.page_type and k.viewport = c.viewport
        and k.captured_at > c.captured_at and jsonb_typeof(y.hc) = 'boolean'
      order by k.captured_at, k.id limit 1) end,
    false)
  order by c.id;
$function$;

CREATE FUNCTION public.story_build_texts_v2(p_ids bigint[])
 RETURNS TABLE(id bigint, lx_h1 text, lx_h2 jsonb, lx_ctas jsonb)
 LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO 'public'
AS $function$
  select s.id, x.lx ->> 'h1', x.lx -> 'h2', x.lx -> 'ctas'
  from public.library_snapshots s
  cross join lateral (select s.signals -> 'lexicon' as lx offset 0) x
  where s.id = any(p_ids)
  order by s.id;
$function$;

GRANT EXECUTE ON FUNCTION public.story_build_sides_v2(bigint[]) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.study_snaps_v2(bigint[]) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.story_build_carousel_v2(bigint[]) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.story_build_texts_v2(bigint[]) TO anon, authenticated, service_role;