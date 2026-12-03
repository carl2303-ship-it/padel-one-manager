import { supabase } from './supabase';

/**
 * Após trocar jogadores numa equipa: apaga os `players` antigos que ficaram
 * sem ligação a nenhuma equipa do torneio (HUB-125 / HUB-126).
 *
 * Seguro: nunca apaga um id que ainda esteja em `teams.player1_id` /
 * `player2_id` (ON DELETE CASCADE apagaria a equipa).
 */
export async function removeReplacedTeamPlayers(options: {
  tournamentId: string;
  replacedPlayerIds: Array<string | null | undefined>;
  keptPlayerIds: Array<string | null | undefined>;
}): Promise<void> {
  const kept = new Set(
    (options.keptPlayerIds || []).filter((id): id is string => Boolean(id)),
  );
  const candidates = [
    ...new Set(
      (options.replacedPlayerIds || []).filter(
        (id): id is string => Boolean(id) && !kept.has(id as string),
      ),
    ),
  ];
  if (candidates.length === 0) return;

  try {
    const { data: teams, error: teamsError } = await supabase
      .from('teams')
      .select('player1_id, player2_id')
      .eq('tournament_id', options.tournamentId);
    if (teamsError) throw teamsError;

    const linked = new Set<string>();
    for (const t of teams || []) {
      if (t.player1_id) linked.add(t.player1_id);
      if (t.player2_id) linked.add(t.player2_id);
    }

    const orphanIds = candidates.filter((id) => !linked.has(id));
    if (orphanIds.length === 0) return;

    const { data: playerRows, error: fetchError } = await supabase
      .from('players')
      .select('id, name, phone_number')
      .eq('tournament_id', options.tournamentId)
      .in('id', orphanIds);
    if (fetchError) throw fetchError;
    if (!playerRows || playerRows.length === 0) return;

    const { data: deleted, error: deleteError } = await supabase
      .from('players')
      .delete()
      .eq('tournament_id', options.tournamentId)
      .in(
        'id',
        playerRows.map((p) => p.id),
      )
      .select('id');
    if (deleteError) throw deleteError;
    if (!deleted || deleted.length === 0) {
      console.warn(
        '[removeReplacedTeamPlayers] delete returned 0 rows (RLS?)',
        orphanIds,
      );
      return;
    }

    const { data: tournament } = await supabase
      .from('tournaments')
      .select('user_id')
      .eq('id', options.tournamentId)
      .maybeSingle();
    const ownerId = tournament?.user_id;
    if (!ownerId) return;

    for (const player of playerRows) {
      if (!player.name) continue;
      const { error: txErr } = await supabase.rpc('delete_player_transaction', {
        p_club_owner_id: ownerId,
        p_reference_id: options.tournamentId,
        p_reference_type: 'tournament',
        p_player_name: player.name.trim(),
        p_player_phone: player.phone_number,
      });
      if (txErr) {
        console.warn('[removeReplacedTeamPlayers] transaction cleanup failed:', txErr);
      }
    }
  } catch (err) {
    console.warn('[removeReplacedTeamPlayers] cleanup failed:', err);
  }
}
