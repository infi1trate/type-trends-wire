CREATE INDEX IF NOT EXISTS library_snapshots_drawable_idx
  ON public.library_snapshots (domain, source, id) INCLUDE (captured_at)
  WHERE page_type = 'home' AND viewport = 'desktop' AND ((signals -> 'skeleton') -> 0) IS NOT NULL;

CREATE FUNCTION public.gallery_drawable_stamps(p_domain text DEFAULT '', p_source text DEFAULT '', p_limit integer DEFAULT 1000)
RETURNS TABLE(domain text, source text, ids bigint[], ats timestamptz[])
LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO 'public' AS $$
  select s.domain, s.source, array_agg(s.id order by s.id), array_agg(s.captured_at order by s.id)
  from public.library_snapshots s
  where s.page_type = 'home' and s.viewport = 'desktop' and ((s.signals -> 'skeleton') -> 0) is not null
    and (s.domain, s.source) > (p_domain, p_source)
  group by s.domain, s.source order by s.domain, s.source
  limit least(greatest(p_limit, 1), 1000);
$$;

GRANT EXECUTE ON FUNCTION public.gallery_drawable_stamps(text, text, integer) TO anon, authenticated, service_role;