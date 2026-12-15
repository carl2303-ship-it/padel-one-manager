import { createClient } from 'npm:@supabase/supabase-js@2';
import { normalizePhone } from '../_shared/phoneUtils.ts';
import { isProtectedAuthUser } from '../_shared/protectedAuthUsers.ts';
import { DEFAULT_RESET_PIN, defaultResetAuthPassword } from '../_shared/accessPin.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Client-Info, Apikey',
};

interface RequestBody {
  phone_number: string;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const authHeader = req.headers.get('Authorization') ?? '';
    const token = authHeader.replace(/^Bearer\s+/i, '');
    const { data: callerData, error: callerError } = await supabaseAdmin.auth.getUser(token);
    const callerId = callerData?.user?.id;

    if (callerError || !callerId) {
      return new Response(JSON.stringify({ error: 'Not authenticated' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const [{ data: organizerRow }, { data: clubRow }, { data: superAdminRow }] = await Promise.all([
      supabaseAdmin.from('organizers').select('id').eq('user_id', callerId).maybeSingle(),
      supabaseAdmin.from('clubs').select('id').eq('owner_id', callerId).maybeSingle(),
      supabaseAdmin.from('super_admins').select('id').eq('user_id', callerId).maybeSingle(),
    ]);

    const isSuperAdmin = !!superAdminRow;
    const canReset = isSuperAdmin || !!organizerRow || !!clubRow;
    if (!canReset) {
      return new Response(
        JSON.stringify({ error: 'Only organizers, club owners or super-admins can reset player passwords' }),
        { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    const { phone_number }: RequestBody = await req.json();
    if (!phone_number) {
      return new Response(JSON.stringify({ error: 'phone_number is required' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const normalizedPhone = normalizePhone(phone_number);

    let { data: playerAccount } = await supabaseAdmin
      .from('player_accounts')
      .select('id, user_id, email, phone_number, name')
      .eq('phone_number', normalizedPhone)
      .maybeSingle();

    if (!playerAccount) {
      const last9Digits = normalizedPhone.slice(-9);
      const { data: accountLast9 } = await supabaseAdmin
        .from('player_accounts')
        .select('id, user_id, email, phone_number, name')
        .ilike('phone_number', `%${last9Digits}`)
        .maybeSingle();
      if (accountLast9) playerAccount = accountLast9;
    }

    if (!playerAccount) {
      return new Response(
        JSON.stringify({ error: 'Player account not found', debug: { normalizedPhone } }),
        { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    if (!isSuperAdmin) {
      const phoneVariants = Array.from(
        new Set([playerAccount.phone_number, normalizedPhone, phone_number].filter(Boolean).map(String)),
      );
      const last9 = normalizedPhone.slice(-9);
      const [{ data: ownContact }, { data: ownRegistration }, { data: ownByPhone }] = await Promise.all([
        supabaseAdmin.from('organizer_players').select('id').eq('organizer_id', callerId).in('phone_number', phoneVariants).limit(1).maybeSingle(),
        supabaseAdmin.from('players').select('id, tournaments!inner(user_id)').eq('player_account_id', playerAccount.id).eq('tournaments.user_id', callerId).limit(1).maybeSingle(),
        supabaseAdmin.from('players').select('id, tournaments!inner(user_id)').eq('tournaments.user_id', callerId).or(phoneVariants.map((p) => `phone_number.eq.${p}`).concat(last9 ? [`phone_number.ilike.%${last9}`] : []).join(',')).limit(1).maybeSingle(),
      ]);
      if (!ownContact && !ownRegistration && !ownByPhone) {
        return new Response(
          JSON.stringify({ error: 'Este jogador não está ligado à sua conta de organizador (contacto ou inscrição num torneio seu).' }),
          { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
        );
      }
    }

    if (!playerAccount.user_id) {
      return new Response(
        JSON.stringify({ error: 'Player account has no user_id. The player needs to login first to create their auth account.' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    const { data: authUser, error: userError } = await supabaseAdmin.auth.admin.getUserById(playerAccount.user_id);
    if (userError || !authUser?.user) {
      return new Response(
        JSON.stringify({ error: 'User not found in auth system', details: userError?.message }),
        { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    const authEmail = authUser.user.email;
    const protection = await isProtectedAuthUser(supabaseAdmin, playerAccount.user_id);
    if (protection.protected) {
      await supabaseAdmin.from('player_accounts').update({ user_id: null }).eq('id', playerAccount.id);
      return new Response(
        JSON.stringify({ error: 'Player account was incorrectly linked to an organizer/club owner account. Link cleared — ask the player to log in again to create a separate auth user.', reason: protection.reason }),
        { status: 409, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    if (authEmail && playerAccount.email !== authEmail) {
      await supabaseAdmin.from('player_accounts').update({ email: authEmail }).eq('id', playerAccount.id);
    }

    const accountPhone = playerAccount.phone_number || normalizedPhone;
    const authPassword = defaultResetAuthPassword();

    const { error: updateError } = await supabaseAdmin.auth.admin.updateUserById(playerAccount.user_id, {
      password: authPassword,
    });
    if (updateError) {
      return new Response(
        JSON.stringify({ error: 'Failed to update password', details: updateError.message }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    // PIN 1234: marcar como password/PIN própria para o login pedir o PIN (não phone-only com PlayerXXXX!).
    await supabaseAdmin
      .from('player_accounts')
      .update({ has_custom_password: true })
      .eq('id', playerAccount.id);

    return new Response(
      JSON.stringify({
        success: true,
        message: 'PIN reset successfully',
        phone_number: accountPhone,
        email: authEmail || playerAccount.email,
        password: DEFAULT_RESET_PIN,
        temporary_password: DEFAULT_RESET_PIN,
        pin: DEFAULT_RESET_PIN,
      }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  } catch (error) {
    console.error('Error in reset-player-password:', error);
    return new Response(
      JSON.stringify({ error: 'Internal server error', details: error instanceof Error ? error.message : String(error) }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  }
});
