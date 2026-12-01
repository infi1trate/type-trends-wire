CREATE TABLE public.change_judged (event_id bigint PRIMARY KEY, judged_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE public.change_judged ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Anyone can read change judged times" ON public.change_judged FOR SELECT TO anon, authenticated USING (true);