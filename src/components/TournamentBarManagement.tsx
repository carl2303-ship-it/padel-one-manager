import { useCallback, useEffect, useState } from 'react';
import { Banknote, Check, Clock, CreditCard, Printer, Trophy, Users, X } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/authContext';
import {
  fetchClubTournaments,
  loadTournamentDetails,
  openBarTabsForTournament,
  type TournamentDetails,
  type TournamentListItem,
  type TournamentPaymentMethod,
  type TournamentPlayerInfo,
} from '../lib/tournamentBarUtils';
import { printTournamentPlayerChecklist } from '../lib/tournamentPlayerListPrint';

interface TournamentBarManagementProps {
  staffClubOwnerId?: string | null;
  clubId?: string | null;
}

export default function TournamentBarManagement({ staffClubOwnerId, clubId }: TournamentBarManagementProps) {
  const { user } = useAuth();
  const effectiveUserId = staffClubOwnerId || user?.id;
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [tournaments, setTournaments] = useState<TournamentListItem[]>([]);
  const [selected, setSelected] = useState<TournamentDetails | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [paymentChoicePlayer, setPaymentChoicePlayer] = useState<TournamentPlayerInfo | null>(null);

  const loadList = useCallback(async () => {
    if (!effectiveUserId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      const list = await fetchClubTournaments(effectiveUserId, clubId);
      setTournaments(list);
    } catch (err) {
      console.error('[TournamentBar] load tournaments:', err);
      setLoadError('Não foi possível carregar os torneios.');
      setTournaments([]);
    } finally {
      setLoading(false);
    }
  }, [effectiveUserId, clubId]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const openTournament = async (tournamentId: string) => {
    if (!effectiveUserId) return;
    setDetailLoading(true);
    try {
      const details = await loadTournamentDetails(tournamentId, effectiveUserId);
      setSelected(details);
    } finally {
      setDetailLoading(false);
    }
  };

  const refreshSelected = async () => {
    if (!selected || !effectiveUserId) return;
    const details = await loadTournamentDetails(selected.id, effectiveUserId);
    setSelected(details);
    await loadList();
  };

  const handleTogglePayment = async (
    playerId: string,
    currentStatus: string,
    paymentMethod?: TournamentPaymentMethod,
  ) => {
    if (!selected || !effectiveUserId) return;
    const newStatus = currentStatus === 'paid' ? 'pending' : 'paid';
    const player = selected.players.find(p => p.id === playerId);
    if (!player) return;

    if (newStatus === 'paid' && !paymentMethod) {
      setPaymentChoicePlayer(player);
      return;
    }

    setSaving(true);
    try {
      const { error } = await supabase
        .from('players')
        .update({
          payment_status: newStatus,
          payment_method: newStatus === 'paid' ? (paymentMethod || null) : null,
        })
        .eq('id', playerId);
      if (error) throw error;

      // HUB-95: payment never creates/rewrites player_accounts or phones.
      // The tournament row already has the correct player_account_id.
      const playerAccountId = player.player_account_id || null;
      const phoneForTx = player.phone_number || 'unknown';
      const methodLabel =
        paymentMethod === 'cash' ? 'Cash' : paymentMethod === 'card' ? 'Cartão' : null;

      if (newStatus === 'paid') {
        // reference_id = players.id so dual-category (same name, 2 rows) = 2 ledger lines
        const rpcParams: Record<string, unknown> = {
          p_club_owner_id: effectiveUserId,
          p_player_name: player.name,
          p_player_phone: phoneForTx,
          p_transaction_type: 'tournament',
          p_amount: player.final_price || 0,
          p_reference_id: player.id,
          p_reference_type: 'tournament_player',
          p_notes: `Torneio: ${selected.name}${player.category_name ? ' - ' + player.category_name : ''}${player.team_name ? ' · ' + player.team_name : ''}${methodLabel ? ` (${methodLabel})` : ''}`,
        };
        if (playerAccountId) rpcParams.p_player_account_id = playerAccountId;
        await supabase.rpc('insert_player_transaction', rpcParams);
      } else {
        await supabase.rpc('delete_player_transaction', {
          p_club_owner_id: effectiveUserId,
          p_reference_id: player.id,
          p_reference_type: 'tournament_player',
          p_player_name: player.name,
          p_player_phone: phoneForTx === 'unknown' ? null : phoneForTx,
        });
      }

      setPaymentChoicePlayer(null);
      await refreshSelected();
    } catch (err) {
      console.error('[TournamentBar] payment toggle:', err);
      alert('Erro ao atualizar pagamento.');
    } finally {
      setSaving(false);
    }
  };

  const handleOpenBarTabs = async () => {
    if (!selected || !effectiveUserId) return;
    setSaving(true);
    try {
      const result = await openBarTabsForTournament(selected, effectiveUserId);
      if (result.created === 0) {
        alert('Todos os jogadores já têm conta aberta no bar para este torneio.');
      } else {
        alert(`${result.created} conta(s) criada(s) no bar com sucesso!`);
      }
    } catch (err) {
      console.error('[TournamentBar] open tabs:', err);
      alert('Erro ao criar contas no bar.');
    } finally {
      setSaving(false);
    }
  };

  const formatDate = (d: string) => {
    try {
      return new Date(d).toLocaleDateString('pt-PT', { day: '2-digit', month: 'short', year: 'numeric' });
    } catch {
      return d;
    }
  };

  return (
    <div className="p-4 lg:p-6 max-w-5xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
          <Trophy className="w-7 h-7 text-amber-500" />
          Torneios
        </h1>
        <p className="text-sm text-gray-500 mt-1">
          Inscritos e contas de bar por torneio
        </p>
      </div>

      {loadError && (
        <div className="card p-4 border border-red-200 bg-red-50 text-red-700 text-sm">{loadError}</div>
      )}

      {loading ? (
        <div className="card p-12 text-center text-gray-500">A carregar torneios...</div>
      ) : tournaments.length === 0 ? (
        <div className="card p-12 text-center">
          <Trophy className="w-12 h-12 text-gray-300 mx-auto mb-3" />
          <p className="text-gray-600 font-medium">Sem torneios neste clube</p>
          <p className="text-sm text-gray-400 mt-1">Os torneios criados no Tour aparecem aqui automaticamente.</p>
        </div>
      ) : (
        <div className="grid gap-3">
          {tournaments.map(t => (
            <button
              key={t.id}
              type="button"
              onClick={() => void openTournament(t.id)}
              disabled={detailLoading}
              className="card p-4 text-left hover:shadow-md hover:border-amber-200 transition-all border border-gray-100"
            >
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-gray-900 truncate">{t.name}</p>
                  <p className="text-sm text-gray-500 mt-0.5">
                    {formatDate(t.start_date)}
                    {t.end_date !== t.start_date && ` — ${formatDate(t.end_date)}`}
                  </p>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <span className="text-xs font-medium px-2 py-1 rounded-full bg-amber-100 text-amber-800 capitalize">
                    {t.status}
                  </span>
                  <span className="flex items-center gap-1 text-sm text-gray-600">
                    <Users className="w-4 h-4" />
                    {t.player_count}
                  </span>
                </div>
              </div>
            </button>
          ))}
        </div>
      )}

      {selected && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-2xl sm:rounded-2xl max-h-[92vh] overflow-hidden flex flex-col shadow-xl">
            <div className="bg-gradient-to-r from-amber-500 to-orange-500 px-5 py-4 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-lg font-bold text-white truncate">{selected.name}</h2>
                <p className="text-sm text-white/90 mt-0.5">
                  {formatDate(selected.start_date)} — {formatDate(selected.end_date)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="p-2 rounded-lg bg-white/20 hover:bg-white/30 text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="overflow-y-auto flex-1 p-5 space-y-5">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="bg-amber-50 rounded-xl p-3 text-center">
                  <p className="text-xs text-amber-700">Estado</p>
                  <p className="text-sm font-bold text-amber-900 capitalize">{selected.status}</p>
                </div>
                <div className="bg-blue-50 rounded-xl p-3 text-center">
                  <p className="text-xs text-blue-700">Linhas</p>
                  <p className="text-sm font-bold text-blue-900">{selected.players.length}</p>
                </div>
                <div className="bg-green-50 rounded-xl p-3 text-center">
                  <p className="text-xs text-green-700">Pagos</p>
                  <p className="text-sm font-bold text-green-900">
                    {selected.players.filter(p => p.payment_status === 'paid').length}
                  </p>
                </div>
                <div className="bg-rose-50 rounded-xl p-3 text-center">
                  <p className="text-xs text-rose-700">A cobrar</p>
                  <p className="text-sm font-bold text-rose-900">
                    {selected.players
                      .filter(p => p.payment_status === 'pending')
                      .reduce((sum, p) => sum + (p.final_price || 0), 0)
                      .toFixed(2)}€
                  </p>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between gap-3 mb-3">
                  <h3 className="text-base font-semibold text-gray-900 flex items-center gap-2">
                    <Users className="w-5 h-5 text-gray-600" />
                    Jogadores Inscritos ({selected.players.length})
                  </h3>
                  {selected.players.length > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        printTournamentPlayerChecklist({
                          tournamentName: selected.name,
                          dateLabel: `${formatDate(selected.start_date)}${
                            selected.end_date !== selected.start_date
                              ? ` — ${formatDate(selected.end_date)}`
                              : ''
                          }`,
                          players: selected.players,
                        })
                      }
                      className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-gray-700 bg-gray-100 hover:bg-gray-200 rounded-lg transition"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      Imprimir
                    </button>
                  )}
                </div>

                {selected.players.length === 0 ? (
                  <p className="text-sm text-gray-400 italic py-4 text-center">Nenhum jogador inscrito</p>
                ) : (
                  <>
                  <div className="space-y-2">
                    {selected.players.map(player => (
                      <div
                        key={player.id}
                        className={`flex items-center gap-3 rounded-lg p-3 border ${
                          player.payment_status === 'paid'
                            ? 'bg-green-50 border-green-200'
                            : player.payment_status === 'exempt'
                            ? 'bg-blue-50 border-blue-200'
                            : 'bg-white border-gray-200'
                        }`}
                      >
                        <div className={`w-10 h-10 rounded-full flex items-center justify-center text-white text-sm font-bold ${
                          player.is_staff ? 'bg-blue-500' : player.is_member ? 'bg-green-500' : 'bg-gray-400'
                        }`}>
                          {player.name.charAt(0).toUpperCase()}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <p className="text-sm font-medium text-gray-900 truncate">{player.name}</p>
                            {player.category_name && (
                              <span className="text-[10px] font-medium text-purple-700 bg-purple-100 px-1.5 py-0.5 rounded-full">
                                {player.category_name}
                              </span>
                            )}
                            {player.team_name && (
                              <span className="text-[10px] font-medium text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded-full truncate max-w-[9rem]">
                                {player.team_name}
                              </span>
                            )}
                            {player.payment_status === 'paid' && player.payment_method && (
                              <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded-full ${
                                player.payment_method === 'cash'
                                  ? 'bg-green-100 text-green-700'
                                  : 'bg-blue-100 text-blue-700'
                              }`}>
                                {player.payment_method === 'cash' ? 'Cash' : 'Cartão'}
                              </span>
                            )}
                          </div>
                          {player.phone_number && (
                            <p className="text-xs text-gray-500">{player.phone_number}</p>
                          )}
                        </div>
                        <div className="text-right mr-1">
                          {player.is_staff ? (
                            <p className="text-sm font-bold text-blue-600">Isento</p>
                          ) : (
                            <p className="text-sm font-bold text-gray-900">
                              {player.final_price === 0 ? 'Grátis' : `${player.final_price}€`}
                            </p>
                          )}
                        </div>
                        {selected.allow_club_payment && player.payment_status !== 'exempt' && (
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => void handleTogglePayment(player.id, player.payment_status)}
                            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition ${
                              player.payment_status === 'paid'
                                ? 'bg-green-100 text-green-700 hover:bg-green-200'
                                : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                            }`}
                          >
                            {player.payment_status === 'paid' ? (
                              <><Check className="w-3.5 h-3.5" /> Pago</>
                            ) : (
                              <><Clock className="w-3.5 h-3.5" /> Pendente</>
                            )}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                  <div className="mt-4 pt-3 border-t border-gray-200 space-y-1.5 text-sm">
                    <div className="flex items-center justify-between">
                      <span className="text-gray-600">
                        Total Pagos:{' '}
                        {selected.players.filter(p => p.payment_status === 'paid').length}/
                        {selected.players.filter(p => p.payment_status !== 'exempt').length}
                      </span>
                      <span className="font-bold text-gray-900">
                        Total:{' '}
                        {selected.players
                          .filter(p => p.payment_status === 'paid')
                          .reduce((sum, p) => sum + (p.final_price || 0), 0)
                          .toFixed(2)}€
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-green-700">
                      <span className="font-medium">Total Cash</span>
                      <span className="font-bold">
                        {selected.players
                          .filter(p => p.payment_status === 'paid' && p.payment_method === 'cash')
                          .reduce((sum, p) => sum + (p.final_price || 0), 0)
                          .toFixed(2)}€
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-blue-700">
                      <span className="font-medium">Total Cartão</span>
                      <span className="font-bold">
                        {selected.players
                          .filter(p => p.payment_status === 'paid' && p.payment_method === 'card')
                          .reduce((sum, p) => sum + (p.final_price || 0), 0)
                          .toFixed(2)}€
                      </span>
                    </div>
                  </div>
                  </>
                )}
              </div>

              {selected.players.length > 0 && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleOpenBarTabs()}
                  className="w-full px-4 py-3 bg-orange-600 text-white rounded-xl hover:bg-orange-700 transition flex items-center justify-center gap-2 font-medium disabled:opacity-50"
                >
                  <CreditCard className="w-4 h-4" />
                  Abrir Contas no Bar para Jogadores
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {paymentChoicePlayer && selected && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[60] p-4">
          <div className="bg-white rounded-xl shadow-xl max-w-sm w-full">
            <div className="flex items-center justify-between p-4 border-b border-gray-100">
              <h2 className="text-lg font-semibold text-gray-900">Método de Pagamento</h2>
              <button
                type="button"
                onClick={() => setPaymentChoicePlayer(null)}
                className="p-2 hover:bg-gray-100 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4">
              <div className="text-center mb-4">
                <p className="text-sm text-gray-600">{paymentChoicePlayer.name}</p>
                {paymentChoicePlayer.category_name && (
                  <p className="text-xs text-purple-600 mt-0.5">{paymentChoicePlayer.category_name}</p>
                )}
                <p className="text-2xl font-bold text-gray-900 mt-1">
                  {(paymentChoicePlayer.final_price || 0).toFixed(2)} EUR
                </p>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleTogglePayment(paymentChoicePlayer.id, 'pending', 'cash')}
                  className="flex flex-col items-center gap-2 p-4 rounded-xl border-2 border-green-200 hover:border-green-400 hover:bg-green-50 transition disabled:opacity-50"
                >
                  <Banknote className="w-8 h-8 text-green-600" />
                  <span className="font-semibold text-green-700">Cash</span>
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleTogglePayment(paymentChoicePlayer.id, 'pending', 'card')}
                  className="flex flex-col items-center gap-2 p-4 rounded-xl border-2 border-blue-200 hover:border-blue-400 hover:bg-blue-50 transition disabled:opacity-50"
                >
                  <CreditCard className="w-8 h-8 text-blue-600" />
                  <span className="font-semibold text-blue-700">Cartão</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
