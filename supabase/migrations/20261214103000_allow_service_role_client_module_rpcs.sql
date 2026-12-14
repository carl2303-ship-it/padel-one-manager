-- Hub (admin.sportsevents.app /produtos/padel1) calls these RPCs with the
-- Padel1 service-role key. is_super_admin() only checks auth.uid() against
-- super_admins, so service-role calls always raised Unauthorized.
-- Trust service_role here: Hub already gates writes via hub_staff (owner/platform).

CREATE OR REPLACE FUNCTION public.can_manage_client_modules()
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT public.is_super_admin()
    OR coalesce(auth.role(), '') = 'service_role';
$$;

CREATE OR REPLACE FUNCTION public.set_client_module(
  p_entity_type text,
  p_entity_id uuid,
  p_module_code text,
  p_enabled boolean,
  p_expires_at timestamptz DEFAULT NULL,
  p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_requires text[];
  v_req text;
BEGIN
  IF NOT public.can_manage_client_modules() THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  SELECT requires_modules INTO v_requires
  FROM platform_modules
  WHERE code = p_module_code;

  IF p_enabled AND v_requires IS NOT NULL THEN
    FOREACH v_req IN ARRAY v_requires LOOP
      IF NOT public.has_module(p_entity_type, p_entity_id, v_req) THEN
        RAISE EXCEPTION 'Module % requires % to be active first', p_module_code, v_req;
      END IF;
    END LOOP;
  END IF;

  INSERT INTO client_modules (entity_type, entity_id, module_code, enabled, enabled_at, expires_at, enabled_by, notes)
  VALUES (
    p_entity_type,
    p_entity_id,
    p_module_code,
    p_enabled,
    CASE WHEN p_enabled THEN now() ELSE NULL END,
    p_expires_at,
    auth.uid(),
    p_notes
  )
  ON CONFLICT (entity_type, entity_id, module_code) DO UPDATE SET
    enabled = EXCLUDED.enabled,
    enabled_at = CASE WHEN EXCLUDED.enabled THEN now() ELSE client_modules.enabled_at END,
    expires_at = EXCLUDED.expires_at,
    enabled_by = auth.uid(),
    notes = COALESCE(EXCLUDED.notes, client_modules.notes);

  IF p_entity_type = 'club' AND p_module_code = 'tournaments' THEN
    UPDATE clubs SET tour_license_active = p_enabled WHERE id = p_entity_id;
  END IF;

  RETURN public.get_client_modules(p_entity_type, p_entity_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.bulk_enable_all_modules(
  p_entity_type text,
  p_entity_id uuid,
  p_expires_at timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_mod record;
BEGIN
  IF NOT public.can_manage_client_modules() THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  FOR v_mod IN
    SELECT code FROM platform_modules
    WHERE is_active = true
      AND p_entity_type = ANY(target_types)
    ORDER BY sort_order
  LOOP
    PERFORM public.set_client_module(p_entity_type, p_entity_id, v_mod.code, true, p_expires_at, 'Bulk enable');
  END LOOP;

  RETURN public.get_client_modules(p_entity_type, p_entity_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.apply_client_pack(
  p_entity_type text,
  p_entity_id uuid,
  p_pack_code text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pack_modules text[];
  v_mod text;
BEGIN
  IF NOT public.can_manage_client_modules() THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  SELECT module_codes INTO v_pack_modules
  FROM platform_packs
  WHERE code = p_pack_code AND is_active = true;

  IF v_pack_modules IS NULL THEN
    RAISE EXCEPTION 'Pack % not found', p_pack_code;
  END IF;

  UPDATE client_modules
  SET enabled = false
  WHERE entity_type = p_entity_type
    AND entity_id = p_entity_id
    AND NOT (module_code = ANY(v_pack_modules));

  FOREACH v_mod IN ARRAY v_pack_modules LOOP
    PERFORM public.set_client_module(p_entity_type, p_entity_id, v_mod, true, NULL, 'Pack: ' || p_pack_code);
  END LOOP;

  RETURN jsonb_build_object(
    'pack', p_pack_code,
    'modules', public.get_client_modules(p_entity_type, p_entity_id)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.can_manage_client_modules() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.set_client_module(text, uuid, text, boolean, timestamptz, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.bulk_enable_all_modules(text, uuid, timestamptz) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.apply_client_pack(text, uuid, text) TO authenticated, service_role;
