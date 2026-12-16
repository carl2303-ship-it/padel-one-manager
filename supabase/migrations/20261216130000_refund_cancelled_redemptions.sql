-- Reembolso automático ao cancelar um resgate (reward_redemptions.status -> 'cancelled').
-- Antes: o Manager só mudava o status e tentava award_reward_points('custom') sem regra activa -> falhava em silêncio.
-- Agora: trigger no servidor, idempotente, devolve os pontos (crédito novo em reward_transactions),
-- repõe o stock e ressincroniza player_rewards / player_accounts.total_reward_points.

CREATE OR REPLACE FUNCTION public.refund_reward_redemption(p_redemption_id uuid)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_red RECORD;
  v_debit RECORD;
  v_club uuid;
  v_org uuid;
  v_points integer;
  v_months integer := 12;
BEGIN
  SELECT * INTO v_red FROM public.reward_redemptions WHERE id = p_redemption_id FOR UPDATE;
  IF v_red.id IS NULL THEN
    RETURN json_build_object('success', false, 'error', 'Resgate não encontrado');
  END IF;
  IF v_red.status <> 'cancelled' THEN
    RETURN json_build_object('success', false, 'error', 'Resgate não está cancelado');
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.reward_transactions
    WHERE reference_id = p_redemption_id AND action_type = 'redeem_refund'
  ) THEN
    RETURN json_build_object('success', false, 'error', 'Já reembolsado');
  END IF;

  SELECT * INTO v_debit
  FROM public.reward_transactions
  WHERE reference_id = p_redemption_id AND action_type = 'redeem' AND points < 0
  ORDER BY created_at ASC
  LIMIT 1;

  IF v_debit.id IS NULL THEN
    RETURN json_build_object('success', false, 'error', 'Sem débito original para reembolsar');
  END IF;

  v_points := -v_debit.points;
  v_club := COALESCE(v_red.club_id, v_debit.club_id);
  v_org := COALESCE(v_red.organizer_id, v_debit.organizer_id);

  SELECT COALESCE((value #>> '{}')::int, 12) INTO v_months
  FROM public.gamification_config WHERE key = 'credit_validity_months';
  IF v_months IS NULL OR v_months < 1 THEN v_months := 12; END IF;

  INSERT INTO public.reward_transactions (
    player_account_id, club_id, organizer_id, action_type, points,
    description, reference_id, expires_at, remaining_points
  ) VALUES (
    v_red.player_account_id, v_club, v_org, 'redeem_refund', v_points,
    'Reembolso: resgate cancelado', p_redemption_id,
    now() + make_interval(months => v_months), v_points
  );

  UPDATE public.reward_catalog
  SET stock = stock + 1, updated_at = now()
  WHERE id = v_red.catalog_item_id AND stock IS NOT NULL;

  IF v_club IS NOT NULL THEN
    PERFORM public.sync_player_reward_balance(v_red.player_account_id, v_club, NULL);
  ELSIF v_org IS NOT NULL THEN
    PERFORM public.sync_player_reward_balance(v_red.player_account_id, NULL, v_org);
  END IF;

  RETURN json_build_object('success', true, 'points_refunded', v_points, 'redemption_id', p_redemption_id);
END;
$function$;

REVOKE ALL ON FUNCTION public.refund_reward_redemption(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.trg_reward_redemption_cancel_refund()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public.refund_reward_redemption(NEW.id);
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS reward_redemption_cancel_refund ON public.reward_redemptions;
CREATE TRIGGER reward_redemption_cancel_refund
  AFTER UPDATE OF status ON public.reward_redemptions
  FOR EACH ROW
  WHEN (NEW.status = 'cancelled' AND OLD.status IS DISTINCT FROM 'cancelled')
  EXECUTE FUNCTION public.trg_reward_redemption_cancel_refund();

-- Backfill: resgates já cancelados sem reembolso
SELECT public.refund_reward_redemption(r.id)
FROM public.reward_redemptions r
WHERE r.status = 'cancelled'
  AND NOT EXISTS (
    SELECT 1 FROM public.reward_transactions t
    WHERE t.reference_id = r.id AND t.action_type = 'redeem_refund'
  );
