import { createClient } from 'npm:@supabase/supabase-js@2';
import { isProtectedAuthUser } from '../_shared/protectedAuthUsers.ts';

/**
 * Manager: update player name / email / phone.
 * Syncs player_accounts (+ Auth when user_id exists) and organizer_players.
 * Called from https://manager.padel1.app (OrganizerPlayersModal).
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
  const allowOrigin = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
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
  player_account_id?: string | null;
  organizer_player_id?: string | null;
  name: string;
  email?: string | null;
  phone_number?: string | null;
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

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

Deno.serve(async (req: Request) => {
  const corsHeaders = corsHeadersFor(req);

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
    const name = (body.name || '').trim();
    const emailRaw = (body.email || '').trim();
    const email = emailRaw ? emailRaw.toLowerCase() : null;
    const phoneRaw = (body.phone_number || '').trim();

    if (!name || name.length < 2) {
      return new Response(
        JSON.stringify({ error: 'Nome é obrigatório (mín. 2 caracteres).' }),
        {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        },
      );
    }

    if (email && !isValidEmail(email)) {
      return new Response(JSON.stringify({ error: 'Email inválido.' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (!phoneRaw) {
      return new Response(
        JSON.stringify({ error: 'Telefone é obrigatório.' }),
        {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        },
      );
    }

    const normalizedPhone = normalizePhone(phoneRaw);
    if (normalizedPhone.replace(/\D/g, '').length < 8) {
      return new Response(JSON.stringify({ error: 'Telefone inválido.' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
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
    const canEdit = isSuperAdmin || !!organizerRow || !!clubRow;

    if (!canEdit) {
      return new Response(
        JSON.stringify({
          error:
            'Apenas organizadores, donos de clube ou super-admins podem editar jogadores.',
        }),
        {
          status: 403,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        },
      );
    }

    let playerAccount: {
      id: string;
      user_id: string | null;
      email: string | null;
      phone_number: string;
      name: string;
    } | null = null;

    if (body.player_account_id) {
      const { data } = await supabaseAdmin
        .from('player_accounts')
        .select('id, user_id, email, phone_number, name')
        .eq('id', body.player_account_id)
        .maybeSingle();
      playerAccount = data;
    }

    if (!playerAccount && body.organizer_player_id) {
      const { data: op } = await supabaseAdmin
        .from('organizer_players')
        .select('id, name, email, phone_number, organizer_id')
        .eq('id', body.organizer_player_id)
        .maybeSingle();

      if (op && (isSuperAdmin || op.organizer_id === callerId) && op.phone_number) {
        const opPhone = normalizePhone(op.phone_number);
        const last9 = opPhone.slice(-9);
        const { data: byPhone } = await supabaseAdmin
          .from('player_accounts')
          .select('id, user_id, email, phone_number, name')
          .eq('phone_number', opPhone)
          .maybeSingle();
        if (byPhone) {
          playerAccount = byPhone;
        } else if (last9) {
          const { data: byLast9 } = await supabaseAdmin
            .from('player_accounts')
            .select('id, user_id, email, phone_number, name')
            .ilike('phone_number', `%${last9}`)
            .maybeSingle();
          if (byLast9) playerAccount = byLast9;
        }
      }
    }

    // Authorization: caller must own contact or tournament registration (unless super-admin)
    if (!isSuperAdmin) {
      const phoneVariants = Array.from(
        new Set(
          [
            playerAccount?.phone_number,
            normalizedPhone,
            phoneRaw,
            body.organizer_player_id ? undefined : undefined,
          ]
            .filter(Boolean)
            .map((p) => String(p)),
        ),
      );
      const last9 = normalizedPhone.slice(-9);

      const checks: Promise<{ data: unknown }>[] = [
        supabaseAdmin
          .from('organizer_players')
          .select('id')
          .eq('organizer_id', callerId)
          .in('phone_number', phoneVariants.length ? phoneVariants : ['__none__'])
          .limit(1)
          .maybeSingle(),
      ];

      if (body.organizer_player_id) {
        checks.push(
          supabaseAdmin
            .from('organizer_players')
            .select('id')
            .eq('id', body.organizer_player_id)
            .eq('organizer_id', callerId)
            .maybeSingle(),
        );
      }

      if (playerAccount?.id) {
        checks.push(
          supabaseAdmin
            .from('players')
            .select('id, tournaments!inner(user_id)')
            .eq('player_account_id', playerAccount.id)
            .eq('tournaments.user_id', callerId)
            .limit(1)
            .maybeSingle(),
        );
      }

      checks.push(
        supabaseAdmin
          .from('players')
          .select('id, tournaments!inner(user_id)')
          .eq('tournaments.user_id', callerId)
          .or(
            phoneVariants
              .map((p) => `phone_number.eq.${p}`)
              .concat(last9 ? [`phone_number.ilike.%${last9}`] : [])
              .join(',') || 'phone_number.eq.__none__',
          )
          .limit(1)
          .maybeSingle(),
      );

      const results = await Promise.all(checks);
      const allowed = results.some((r) => !!r.data);

      if (!allowed) {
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

    // Phone uniqueness (another account)
    {
      const { data: conflict } = await supabaseAdmin
        .from('player_accounts')
        .select('id, name')
        .eq('phone_number', normalizedPhone)
        .maybeSingle();

      if (conflict && (!playerAccount || conflict.id !== playerAccount.id)) {
        // Also accept last-9 match as conflict if different account
        return new Response(
          JSON.stringify({
            error: `Já existe outra conta com este telefone (${conflict.name || conflict.id}).`,
          }),
          {
            status: 409,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          },
        );
      }

      const last9 = normalizedPhone.slice(-9);
      if (last9) {
        const { data: last9Hits } = await supabaseAdmin
          .from('player_accounts')
          .select('id, name, phone_number')
          .ilike('phone_number', `%${last9}`)
          .limit(5);
        const other = (last9Hits || []).find(
          (row) => !playerAccount || row.id !== playerAccount.id,
        );
        if (other) {
          return new Response(
            JSON.stringify({
              error: `Já existe outra conta com telefone semelhante (${other.name || other.phone_number}).`,
            }),
            {
              status: 409,
              headers: { ...corsHeaders, 'Content-Type': 'application/json' },
            },
          );
        }
      }
    }

    let authSynced = false;
    let accountUpdated = false;

    if (playerAccount) {
      if (playerAccount.user_id) {
        const protectedCheck = await isProtectedAuthUser(
          supabaseAdmin,
          playerAccount.user_id,
        );
        if (protectedCheck.protected) {
          // Clear bad link; still allow CRM field updates on player_accounts without Auth
          await supabaseAdmin
            .from('player_accounts')
            .update({ user_id: null })
            .eq('id', playerAccount.id);
          playerAccount.user_id = null;
        }
      }

      const { error: accountError } = await supabaseAdmin
        .from('player_accounts')
        .update({
          name,
          email,
          phone_number: normalizedPhone,
          updated_at: new Date().toISOString(),
        })
        .eq('id', playerAccount.id);

      if (accountError) {
        console.error('player_accounts update failed:', accountError);
        return new Response(
          JSON.stringify({
            error: 'Falha ao atualizar player_accounts',
            details: accountError.message,
          }),
          {
            status: 500,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          },
        );
      }
      accountUpdated = true;

      if (playerAccount.user_id) {
        const authPatch: Record<string, unknown> = {
          user_metadata: {
            display_name: name,
            phone_number: normalizedPhone,
          },
        };
        if (email) {
          authPatch.email = email;
          authPatch.email_confirm = true;
        }
        // Sync phone on Auth when login depends on it
        authPatch.phone = normalizedPhone;
        authPatch.phone_confirm = true;

        const { error: authError } = await supabaseAdmin.auth.admin.updateUserById(
          playerAccount.user_id,
          authPatch,
        );

        if (authError) {
          console.error('Auth update failed:', authError);
          return new Response(
            JSON.stringify({
              error:
                'Conta atualizada, mas falhou a sincronização Auth: ' +
                authError.message,
              partial: true,
              player_account_id: playerAccount.id,
              phone_number: normalizedPhone,
              email,
              name,
            }),
            {
              status: 502,
              headers: { ...corsHeaders, 'Content-Type': 'application/json' },
            },
          );
        }
        authSynced = true;
      }

      // Keep tournament registration rows in sync for this organizer
      const { data: ownTournaments } = await supabaseAdmin
        .from('tournaments')
        .select('id')
        .eq('user_id', callerId);
      const tournamentIds = (ownTournaments || []).map((t) => t.id);
      if (tournamentIds.length) {
        await supabaseAdmin
          .from('players')
          .update({
            name,
            email,
            phone_number: normalizedPhone,
          })
          .eq('player_account_id', playerAccount.id)
          .in('tournament_id', tournamentIds);
      }
    }

    // Upsert organizer CRM contact
    let organizerPlayerId = body.organizer_player_id || null;
    if (organizerPlayerId) {
      const { error: opError } = await supabaseAdmin
        .from('organizer_players')
        .update({
          name,
          email,
          phone_number: normalizedPhone,
          updated_at: new Date().toISOString(),
        })
        .eq('id', organizerPlayerId)
        .eq('organizer_id', callerId);
      if (opError) {
        console.warn('organizer_players update:', opError.message);
      }
    } else {
      const { data: existingOp } = await supabaseAdmin
        .from('organizer_players')
        .select('id')
        .eq('organizer_id', callerId)
        .ilike('phone_number', `%${normalizedPhone.slice(-9)}`)
        .maybeSingle();

      if (existingOp) {
        organizerPlayerId = existingOp.id;
        await supabaseAdmin
          .from('organizer_players')
          .update({
            name,
            email,
            phone_number: normalizedPhone,
            updated_at: new Date().toISOString(),
          })
          .eq('id', existingOp.id);
      } else {
        const { data: inserted, error: insertError } = await supabaseAdmin
          .from('organizer_players')
          .insert({
            organizer_id: callerId,
            name,
            email,
            phone_number: normalizedPhone,
          })
          .select('id')
          .single();
        if (!insertError && inserted) {
          organizerPlayerId = inserted.id;
        } else if (insertError) {
          console.warn('organizer_players insert:', insertError.message);
        }
      }
    }

    // Roster-only contact without player_accounts: still OK if we updated CRM
    if (!accountUpdated && !organizerPlayerId) {
      return new Response(
        JSON.stringify({
          error:
            'Não foi possível atualizar: sem conta de jogador nem contacto do organizador.',
        }),
        {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        },
      );
    }

    return new Response(
      JSON.stringify({
        success: true,
        message: 'Jogador atualizado',
        player_account_id: playerAccount?.id || null,
        organizer_player_id: organizerPlayerId,
        name,
        email,
        phone_number: normalizedPhone,
        auth_synced: authSynced,
        account_updated: accountUpdated,
      }),
      {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      },
    );
  } catch (error) {
    console.error('admin-update-player-account error:', error);
    return new Response(
      JSON.stringify({
        error: error instanceof Error ? error.message : 'Unknown error',
      }),
      {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      },
    );
  }
});
