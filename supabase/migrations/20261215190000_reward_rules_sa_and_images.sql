-- HUB-196: Super-admin can manage reward rules/catalog; public bucket for reward images.

-- 1) Super-admin RLS on reward tables (Carlos SA can configure APC club scope)
DROP POLICY IF EXISTS "Super admins can manage reward rules" ON public.reward_rules;
CREATE POLICY "Super admins can manage reward rules" ON public.reward_rules
  FOR ALL TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

DROP POLICY IF EXISTS "Super admins can manage reward catalog" ON public.reward_catalog;
CREATE POLICY "Super admins can manage reward catalog" ON public.reward_catalog
  FOR ALL TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

DROP POLICY IF EXISTS "Super admins can manage reward redemptions" ON public.reward_redemptions;
CREATE POLICY "Super admins can manage reward redemptions" ON public.reward_redemptions
  FOR ALL TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

-- 2) Storage bucket for reward catalog images
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'reward-images',
  'reward-images',
  true,
  5242880,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif']
)
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "Public read reward images" ON storage.objects;
CREATE POLICY "Public read reward images"
ON storage.objects FOR SELECT TO public
USING (bucket_id = 'reward-images');

DROP POLICY IF EXISTS "Authenticated upload reward images" ON storage.objects;
CREATE POLICY "Authenticated upload reward images"
ON storage.objects FOR INSERT TO authenticated
WITH CHECK (bucket_id = 'reward-images');

DROP POLICY IF EXISTS "Authenticated update reward images" ON storage.objects;
CREATE POLICY "Authenticated update reward images"
ON storage.objects FOR UPDATE TO authenticated
USING (bucket_id = 'reward-images')
WITH CHECK (bucket_id = 'reward-images');

DROP POLICY IF EXISTS "Authenticated delete reward images" ON storage.objects;
CREATE POLICY "Authenticated delete reward images"
ON storage.objects FOR DELETE TO authenticated
USING (bucket_id = 'reward-images');
