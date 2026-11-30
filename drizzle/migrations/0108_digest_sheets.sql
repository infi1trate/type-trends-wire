CREATE TABLE public.digest_sheets (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  text_id bigint NOT NULL UNIQUE REFERENCES public.digest_texts(id),
  week text NOT NULL,
  facts_hash text NOT NULL,
  sheet jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX digest_sheets_week_idx ON public.digest_sheets (week);
GRANT SELECT ON public.digest_sheets TO anon, authenticated;
GRANT ALL ON public.digest_sheets TO service_role;
ALTER TABLE public.digest_sheets ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Frozen digest sheets are public" ON public.digest_sheets FOR SELECT TO anon, authenticated USING (true);
CREATE FUNCTION public.digest_sheets_insert_only() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN RAISE EXCEPTION 'digest_sheets is insert-only'; END; $$;
CREATE TRIGGER digest_sheets_insert_only BEFORE UPDATE OR DELETE ON public.digest_sheets FOR EACH ROW EXECUTE FUNCTION public.digest_sheets_insert_only();