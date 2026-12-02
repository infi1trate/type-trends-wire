DROP POLICY "Frozen digest sheets are public" ON public.digest_sheets;
DROP POLICY "Anyone can read change judged times" ON public.change_judged;
REVOKE SELECT ON public.digest_sheets FROM anon, authenticated;
REVOKE SELECT ON public.change_judged FROM anon, authenticated;