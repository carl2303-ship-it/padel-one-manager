import { createClient } from 'npm:@supabase/supabase-js@2';
import { DEFAULT_RESET_PIN, defaultResetAuthPassword } from '../_shared/accessPin.ts';

/**
 * Manager Lite password/PIN reset for players.
 * Called from https://manager.padel1.app (OrganizerLiteSettings).
 * After reset the player logs in with PIN 1234 (stored as P1pin:1234).
 */

const ALLOWED_ORIGINS = [
  'https://manager.padel1.app',
  'https://padel1.app',
  'https://www.padel1.app',
  'https://tour.padel1.app',
  'http://localhost:5173',
  'http://localhost:3000',
  'http://127.0.0.1:5173',
  'http://127.0.0.1:3000',
];

function corsHeadersFor(req: Request): Record<string, string> {
  const origin = req.headers.get('Origin') || '';
  const allowOrigin = ALLOWED_ORIGINS.includes(origin)
    ? origin
    : ALLOWED_ORIGINS[0];

  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers':
      'Content-Type, Authorization, X-Client-Info, Apikey',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

interface RequestBody {
  phone_number: string;
  organizer_id?: string;
}

function normalizePhone(phone_number: string): string {
  let normalizedPhone = phone_number.replace(/[\s\-\(\)\.]/g, '');

  if (!normalizedPhone.startsWith('+')) {
    if (normalizedPhone.startsWith('00')) {
      normalizedPhone = '+' + normalizedPhone.substring(2);
    } else if (normalizedPhone.startsWith('9') && normalizedPhone.length === 9) {
      normalizedPhone = '+351' + normalizedPhone;
    } else if (normalizedPhone.startsWith('351')) {
      normalizedPhone = '+' + normalizedPhone;
    } else {
      normalizedPhone = '+' + normalizedPhone;
    }
  }

  return normalizedPhone;
}

Deno.serve(async (req: Request) => {
  const corsHeaders = corsHeadersFor(req);

  if (req.method === 'OPTIONS') {
    return new Response(null, {
      status: 200,
      headers: corsHeaders,
    });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

    const supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    });

    const authHeader = req.headers.get('Authorization') ?? '';
    const token = authHeader.replace(/^Bearer\s+/i, '');
    const { data: callerData, error: callerError } =
      await supabaseAdmin.auth.getUser(token);
    const callerId = callerData?.user?.id;

    if (callerError || !callerId) {
      return new Response(JSON.stringify({ error: 'Not authenticated' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const body: RequestBody = await req.json();
    const { phone_number, organizer_id } = body;

    if (organizer_id && organizer_id !== callerId) {
      return new Response(
        JSON.stringify({ error: 'organizer_id does not match authenticated user' }),
        {
          status: 403,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        },
      );
    }

    const [{ data: organizerRow }, { data: clubRow }, { data: superAdminRow }] =
      await Promise.all([
        supabaseAdmin
          .from('organizers')
          .select('id')
          .eq('user_id', callerId)
          .maybeSingle(),
        supabaseAdmin
          .from('clubs')
          .select('id')
          .eq('owner_id', callerId)
          .maybeSingle(),
        supabaseAdmin
          .from('super_admins')
          .select('id')
          .eq('user_id', callerId)
          .maybeSingle(),
      ]);

    const isSuperAdmin = !!superAdminRow;
    const canReset = isSuperAdmin || !!organizerRow || !!clubRow;

    if (!canReset) {
      return new Response(
        JSON.stringify({
          error:
            'Only organizers, club owners or super-admins can reset player passwords',
        }),
        {
          status: 403,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        },
      );
    }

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
      return new Response(JSON.stringify({ error: 'Player account not found' }), {
        status: 404,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (!isSuperAdmin) {
      const phoneVariants = Array.from(
        new Set(
          [playerAccount.phone_number, normalizedPhone, phone_number]
            .filter(Boolean)
            .map((p) => String(p)),
        ),
      );
      const last9 = normalizedPhone.slice(-9);

      const [{ data: ownContact }, { data: ownRegistration }, { data: ownByPhone }] =
        await Promise.all([
          supabaseAdmin
            .from('organizer_players')
            .select('id')
            .eq('organizer_id', callerId)
            .in('phone_number', phoneVariants)
            .limit(1)
            .maybeSingle(),
          supabaseAdmin
            .from('players')
            .select('id, tournaments!inner(user_id)')
            .eq('player_account_id', playerAccount.id)
            .eq('tournaments.user_id', callerId)
            .limit(1)
            .maybeSingle(),
          supabaseAdmin
            .from('players')
            .select('id, tournaments!inner(user_id)')
            .eq('tournaments.user_id', callerId)
            .or(
              phoneVariants
                .map((p) => `phone_number.eq.${p}`)
                .concat(last9 ? [`phone_number.ilike.%${last9}`] : [])
                .join(','),
            )
            .limit(1)
            .maybeSingle(),
        ]);

      if (!ownContact && !ownRegistration && !ownByPhone) {
        return new Response(
          JSON.stringify({
            error:
              'Este jogador não está ligado à sua conta de organizador (contacto ou inscrição num torneio seu).',
          }),
          {
            status: 403,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          },
        );
      }
    }

    if (!playerAccount.user_id) {
      return new Response(
        JSON.stringify({
          error:
            'Player account has no user_id. The player needs to login first to create their auth account.',
        }),
        {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        },
      );
    }

    // Never reset passwords for club owners / organizers / super-admins.
    const [{ data: linkedClub }, { data: linkedOrganizer }, { data: linkedSuper }] =
      await Promise.all([
        supabaseAdmin
          .from('clubs')
          .select('id')
          .eq('owner_id', playerAccount.user_id)
          .limit(1)
          .maybeSingle(),
        supabaseAdmin
          .from('organizers')
          .select('id')
          .eq('user_id', playerAccount.user_id)
          .limit(1)
          .maybeSingle(),
        supabaseAdmin
          .from('super_admins')
          .select('id')
          .eq('user_id', playerAccount.user_id)
          .limit(1)
          .maybeSingle(),
      ]);

    if (linkedClub || linkedOrganizer || linkedSuper) {
      await supabaseAdmin
        .from('player_accounts')
        .update({ user_id: null })
        .eq('id', playerAccount.id);

      return new Response(
        JSON.stringify({
          error:
            'Player account was incorrectly linked to an organizer/club owner account. Link cleared — ask the player to log in again.',
        }),
        {
          status: 409,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        },
      );
    }

    const accountPhone = playerAccount.phone_number || normalizedPhone;
    const authPassword = defaultResetAuthPassword();

    const { error: updateError } = await supabaseAdmin.auth.admin.updateUserById(
      playerAccount.user_id,
      { password: authPassword },
    );

    if (updateError) {
      console.error('Error updating password:', updateError);
      return new Response(
        JSON.stringify({
          error: 'Failed to update password',
          details: updateError.message,
        }),
        {
          status: 500,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        },
      );
    }

    // PIN 1234: exigir PIN no login (não phone-only com PlayerXXXX!).
    await supabaseAdmin
      .from('player_accounts')
      .update({ has_custom_password: true })
      .eq('id', playerAccount.id);

    return new Response(
      JSON.stringify({
        success: true,
        message: 'PIN reset successfully',
        phone_number: accountPhone,
        password: DEFAULT_RESET_PIN,
        temporary_password: DEFAULT_RESET_PIN,
        pin: DEFAULT_RESET_PIN,
      }),
      {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      },
    );
  } catch (error) {
    console.error('Error in admin-reset-player-password:', error);
    const corsHeaders = corsHeadersFor(req);
    return new Response(
      JSON.stringify({
        error: 'Internal server error',
        details: error instanceof Error ? error.message : String(error),
      }),
      {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      },
    );
  }
});
