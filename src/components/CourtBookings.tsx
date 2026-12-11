import React, { useState, useEffect, useRef } from 'react';
import { supabase } from '../lib/supabase';
import { useI18n } from '../lib/i18nContext';
import { useAuth } from '../lib/authContext';
import {
  Calendar,
  List,
  Plus,
  X,
  Clock,
  MapPin,
  Phone,
  User,
  ChevronLeft,
  ChevronRight,
  Check,
  Edit2,
  Trash2,
  Award,
  Users,
  Trophy,
  Heart,
  AlertCircle,
  TrendingUp,
  UserCheck,
  CreditCard,
  Banknote,
  Printer
} from 'lucide-react';
import { normalizePhone } from '../lib/phoneUtils';
import { printTournamentPlayerChecklist } from '../lib/tournamentPlayerListPrint';

interface CourtSlotConfig {
  time: string;
  durations: number[];
}

interface ScheduleConfig {
  operating_start: string;
  operating_end: string;
  slots: CourtSlotConfig[];
}

interface CourtSlotsData {
  schedules?: {
    summer: ScheduleConfig;
    winter: ScheduleConfig;
  };
  // Legacy format
  operating_start?: string;
  operating_end?: string;
  slots?: CourtSlotConfig[];
}

// Helper: get active schedule from court_slots (handles legacy format)
const getActiveSchedule = (courtSlots: CourtSlotsData | null, activeSchedule: string): ScheduleConfig | null => {
  if (!courtSlots) return null;
  if (courtSlots.schedules) {
    return courtSlots.schedules[activeSchedule as 'summer' | 'winter'] || courtSlots.schedules.summer;
  }
  // Legacy format
  if (courtSlots.operating_start && courtSlots.slots) {
    return {
      operating_start: courtSlots.operating_start,
      operating_end: courtSlots.operating_end || '22:00',
      slots: courtSlots.slots,
    };
  }
  return null;
};

const DEFAULT_TZ = 'Europe/Lisbon';

const toClubHM = (d: Date, tz: string): { h: number; m: number } => {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(d);
  const h = Number(parts.find(p => p.type === 'hour')!.value);
  const m = Number(parts.find(p => p.type === 'minute')!.value);
  return { h, m };
};

const toClubDateStr = (d: Date, tz: string): string => {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: tz }).format(d);
};

const clubLocalToUTC = (dateStr: string, time: string, tz: string): Date => {
  const guess = new Date(`${dateStr}T${time}:00Z`);
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(guess);
  const gH = Number(parts.find(p => p.type === 'hour')!.value);
  const gM = Number(parts.find(p => p.type === 'minute')!.value);
  const gD = Number(parts.find(p => p.type === 'day')!.value);
  const [tH, tM] = time.split(':').map(Number);
  const tD = parseInt(dateStr.substring(8, 10));
  const rawDayDiff = tD - gD;
  const dayDiff = rawDayDiff > 1 ? -1 : rawDayDiff < -1 ? 1 : rawDayDiff;
  const diffMs = ((dayDiff * 1440) + (tH * 60 + tM) - (gH * 60 + gM)) * 60000;
  return new Date(guess.getTime() + diffMs);
};

// Helper: time to minutes, treating 00:00 as 1440 for end times
const timeToMinutes = (time: string, isEndTime = false): number => {
  const [h, m] = time.split(':').map(Number);
  const mins = h * 60 + m;
  return isEndTime && mins === 0 ? 1440 : mins;
};

/** Inícios de slot de 30 min entre abertura e fecho */
const generateOperatingSlotStarts = (start: string, end: string): string[] => {
  const slots: string[] = [];
  const startMinutes = timeToMinutes(start);
  const endMinutes = timeToMinutes(end, true);
  for (let m = startMinutes; m < endMinutes; m += 30) {
    const h = Math.floor(m / 60);
    const min = m % 60;
    slots.push(`${h.toString().padStart(2, '0')}:${min.toString().padStart(2, '0')}`);
  }
  return slots;
};

/** Horários com reserva ativa: mescla JSON guardado com grelha gerada a partir de abertura/fecho */
const getActiveSlotTimesForSchedule = (schedule: ScheduleConfig): string[] => {
  const starts = generateOperatingSlotStarts(schedule.operating_start, schedule.operating_end);
  const byTime = new Map(schedule.slots.map(s => [s.time, s]));
  return starts.filter(t => {
    const s = byTime.get(t);
    if (s) return s.durations.length > 0;
    return true;
  });
};

const getSlotConfigForTime = (schedule: ScheduleConfig, time: string): CourtSlotConfig | null => {
  const found = schedule.slots.find(s => s.time === time);
  if (found) return found;
  if (generateOperatingSlotStarts(schedule.operating_start, schedule.operating_end).includes(time)) {
    return { time, durations: [60, 90, 120] };
  }
  return null;
};

interface Court {
  id: string;
  name: string;
  type: string;
  hourly_rate: number;
  peak_rate: number;
  price_90min: number | null;
  price_120min: number | null;
  peak_price_90min: number | null;
  peak_price_120min: number | null;
  court_slots: CourtSlotsData | null;
}

interface Booking {
  id: string;
  court_id: string;
  start_time: string;
  end_time: string;
  booked_by_name: string | null;
  booked_by_phone: string | null;
  player1_name: string | null;
  player2_name: string | null;
  player3_name: string | null;
  player4_name: string | null;
  player1_phone: string | null;
  player2_phone: string | null;
  player3_phone: string | null;
  player4_phone: string | null;
  player1_is_member: boolean;
  player2_is_member: boolean;
  player3_is_member: boolean;
  player4_is_member: boolean;
  player1_discount: number;
  player2_discount: number;
  player3_discount: number;
  player4_discount: number;
  status: string;
  price: number;
  payment_status: string;
  notes: string | null;
  event_type: string;
  tournament_id?: string | null;
  tournament_match_id?: string | null;
  court?: Court;
}

interface TournamentDetails {
  id: string;
  name: string;
  start_date: string;
  end_date: string;
  status: string;
  format: string;
  registration_fee: number;
  member_price: number | null;
  non_member_price: number | null;
  allow_club_payment: boolean;
  club_id: string | null;
  players: TournamentPlayerInfo[];
}

interface TournamentPlayerInfo {
  id: string;
  name: string;
  phone_number: string | null;
  email: string | null;
  payment_status: string;
  payment_method: 'cash' | 'card' | null;
  category_name: string | null;
  is_member: boolean;
  is_staff: boolean;
  plan_name: string | null;
  discount_percent: number;
  final_price: number;
  player_account_id?: string | null;
}

interface MemberMatch {
  id: string;
  member_name: string;
  member_phone: string;
  discount_percent: number;
  plan_name: string;
}

interface PlayerData {
  name: string;
  phone: string;
  isMember: boolean;
  discount: number;
  planName: string;
}

interface OpenGame {
  id: string;
  creator_user_id: string;
  club_id: string;
  court_id: string | null;
  scheduled_at: string;
  duration_minutes: number;
  game_type: 'competitive' | 'friendly';
  gender: string;
  level_min: number | null;
  level_max: number | null;
  price_per_player: number;
  max_players: number;
  status: 'open' | 'full' | 'cancelled' | 'completed';
  notes: string | null;
  created_at: string;
  court_name?: string;
  creator_name?: string;
  creator_avatar?: string | null;
  players: OpenGamePlayer[];
}

interface OpenGamePlayer {
  id: string;
  user_id: string;
  player_account_id: string | null;
  status: 'confirmed' | 'pending' | 'rejected';
  position: number | null;
  payment_status?: 'pending' | 'paid';
  name?: string;
  avatar_url?: string | null;
  level?: number | null;
  player_category?: string | null;
  phone_number?: string | null;
  is_member?: boolean;
  discount_percent?: number;
  price?: number;
}

// Helper functions for Open Games
function formatDateTime(dateStr: string, tz: string = DEFAULT_TZ): string {
  const date = new Date(dateStr);
  return date.toLocaleString('pt-PT', {
    timeZone: tz,
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  });
}

function formatGameTime(dateStr: string, tz: string = DEFAULT_TZ): string {
  const date = new Date(dateStr);
  return date.toLocaleTimeString('pt-PT', {
    timeZone: tz,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  });
}

function getGameTypeLabel(type: string): string {
  return type === 'competitive' ? 'Competitivo' : 'Amigável';
}

function getGenderLabel(gender: string): string {
  switch (gender) {
    case 'male': return 'Masculino';
    case 'female': return 'Feminino';
    case 'mixed': return 'Misto';
    default: return 'Todos';
  }
}

function getGameStatusLabel(status: string): string {
  switch (status) {
    case 'open': return 'Aberto';
    case 'full': return 'Completo';
    case 'cancelled': return 'Cancelado';
    case 'completed': return 'Concluído';
    default: return status;
  }
}

function getGameStatusColor(status: string): string {
  switch (status) {
    case 'open': return 'bg-green-100 text-green-800';
    case 'full': return 'bg-blue-100 text-blue-800';
    case 'cancelled': return 'bg-red-100 text-red-800';
    case 'completed': return 'bg-gray-100 text-gray-800';
    default: return 'bg-gray-100 text-gray-800';
  }
}

function levelColors(level?: number | null): { bg: string; text: string; border: string; hex: string; hexTo: string } {
  const lvl = level ?? 0
  if (lvl >= 6) return { bg: 'bg-purple-600', text: 'text-white', border: 'border-purple-600', hex: '#9333ea', hexTo: '#7e22ce' }
  if (lvl >= 5) return { bg: 'bg-blue-600', text: 'text-white', border: 'border-blue-600', hex: '#2563eb', hexTo: '#1d4ed8' }
  if (lvl >= 4) return { bg: 'bg-green-600', text: 'text-white', border: 'border-green-600', hex: '#16a34a', hexTo: '#15803d' }
  if (lvl >= 3) return { bg: 'bg-yellow-500', text: 'text-white', border: 'border-yellow-500', hex: '#eab308', hexTo: '#ca8a04' }
  if (lvl >= 2) return { bg: 'bg-orange-500', text: 'text-white', border: 'border-orange-500', hex: '#f97316', hexTo: '#ea580c' }
  return { bg: 'bg-gray-400', text: 'text-white', border: 'border-gray-400', hex: '#9ca3af', hexTo: '#6b7280' }
}

const eventTypeColors: Record<string, { bg: string; bgHover: string; bgDragging: string; text: string; textSecondary: string }> = {
  match: {
    bg: 'bg-blue-100',
    bgHover: 'hover:bg-blue-200',
    bgDragging: 'bg-blue-200',
    text: 'text-blue-900',
    textSecondary: 'text-blue-700'
  },
  tournament: {
    bg: 'bg-amber-100',
    bgHover: 'hover:bg-amber-200',
    bgDragging: 'bg-amber-200',
    text: 'text-amber-900',
    textSecondary: 'text-amber-700'
  },
  training: {
    bg: 'bg-emerald-100',
    bgHover: 'hover:bg-emerald-200',
    bgDragging: 'bg-emerald-200',
    text: 'text-emerald-900',
    textSecondary: 'text-emerald-700'
  },
  event: {
    bg: 'bg-rose-100',
    bgHover: 'hover:bg-rose-200',
    bgDragging: 'bg-rose-200',
    text: 'text-rose-900',
    textSecondary: 'text-rose-700'
  },
  maintenance: {
    bg: 'bg-gray-200',
    bgHover: 'hover:bg-gray-300',
    bgDragging: 'bg-gray-300',
    text: 'text-gray-900',
    textSecondary: 'text-gray-600'
  },
  open_game: {
    bg: 'bg-indigo-100',
    bgHover: 'hover:bg-indigo-200',
    bgDragging: 'bg-indigo-200',
    text: 'text-indigo-900',
    textSecondary: 'text-indigo-700'
  }
};

const getEventColors = (eventType: string) => {
  return eventTypeColors[eventType] || eventTypeColors.match;
};

interface CourtBookingsProps {
  staffClubOwnerId?: string | null;
}

export default function CourtBookings({ staffClubOwnerId }: CourtBookingsProps) {
  const { t } = useI18n();
  const { user } = useAuth();
  const effectiveUserId = staffClubOwnerId || user?.id;
  const [view, setView] = useState<'calendar' | 'list'>('calendar');
  const [courts, setCourts] = useState<Court[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [selectedDate, setSelectedDate] = useState(new Date());
  const [showNewBooking, setShowNewBooking] = useState(false);
  const [loading, setLoading] = useState(true);
  const [selectedSlot, setSelectedSlot] = useState<{ courtId: string; hour: number } | null>(null);

  const [editingBooking, setEditingBooking] = useState<Booking | null>(null);
  const [searchingPlayer, setSearchingPlayer] = useState<number | null>(null);
  const [playerSearchResults, setPlayerSearchResults] = useState<Map<number, Array<{
    member_name: string;
    member_phone: string;
    plan: { name: string; court_discount_percent: number } | null;
  }>>>(new Map());
  const [focusedPlayerInput, setFocusedPlayerInput] = useState<number | null>(null);
  const [draggingBooking, setDraggingBooking] = useState<Booking | null>(null);
  const [dragOverSlot, setDragOverSlot] = useState<{ courtId: string; time: string } | null>(null);
  const [selectedOpenGame, setSelectedOpenGame] = useState<OpenGame | null>(null);
  const [selectedTournament, setSelectedTournament] = useState<TournamentDetails | null>(null);
  const [tournamentPaymentChoicePlayer, setTournamentPaymentChoicePlayer] = useState<TournamentPlayerInfo | null>(null);
  const [tournamentSummaries, setTournamentSummaries] = useState<Map<string, { playerCount: number; paidCount: number; playerNames: string[] }>>(new Map());

  const emptyPlayer: PlayerData = { name: '', phone: '', isMember: false, discount: 0, planName: '' };
  const [players, setPlayers] = useState<PlayerData[]>([
    { ...emptyPlayer },
    { ...emptyPlayer },
    { ...emptyPlayer },
    { ...emptyPlayer }
  ]);

  const [newBooking, setNewBooking] = useState({
    court_id: '',
    date: '',
    startTime: '09:00',
    duration: 1.5,
    notes: '',
    payment_status: 'pending',
    event_type: 'match'
  });
  const [selectedCourtIds, setSelectedCourtIds] = useState<string[]>([]);
  const [useEndTime, setUseEndTime] = useState(false);
  const [customEndTime, setCustomEndTime] = useState('10:30');

  const [operatingHours, setOperatingHours] = useState({ start: '08:00', end: '22:00' });
  const [clubActiveSchedule, setClubActiveSchedule] = useState<string>('summer');
  const [clubTimezone, setClubTimezone] = useState<string>(DEFAULT_TZ);

  useEffect(() => {
    if (effectiveUserId) {
      loadData();
    }
  }, [effectiveUserId, selectedDate]);

  // Realtime: auto-refresh on booking / open-game changes
  useEffect(() => {
    if (!effectiveUserId) return;
    const channel = supabase
      .channel('court-bookings-realtime')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'court_bookings' }, () => { loadData(); })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'open_games' }, () => { loadData(); })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'open_game_players' }, () => { loadData(); })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [effectiveUserId, selectedDate]);

  // Auto-refresh when tab regains focus (fallback for missed events)
  const lastForegroundRefresh = useRef(Date.now());
  useEffect(() => {
    const onVisChange = () => {
      if (document.visibilityState === 'visible') {
        const elapsed = Date.now() - lastForegroundRefresh.current;
        if (elapsed > 10_000 && effectiveUserId) {
          lastForegroundRefresh.current = Date.now();
          loadData();
        }
      }
    };
    document.addEventListener('visibilitychange', onVisChange);
    return () => document.removeEventListener('visibilitychange', onVisChange);
  }, [effectiveUserId, selectedDate]);

  const loadData = async () => {
    if (!effectiveUserId) return;

    const tz = clubTimezone;

    const dayStr = toClubDateStr(selectedDate, tz);
    const startOfDay = clubLocalToUTC(dayStr, '00:00', tz);
    const endOfDay = new Date(clubLocalToUTC(dayStr, '23:59', tz).getTime() + 59999);

    const [courtsResult, bookingsResult, settingsResult, clubResult] = await Promise.all([
      supabase
        .from('club_courts')
        .select('*')
        .eq('user_id', effectiveUserId)
        .eq('is_active', true)
        .order('sort_order')
        .order('name'),
      supabase
        .from('court_bookings')
        .select(`
          *,
          court:club_courts(*)
        `)
        .gte('start_time', startOfDay.toISOString())
        .lte('start_time', endOfDay.toISOString())
        .neq('status', 'cancelled')
        .order('start_time'),
      supabase
        .from('user_logo_settings')
        .select('booking_start_time, booking_end_time')
        .eq('user_id', effectiveUserId)
        .maybeSingle(),
      supabase
        .from('clubs')
        .select('id, active_schedule, timezone')
        .eq('owner_id', effectiveUserId)
        .maybeSingle()
    ]);

    // Update timezone from club data if available
    if (clubResult.data?.timezone) {
      setClubTimezone(clubResult.data.timezone);
    }

    if (courtsResult.data) {
      setCourts(courtsResult.data);
    }

    if (bookingsResult.data) {
      const filteredBookings = bookingsResult.data.filter(
        (b: any) => b.court?.user_id === effectiveUserId
      );
      setBookings(filteredBookings as Booking[]);

      // Pre-fetch tournament summaries for calendar cards
      const tournamentIds = [...new Set(
        filteredBookings
          .filter((b: any) => b.event_type === 'tournament' && b.tournament_id)
          .map((b: any) => b.tournament_id as string)
      )];

      if (tournamentIds.length > 0) {
        const { data: tournamentPlayers } = await supabase
          .from('players')
          .select('tournament_id, name, payment_status')
          .in('tournament_id', tournamentIds);

        const summaryMap = new Map<string, { playerCount: number; paidCount: number; playerNames: string[] }>();
        tournamentIds.forEach(tid => summaryMap.set(tid, { playerCount: 0, paidCount: 0, playerNames: [] }));

        (tournamentPlayers || []).forEach((p: any) => {
          const summary = summaryMap.get(p.tournament_id);
          if (summary) {
            summary.playerCount++;
            summary.playerNames.push(p.name);
            if (p.payment_status === 'paid') summary.paidCount++;
          }
        });

        setTournamentSummaries(summaryMap);
      } else {
        setTournamentSummaries(new Map());
      }
    }

    // Derive operating hours from per-court slots (use earliest start and latest end across all courts)
    const activeScheduleValue = clubResult.data?.active_schedule || 'summer';
    setClubActiveSchedule(activeScheduleValue);
    const clubActiveSchedule = activeScheduleValue;
    if (courtsResult.data && courtsResult.data.length > 0) {
      let earliestStartMin = 24 * 60;
      let latestEndMin = 0;
      let foundSlots = false;
      for (const court of courtsResult.data) {
        const schedule = getActiveSchedule(court.court_slots, clubActiveSchedule);
        if (schedule) {
          foundSlots = true;
          const startMin = timeToMinutes(schedule.operating_start);
          const endMin = timeToMinutes(schedule.operating_end, true);
          if (startMin < earliestStartMin) earliestStartMin = startMin;
          if (endMin > latestEndMin) latestEndMin = endMin;
        }
      }
      if (foundSlots) {
        const startH = Math.floor(earliestStartMin / 60);
        const startM = earliestStartMin % 60;
        const endVal = latestEndMin >= 1440 ? '00:00' : `${Math.floor(latestEndMin / 60).toString().padStart(2, '0')}:${(latestEndMin % 60).toString().padStart(2, '0')}`;
        setOperatingHours({
          start: `${startH.toString().padStart(2, '0')}:${startM.toString().padStart(2, '0')}`,
          end: endVal
        });
      } else if (settingsResult.data) {
        setOperatingHours({
          start: settingsResult.data.booking_start_time || '08:00',
          end: settingsResult.data.booking_end_time || '22:00'
        });
      }
    } else if (settingsResult.data) {
      setOperatingHours({
        start: settingsResult.data.booking_start_time || '08:00',
        end: settingsResult.data.booking_end_time || '22:00'
      });
    }

    setLoading(false);
  };

  const searchMemberForPlayer = async (playerIndex: number, name: string, phone: string) => {
    if (!effectiveUserId) return;
    if ((!name || name.length < 2) && (!phone || phone.length < 6)) {
      const newPlayers = [...players];
      newPlayers[playerIndex] = { ...newPlayers[playerIndex], isMember: false, discount: 0, planName: '' };
      setPlayers(newPlayers);
      setPlayerSearchResults(prev => {
        const newMap = new Map(prev);
        newMap.delete(playerIndex);
        return newMap;
      });
      return;
    }

    setSearchingPlayer(playerIndex);
    const normalizedPhone = phone ? normalizePhone(phone) : '';

    // Buscar em múltiplas fontes: membros, torneios e jogos abertos
    const allResults: Array<{
      member_name: string;
      member_phone: string;
      plan: { name: string; court_discount_percent: number } | null;
    }> = [];

    // 1. Buscar membros ativos
    let memberQuery = supabase
      .from('member_subscriptions')
      .select(`
        id,
        member_name,
        member_phone,
        plan:membership_plans(name, court_discount_percent)
      `)
      .eq('club_owner_id', effectiveUserId)
      .eq('status', 'active')
      .gte('end_date', new Date().toISOString().split('T')[0]);

    if (normalizedPhone && normalizedPhone.length >= 6) {
      memberQuery = memberQuery.or(`member_phone.ilike.%${normalizedPhone}%,member_phone.ilike.%${phone}%`);
    } else if (name && name.length >= 2) {
      memberQuery = memberQuery.ilike('member_name', `%${name}%`);
    }

    const { data: membersData } = await memberQuery.limit(10).order('member_name');
    if (membersData) {
      membersData.forEach((item: any) => {
        allResults.push({
          member_name: item.member_name,
          member_phone: item.member_phone,
          plan: item.plan
        });
      });
    }

    // 2. Buscar jogadores de torneios do clube
    const { data: clubsData } = await supabase
      .from('clubs')
      .select('id')
      .eq('owner_id', effectiveUserId)
      .limit(1)
      .maybeSingle();

    if (clubsData) {
      // Primeiro buscar os IDs dos torneios do clube
      const { data: tournamentsData } = await supabase
        .from('tournaments')
        .select('id')
        .eq('club_id', clubsData.id)
        .limit(100);

      if (tournamentsData && tournamentsData.length > 0) {
        const tournamentIds = tournamentsData.map(t => t.id);
        
        // Buscar jogadores desses torneios
        let tournamentPlayersQuery = supabase
          .from('players')
          .select('name, phone_number')
          .in('tournament_id', tournamentIds);

        if (normalizedPhone && normalizedPhone.length >= 6) {
          tournamentPlayersQuery = tournamentPlayersQuery.or(`phone_number.ilike.%${normalizedPhone}%,phone_number.ilike.%${phone}%`);
        } else if (name && name.length >= 2) {
          tournamentPlayersQuery = tournamentPlayersQuery.ilike('name', `%${name}%`);
        }

        const { data: tournamentPlayersData } = await tournamentPlayersQuery.limit(10).order('name');
        if (tournamentPlayersData) {
          tournamentPlayersData.forEach((item: any) => {
            // Verificar se já não está na lista (evitar duplicados)
            const exists = allResults.some(r => 
              r.member_name.toLowerCase() === item.name?.toLowerCase() && 
              r.member_phone === (item.phone_number || '')
            );
            if (!exists && item.name) {
              allResults.push({
                member_name: item.name,
                member_phone: item.phone_number || '',
                plan: null
              });
            }
          });
        }
      }
    }

    // 3. Buscar jogadores de jogos abertos do clube
    if (clubsData) {
      // Primeiro buscar os IDs dos jogos abertos do clube
      const { data: openGamesData } = await supabase
        .from('open_games')
        .select('id')
        .eq('club_id', clubsData.id)
        .limit(100);

      if (openGamesData && openGamesData.length > 0) {
        const gameIds = openGamesData.map(g => g.id);
        
        // Buscar jogadores desses jogos
        const { data: openGamePlayersData } = await supabase
          .from('open_game_players')
          .select('user_id')
          .in('game_id', gameIds);

        if (openGamePlayersData && openGamePlayersData.length > 0) {
          const userIds = [...new Set(openGamePlayersData.map(p => p.user_id))];
          
          // Buscar detalhes dos jogadores
          let playerAccountsQuery = supabase
            .from('player_accounts')
            .select('user_id, name, phone_number')
            .in('user_id', userIds);

          if (normalizedPhone && normalizedPhone.length >= 6) {
            playerAccountsQuery = playerAccountsQuery.or(`phone_number.ilike.%${normalizedPhone}%,phone_number.ilike.%${phone}%`);
          } else if (name && name.length >= 2) {
            playerAccountsQuery = playerAccountsQuery.ilike('name', `%${name}%`);
          }

          const { data: playerAccountsData } = await playerAccountsQuery.limit(10).order('name');
          
          if (playerAccountsData) {
            playerAccountsData.forEach((item: any) => {
              // Verificar se já não está na lista (evitar duplicados)
              const exists = allResults.some(r => 
                r.member_name.toLowerCase() === item.name?.toLowerCase() && 
                r.member_phone === (item.phone_number || '')
              );
              if (!exists && item.name) {
                allResults.push({
                  member_name: item.name,
                  member_phone: item.phone_number || '',
                  plan: null
                });
              }
            });
          }
        }
      }
    }

    // Ordenar resultados e limitar a 10
    const sortedResults = allResults
      .sort((a, b) => a.member_name.localeCompare(b.member_name))
      .slice(0, 10);

    const newResults = new Map(playerSearchResults);
    if (sortedResults.length > 0) {
      newResults.set(playerIndex, sortedResults);
    } else {
      newResults.delete(playerIndex);
    }
    setPlayerSearchResults(newResults);
    setSearchingPlayer(null);
  };

  const handlePlayerNameChange = (playerIndex: number, name: string) => {
    const newPlayers = [...players];
    newPlayers[playerIndex] = { ...newPlayers[playerIndex], name };
    setPlayers(newPlayers);
    if (name.length >= 2) {
      searchMemberForPlayer(playerIndex, name, players[playerIndex].phone);
    } else {
      setPlayerSearchResults(prev => {
        const newMap = new Map(prev);
        newMap.delete(playerIndex);
        return newMap;
      });
    }
  };

  const handleSelectPlayer = (playerIndex: number, result: {
    member_name: string;
    member_phone: string;
    plan: { name: string; court_discount_percent: number } | null;
  }) => {
    const newPlayers = [...players];
    const isMember = result.plan !== null;
    newPlayers[playerIndex] = {
      name: result.member_name,
      phone: result.member_phone,
      isMember: isMember,
      discount: result.plan?.court_discount_percent || 0,
      planName: result.plan?.name || ''
    };
    setPlayers(newPlayers);
    setPlayerSearchResults(prev => {
      const newMap = new Map(prev);
      newMap.delete(playerIndex);
      return newMap;
    });
    setFocusedPlayerInput(null);
  };

  const handleClearPlayer = (playerIndex: number) => {
    const newPlayers = [...players];
    newPlayers[playerIndex] = { ...emptyPlayer };
    setPlayers(newPlayers);
    setPlayerSearchResults(prev => {
      const newMap = new Map(prev);
      newMap.delete(playerIndex);
      return newMap;
    });
    setFocusedPlayerInput(null);
  };

  const handlePlayerPhoneChange = (playerIndex: number, phone: string) => {
    const newPlayers = [...players];
    newPlayers[playerIndex] = { ...newPlayers[playerIndex], phone };
    setPlayers(newPlayers);
    if (phone.length >= 6) {
      searchMemberForPlayer(playerIndex, players[playerIndex].name, phone);
    } else {
      setPlayerSearchResults(prev => {
        const newMap = new Map(prev);
        newMap.delete(playerIndex);
        return newMap;
      });
    }
  };

  const getEffectiveDurationHours = (): number => {
    if (useEndTime) {
      const [sh, sm] = newBooking.startTime.split(':').map(Number);
      const [eh, em] = customEndTime.split(':').map(Number);
      let diff = (eh * 60 + em) - (sh * 60 + sm);
      if (diff <= 0) diff += 1440;
      return diff / 60;
    }
    return newBooking.duration;
  };

  const getBasePriceForCourt = (court: Court) => {
    const durationHrs = getEffectiveDurationHours();
    const durationMin = Math.round(durationHrs * 60);
    if (durationMin === 90) return court.price_90min ?? court.hourly_rate * 1.5;
    if (durationMin === 120) return court.price_120min ?? court.hourly_rate * 2;
    return durationHrs * court.hourly_rate;
  };

  const getBasePrice = () => {
    const court = courts.find(c => c.id === newBooking.court_id);
    if (!court) return 0;
    return getBasePriceForCourt(court);
  };

  const getPriceBreakdown = () => {
    const basePrice = getBasePrice();
    const pricePerPlayer = basePrice / 4;
    let totalDiscount = 0;

    const breakdown = players.map((player, idx) => {
      if (player.isMember && player.discount > 0) {
        const playerDiscount = pricePerPlayer * (player.discount / 100);
        totalDiscount += playerDiscount;
        return {
          playerNum: idx + 1,
          name: player.name || `Player ${idx + 1}`,
          originalPrice: pricePerPlayer,
          discount: playerDiscount,
          finalPrice: pricePerPlayer - playerDiscount,
          isMember: true,
          discountPercent: player.discount
        };
      }
      return {
        playerNum: idx + 1,
        name: player.name || `Player ${idx + 1}`,
        originalPrice: pricePerPlayer,
        discount: 0,
        finalPrice: pricePerPlayer,
        isMember: false,
        discountPercent: 0
      };
    });

    return {
      basePrice,
      totalDiscount,
      finalPrice: basePrice - totalDiscount,
      breakdown
    };
  };

  const handleCreateBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveUserId) return;

    const courtIds = editingBooking
      ? [newBooking.court_id]
      : selectedCourtIds.length > 0
        ? selectedCourtIds
        : newBooking.court_id ? [newBooking.court_id] : [];

    if (courtIds.length === 0) return;

    const startTime = clubLocalToUTC(newBooking.date, newBooking.startTime, clubTimezone);
    let endTime: Date;
    if (useEndTime) {
      endTime = clubLocalToUTC(newBooking.date, customEndTime, clubTimezone);
      if (endTime <= startTime) endTime = new Date(endTime.getTime() + 86400000);
    } else {
      endTime = new Date(startTime.getTime() + newBooking.duration * 3600000);
    }

    const getPriceForCourt = (court: Court) => {
      const basePrice = getBasePriceForCourt(court);
      const pricePerPlayer = basePrice / 4;
      let totalDiscount = 0;
      for (const player of players) {
        if (player.isMember && player.discount > 0) {
          totalDiscount += pricePerPlayer * (player.discount / 100);
        }
      }
      return basePrice - totalDiscount;
    };

    const buildBookingData = (courtId: string) => {
      const court = courts.find((c) => c.id === courtId);
      const price = court ? getPriceForCourt(court) : getPriceBreakdown().finalPrice;
      return {
        court_id: courtId,
        start_time: startTime.toISOString(),
        end_time: endTime.toISOString(),
        booked_by_name: players[0].name || null,
        booked_by_phone: players[0].phone || null,
        player1_name: players[0].name || null,
        player1_phone: players[0].phone || null,
        player1_is_member: players[0].isMember,
        player1_discount: players[0].discount,
        player2_name: players[1].name || null,
        player2_phone: players[1].phone || null,
        player2_is_member: players[1].isMember,
        player2_discount: players[1].discount,
        player3_name: players[2].name || null,
        player3_phone: players[2].phone || null,
        player3_is_member: players[2].isMember,
        player3_discount: players[2].discount,
        player4_name: players[3].name || null,
        player4_phone: players[3].phone || null,
        player4_is_member: players[3].isMember,
        player4_discount: players[3].discount,
        notes: newBooking.notes || null,
        price,
        payment_status: newBooking.payment_status,
        event_type: newBooking.event_type
      };
    };

    if (editingBooking) {
      const { error } = await supabase
        .from('court_bookings')
        .update(buildBookingData(courtIds[0]))
        .eq('id', editingBooking.id);

      if (!error) {
        setShowNewBooking(false);
        setEditingBooking(null);
        resetBookingForm();
        loadData();
      }
    } else {
      const rows = courtIds.map((cid) => ({
        ...buildBookingData(cid),
        user_id: effectiveUserId,
        status: 'confirmed'
      }));

      const { error, data: insertedRows } = await supabase
        .from('court_bookings')
        .insert(rows)
        .select();

      if (!error && insertedRows?.length) {
        for (const row of insertedRows) {
          const court = courts.find((c) => c.id === row.court_id);
          try {
            await fetch(
              `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/notify-manager`,
              {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'Authorization': `Bearer ${import.meta.env.VITE_SUPABASE_ANON_KEY}`,
                },
                body: JSON.stringify({
                  userId: effectiveUserId,
                  type: 'booking_created',
                  bookingId: row.id,
                  courtName: court?.name || '?',
                  playerName: players[0].name || players[0].phone || 'Cliente',
                  playerNames: players.map((p) => p.name || p.phone).filter(Boolean),
                  scheduledAt: row.start_time,
                  endAt: row.end_time,
                }),
              }
            );
          } catch (notifyError) {
            console.error('Error notifying manager:', notifyError);
          }
        }

        setShowNewBooking(false);
        resetBookingForm();
        loadData();
      }
    }
  };

  const loadOpenGameDetails = async (gameId: string) => {
    if (!effectiveUserId) return;

    try {
      // Fetch the open game
      const { data: gameData, error: gameError } = await supabase
        .from('open_games')
        .select('*')
        .eq('id', gameId)
        .single();

      if (gameError || !gameData) {
        console.error('Error fetching open game:', gameError);
        return;
      }

      // Get court name
      let courtName = '';
      if (gameData.court_id) {
        const { data: court } = await supabase
          .from('club_courts')
          .select('name')
          .eq('id', gameData.court_id)
          .single();
        if (court) courtName = court.name;
      }

      // Get all game players
      const { data: playersData } = await supabase
        .from('open_game_players')
        .select('*')
        .eq('game_id', gameId);

      // Get player details from player_accounts
      let playerDetailsMap: Record<string, { name: string; avatar_url: string | null; level: number | null; player_category: string | null; phone_number: string | null }> = {};
      if (playersData && playersData.length > 0) {
        const userIds = [...new Set(playersData.map(p => p.user_id))];
        const { data: accounts } = await supabase
          .from('player_accounts')
          .select('user_id, name, avatar_url, level, player_category, phone_number')
          .in('user_id', userIds);
        if (accounts) {
          accounts.forEach(a => {
            playerDetailsMap[a.user_id] = {
              name: a.name,
              avatar_url: a.avatar_url,
              level: a.level,
              player_category: a.player_category,
              phone_number: a.phone_number
            };
          });
        }
      }

      // Get creator details
      const creatorDetails = playerDetailsMap[gameData.creator_user_id];

      // Check which players are club members
      const playerPhones = Object.values(playerDetailsMap)
        .map(p => p.phone_number)
        .filter(Boolean)
        .map(normalizePhone);
      
      let memberDiscountsMap: Record<string, number> = {};
      if (playerPhones.length > 0) {
        const { data: members } = await supabase
          .from('member_subscriptions')
          .select(`
            member_phone,
            plan:membership_plans(court_discount_percent)
          `)
          .eq('club_owner_id', effectiveUserId)
          .eq('status', 'active')
          .gte('end_date', new Date().toISOString().split('T')[0])
          .in('member_phone', playerPhones);
        
        if (members) {
          members.forEach((m: any) => {
            if (m.member_phone && m.plan) {
              memberDiscountsMap[normalizePhone(m.member_phone)] = m.plan.court_discount_percent || 0;
            }
          });
        }
      }

      // Map players with details, member status, and calculate prices
      const basePrice = gameData.price_per_player || 0;
      const players: OpenGamePlayer[] = (playersData || []).map(p => {
        const playerDetails = playerDetailsMap[p.user_id];
        const playerPhone = playerDetails?.phone_number ? normalizePhone(playerDetails.phone_number) : null;
        const isMember = playerPhone ? memberDiscountsMap.hasOwnProperty(playerPhone) : false;
        const discountPercent = isMember && playerPhone ? memberDiscountsMap[playerPhone] : 0;
        const finalPrice = basePrice - (basePrice * discountPercent / 100);
        
        return {
          ...p,
          name: playerDetails?.name || 'Jogador',
          avatar_url: playerDetails?.avatar_url,
          level: playerDetails?.level,
          player_category: playerDetails?.player_category,
          phone_number: playerDetails?.phone_number,
          is_member: isMember,
          discount_percent: discountPercent,
          price: finalPrice
        };
      });

      const openGame: OpenGame = {
        ...gameData,
        court_name: courtName,
        creator_name: creatorDetails?.name || 'Desconhecido',
        creator_avatar: creatorDetails?.avatar_url,
        players
      };

      setSelectedOpenGame(openGame);
    } catch (error) {
      console.error('Error loading open game details:', error);
    }
  };

  // Helper: notify all players in an open game that it was cancelled by the club
  const notifyPlayersGameCancelled = async (gameId: string) => {
    try {
      // Get game details (court, club, scheduled time)
      const { data: game } = await supabase
        .from('open_games')
        .select('id, court_id, club_id, scheduled_at')
        .eq('id', gameId)
        .maybeSingle();

      if (!game) return;

      // Get court name
      let courtName = 'Campo';
      if (game.court_id) {
        const { data: court } = await supabase
          .from('club_courts')
          .select('name')
          .eq('id', game.court_id)
          .maybeSingle();
        if (court) courtName = court.name;
      }

      // Get club name
      let clubName = 'Clube';
      if (game.club_id) {
        const { data: club } = await supabase
          .from('clubs')
          .select('name')
          .eq('id', game.club_id)
          .maybeSingle();
        if (club) clubName = club.name;
      }

      // Format date/time
      const gameDate = new Date(game.scheduled_at);
      const dateStr = gameDate.toLocaleDateString('pt-PT', { timeZone: clubTimezone, day: '2-digit', month: '2-digit' });
      const timeStr = gameDate.toLocaleTimeString('pt-PT', { timeZone: clubTimezone, hour: '2-digit', minute: '2-digit' });

      // Get all players in the game
      const { data: gamePlayers } = await supabase
        .from('open_game_players')
        .select('player_account_id, user_id')
        .eq('game_id', gameId);

      if (!gamePlayers || gamePlayers.length === 0) return;

      const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
      const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

      // Send push notification to each player
      for (const player of gamePlayers) {
        const pushBody: Record<string, unknown> = {
          payload: {
            title: '❌ Jogo Cancelado pelo Clube',
            body: `O teu jogo em ${courtName} (${clubName}) dia ${dateStr} às ${timeStr} foi cancelado pelo clube.`,
            url: '/',
            tag: `game-cancelled-${gameId}`
          },
          appSource: 'player'
        };

        if (player.player_account_id) {
          pushBody.playerAccountId = player.player_account_id;
        } else if (player.user_id) {
          pushBody.userId = player.user_id;
        } else {
          continue;
        }

        try {
          await fetch(`${supabaseUrl}/functions/v1/send-push-notification`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${supabaseAnonKey}`
            },
            body: JSON.stringify(pushBody)
          });
        } catch (pushErr) {
          console.error('[Notify] Error sending push to player:', pushErr);
        }
      }
    } catch (err) {
      console.error('[Notify] Error notifying players about game cancellation:', err);
    }
  };

  const handleCancelOpenGame = async (gameId: string) => {
    if (!confirm('Cancelar este jogo? Todos os jogadores serão notificados.')) {
      return;
    }

    // Notify players BEFORE cancelling (so we can still read game data)
    await notifyPlayersGameCancelled(gameId);

    const { error } = await supabase
      .from('open_games')
      .update({ status: 'cancelled' })
      .eq('id', gameId);

    if (!error) {
      // Also cancel the court booking
      const { data: bookings } = await supabase
        .from('court_bookings')
        .select('id')
        .eq('event_type', 'open_game')
        .ilike('notes', `%ID: ${gameId}%`);
      
      if (bookings && bookings.length > 0) {
        await supabase
          .from('court_bookings')
          .update({ status: 'cancelled' })
          .eq('id', bookings[0].id);
      }

      setSelectedOpenGame(null);
      loadData();
    }
  };

  const handleDeleteOpenGame = async (gameId: string) => {
    if (!confirm('Eliminar este jogo permanentemente? Esta ação não pode ser revertida.')) {
      return;
    }

    // Notify players BEFORE deleting (so we can still read game data)
    await notifyPlayersGameCancelled(gameId);

    // Delete the court booking first
    const { data: bookings } = await supabase
      .from('court_bookings')
      .select('id')
      .eq('event_type', 'open_game')
      .ilike('notes', `%ID: ${gameId}%`);
    
    if (bookings && bookings.length > 0) {
      await supabase
        .from('court_bookings')
        .delete()
        .eq('id', bookings[0].id);
    }

    // Delete the open game (players will be deleted automatically due to CASCADE)
    const { error } = await supabase
      .from('open_games')
      .delete()
      .eq('id', gameId);

    if (!error) {
      setSelectedOpenGame(null);
      loadData();
    }
  };

  const handleTogglePlayerPayment = async (playerId: string, currentStatus: string) => {
    const newStatus = currentStatus === 'paid' ? 'pending' : 'paid';
    
    console.log('[Payment] Toggling payment:', { playerId, currentStatus, newStatus });
    
    // Update payment status
    const { error, data: updateData } = await supabase
      .from('open_game_players')
      .update({ payment_status: newStatus })
      .eq('id', playerId)
      .select();

    console.log('[Payment] Update result:', { error, updateData });

    if (!error && selectedOpenGame) {
      const player = selectedOpenGame.players.find(p => p.id === playerId);
      console.log('[Payment] Player found:', player);
      
      if (player) {
        // HUB-95: never create/rewrite player_accounts or phones on payment.
        const playerAccountId =
          (player as { player_account_id?: string | null }).player_account_id || null;
        const phoneForTx = player.phone_number || 'unknown';
        console.log('[Payment] Account:', playerAccountId, 'Phone:', phoneForTx, 'Price:', player.price);

        if (newStatus === 'paid') {
          const rpcParams: any = {
            p_club_owner_id: effectiveUserId,
            p_player_name: player.name || 'Jogador',
            p_player_phone: phoneForTx,
            p_transaction_type: 'open_game',
            p_amount: player.price || 0,
            p_reference_id: selectedOpenGame.id,
            p_reference_type: 'open_game',
            p_notes: `Jogo Aberto: ${getGameTypeLabel(selectedOpenGame.game_type)} - ${selectedOpenGame.court_name || 'Campo'}`
          };
          if (playerAccountId) rpcParams.p_player_account_id = playerAccountId;

          console.log('[Payment] Creating transaction via RPC:', rpcParams);
          const { data: txResult, error: txError } = await supabase.rpc('insert_player_transaction', rpcParams);
          console.log('[Payment] Transaction result:', { txResult, txError });
        } else {
          console.log('[Payment] Deleting transaction via RPC');
          const { data: delResult, error: delError } = await supabase.rpc('delete_player_transaction', {
            p_club_owner_id: effectiveUserId,
            p_reference_id: selectedOpenGame.id,
            p_reference_type: 'open_game',
            p_player_name: player.name || ''
          });
          console.log('[Payment] Delete result:', { delResult, delError });
        }
      }

      // 4. Update court_booking with player names and payment status
      // Get all confirmed players (after reload will have updated payment status)
      const confirmedPlayers = selectedOpenGame.players
        .filter(p => p.status === 'confirmed')
        .sort((a, b) => (a.position || 0) - (b.position || 0));

      // Find the booking
      const { data: gameBookings } = await supabase
        .from('court_bookings')
        .select('id')
        .eq('event_type', 'open_game')
        .ilike('notes', `%${selectedOpenGame.id}%`)
        .limit(1);

      if (gameBookings && gameBookings.length > 0) {
        const bookingUpdate: any = {};
        
        // Update player names (always, to fix "Jogador" issue)
        confirmedPlayers.forEach((p, idx) => {
          if (idx < 4) {
            bookingUpdate[`player${idx + 1}_name`] = p.name || 'Jogador';
            bookingUpdate[`player${idx + 1}_phone`] = p.phone_number || null;
            bookingUpdate[`player${idx + 1}_is_member`] = p.is_member || false;
            bookingUpdate[`player${idx + 1}_discount`] = p.discount_percent || 0;
          }
        });

        // Check if all confirmed players have paid
        const { data: updatedPlayers } = await supabase
          .from('open_game_players')
          .select('payment_status, status')
          .eq('game_id', selectedOpenGame.id);

        if (updatedPlayers) {
          const allConfirmed = updatedPlayers.filter(p => p.status === 'confirmed');
          const allPaid = allConfirmed.every(p => p.payment_status === 'paid');
          
          console.log('[Payment] Payment check:', { 
            confirmedCount: allConfirmed.length, 
            allPaid,
            statuses: updatedPlayers.map(p => ({ status: p.status, payment: p.payment_status }))
          });

          // Update booking payment status
          if (allConfirmed.length > 0 && allPaid) {
            bookingUpdate.payment_status = 'paid';
          } else {
            bookingUpdate.payment_status = 'pending';
          }
        }

        console.log('[Payment] Updating booking:', bookingUpdate);

        await supabase
          .from('court_bookings')
          .update(bookingUpdate)
          .eq('id', gameBookings[0].id);

        // Refresh bookings list
        loadData();
      }

      // Reload the game details to refresh
      await loadOpenGameDetails(selectedOpenGame.id);
    }
  };

  // =============================================
  // TOURNAMENT DETAILS
  // =============================================
  const loadTournamentDetails = async (tournamentId: string) => {
    if (!effectiveUserId) return;

    // 1. Fetch tournament data (try with new columns first, fallback to basic columns)
    let tournament: any = null;
    let tournamentError: any = null;
    let usingFallback = false;

    const { data: fullTournament, error: fullError } = await supabase
      .from('tournaments')
      .select('id, name, start_date, end_date, status, format, registration_fee, member_price, non_member_price, allow_club_payment, club_id')
      .eq('id', tournamentId)
      .maybeSingle();

    if (fullError && fullError.code === '42703') {
      // Column doesn't exist yet - try without new columns
      console.warn('[Tournament] ⚠️ MIGRAÇÃO NÃO APLICADA! Colunas member_price/non_member_price não existem. Aplique a migração SQL no Supabase Dashboard.');
      usingFallback = true;
      const { data: basicTournament, error: basicError } = await supabase
        .from('tournaments')
        .select('id, name, start_date, end_date, status, format, registration_fee, club_id')
        .eq('id', tournamentId)
        .maybeSingle();
      
      if (basicTournament) {
        tournament = {
          ...basicTournament,
          member_price: null,
          non_member_price: null,
          allow_club_payment: false,
        };
      }
      tournamentError = basicError;
    } else {
      tournament = fullTournament;
      tournamentError = fullError;
    }

    console.log('[Tournament] Data loaded:', {
      usingFallback,
      registration_fee: tournament?.registration_fee,
      member_price: tournament?.member_price,
      non_member_price: tournament?.non_member_price,
      allow_club_payment: tournament?.allow_club_payment,
    });

    if (!tournament) {
      console.error('[Tournament] Tournament not found or access denied:', tournamentId, tournamentError);
      
      // Fallback: try to get basic info from the booking itself
      const matchingBooking = bookings.find(b => b.tournament_id === tournamentId);
      if (matchingBooking) {
        // Fetch players directly - they may be accessible even if tournament isn't
        let fallbackPlayers: any[] | null = null;
        const { data: fbWithMethod, error: fbMethodErr } = await supabase
          .from('players')
          .select('id, name, phone_number, email, payment_status, payment_method, category_id, player_account_id')
          .eq('tournament_id', tournamentId)
          .order('name');
        if (fbMethodErr?.code === '42703') {
          const { data: fbBasic } = await supabase
            .from('players')
            .select('id, name, phone_number, email, payment_status, category_id, player_account_id')
            .eq('tournament_id', tournamentId)
            .order('name');
          fallbackPlayers = (fbBasic || []).map(p => ({ ...p, payment_method: null }));
        } else {
          fallbackPlayers = fbWithMethod;
        }

        const playerInfos: TournamentPlayerInfo[] = (fallbackPlayers || []).map((p: any) => ({
          id: p.id,
          name: p.name,
          phone_number: p.phone_number,
          email: p.email,
          payment_status: p.payment_status || 'pending',
          payment_method: p.payment_method === 'cash' || p.payment_method === 'card' ? p.payment_method : null,
          category_name: null,
          is_member: false,
          is_staff: false,
          plan_name: null,
          discount_percent: 0,
          final_price: 0,
          player_account_id: p.player_account_id || null,
        }));

        setSelectedTournament({
          id: tournamentId,
          name: matchingBooking.booked_by_name || 'Torneio',
          start_date: toClubDateStr(new Date(matchingBooking.start_time), clubTimezone),
          end_date: toClubDateStr(new Date(matchingBooking.end_time), clubTimezone),
          status: 'active',
          format: '',
          registration_fee: 0,
          member_price: null,
          non_member_price: null,
          allow_club_payment: false,
          club_id: null,
          players: playerInfos,
        });
        return;
      }
      
      alert('Não foi possível carregar os detalhes do torneio. Verifique se o torneio está associado ao seu clube.');
      return;
    }

    // 2. Fetch all players in this tournament
    let players: any[] | null = null;
    const { data: playersWithMethod, error: playersMethodError } = await supabase
      .from('players')
      .select('id, name, phone_number, email, payment_status, payment_method, category_id, player_account_id')
      .eq('tournament_id', tournamentId)
      .order('name');

    if (playersMethodError?.code === '42703') {
      const { data: playersBasic } = await supabase
        .from('players')
        .select('id, name, phone_number, email, payment_status, category_id, player_account_id')
        .eq('tournament_id', tournamentId)
        .order('name');
      players = (playersBasic || []).map(p => ({ ...p, payment_method: null }));
    } else {
      players = playersWithMethod;
    }

    // 3. Fetch categories for this tournament (with fallback for missing columns)
    let categories: any[] | null = null;
    const { data: fullCategories, error: catError } = await supabase
      .from('tournament_categories')
      .select('id, name, member_price, non_member_price, registration_fee')
      .eq('tournament_id', tournamentId);

    if (catError && catError.code === '42703') {
      console.warn('[Tournament] ⚠️ Colunas member_price/non_member_price não existem em tournament_categories. Usando query básica.');
      const { data: basicCategories } = await supabase
        .from('tournament_categories')
        .select('id, name, registration_fee')
        .eq('tournament_id', tournamentId);
      categories = (basicCategories || []).map(c => ({
        ...c,
        member_price: null,
        non_member_price: null,
      }));
    } else {
      categories = fullCategories;
    }

    // 4. Fetch active member subscriptions for this club
    const { data: memberSubs } = await supabase
      .from('member_subscriptions')
      .select('member_name, member_phone, plan:membership_plans(name, court_discount_percent)')
      .eq('club_owner_id', effectiveUserId)
      .eq('status', 'active')
      .gte('end_date', new Date().toISOString().split('T')[0]);

    console.log('[Tournament] Member subscriptions found:', memberSubs?.length || 0, memberSubs?.map((s: any) => ({ name: s.member_name, phone: s.member_phone, plan: s.plan?.name })));

    // 5. Build player info with member check
    const memberMap = new Map<string, { discount: number; tournamentDiscount: number; planName: string }>();
    if (memberSubs) {
      memberSubs.forEach((sub: any) => {
        const phone = normalizePhone(sub.member_phone || '');
        const name = (sub.member_name || '').toLowerCase().trim();
        const discount = sub.plan?.court_discount_percent || 0;
        const tournamentDiscount = sub.plan?.tournament_discount_percent || 0;
        const planName = sub.plan?.name || '';
        if (phone) memberMap.set(phone, { discount, tournamentDiscount, planName });
        if (name) memberMap.set(name, { discount, tournamentDiscount, planName });
      });
    }

    const categoryMap = new Map<string, any>();
    if (categories) {
      categories.forEach((c: any) => categoryMap.set(c.id, c));
    }

    // Parse tournament prices as numbers to avoid string comparison issues
    const tournRegFee = Number(tournament.registration_fee) || 0;
    const tournMemberPrice = Number(tournament.member_price) || 0;
    const tournNonMemberPrice = Number(tournament.non_member_price) || 0;

    console.log('[Tournament] Parsed prices:', { tournRegFee, tournMemberPrice, tournNonMemberPrice, usingFallback });

    const playerInfos: TournamentPlayerInfo[] = (players || []).map(p => {
      const phone = normalizePhone(p.phone_number || '');
      const name = (p.name || '').toLowerCase().trim();
      const memberInfo = memberMap.get(phone) || memberMap.get(name);
      const isMember = !!memberInfo;
      const planName = memberInfo?.planName || null;
      const tournamentDiscountPercent = memberInfo?.tournamentDiscount || 0;
      
      const isStaff = isMember && planName ? planName.toLowerCase().includes('staff') : false;

      const category = p.category_id ? categoryMap.get(p.category_id) : null;
      const catRegFee = Number(category?.registration_fee) || 0;
      const catMemberPrice = Number(category?.member_price) || 0;
      const catNonMemberPrice = Number(category?.non_member_price) || 0;

      let basePrice = 0;
      
      if (isStaff) {
        basePrice = 0;
      } else if (isMember) {
        if (catMemberPrice > 0) {
          basePrice = catMemberPrice;
        } else if (tournMemberPrice > 0) {
          basePrice = tournMemberPrice;
        } else if (catRegFee > 0) {
          basePrice = catRegFee;
        } else {
          basePrice = tournRegFee;
        }
      } else {
        if (catNonMemberPrice > 0) {
          basePrice = catNonMemberPrice;
        } else if (tournNonMemberPrice > 0) {
          basePrice = tournNonMemberPrice;
        } else if (catRegFee > 0) {
          basePrice = catRegFee;
        } else {
          basePrice = tournRegFee;
        }
      }

      // tournament_discount_percent aplica-se sempre que > 0 e não há member_price específico
      const usedMemberSpecificPrice = isMember && !isStaff && (catMemberPrice > 0 || tournMemberPrice > 0);
      const finalPrice = !isStaff && isMember && tournamentDiscountPercent > 0 && !usedMemberSpecificPrice
        ? basePrice * (1 - tournamentDiscountPercent / 100) 
        : basePrice;

      const categoryName = category?.name || null;

      console.log(`[Tournament] Player "${p.name}": isMember=${isMember}, isStaff=${isStaff}, plan=${planName}, basePrice=${basePrice}, finalPrice=${finalPrice}, tournDiscount=${tournamentDiscountPercent}%, catMemberPrice=${catMemberPrice}, tournMemberPrice=${tournMemberPrice}, regFee=${tournRegFee}`);

      const rawMethod = p.payment_method;
      const paymentMethod = rawMethod === 'cash' || rawMethod === 'card' ? rawMethod : null;

      return {
        id: p.id,
        name: p.name,
        phone_number: p.phone_number,
        email: p.email,
        payment_status: isStaff ? 'exempt' : (p.payment_status || 'pending'),
        payment_method: isStaff ? null : paymentMethod,
        category_name: categoryName,
        is_member: isMember,
        is_staff: isStaff,
        plan_name: planName,
        discount_percent: tournamentDiscountPercent,
        final_price: Math.round(finalPrice * 100) / 100,
        player_account_id: p.player_account_id || null,
      };
    });

    setSelectedTournament({
      ...tournament,
      registration_fee: tournament.registration_fee || 0,
      member_price: tournament.member_price,
      non_member_price: tournament.non_member_price,
      allow_club_payment: tournament.allow_club_payment || false,
      players: playerInfos,
    });
  };

  const handleToggleTournamentPlayerPayment = async (
    playerId: string,
    currentStatus: string,
    paymentMethod?: 'cash' | 'card',
  ) => {
    if (!selectedTournament || !effectiveUserId) return;

    const newStatus = currentStatus === 'paid' ? 'pending' : 'paid';
    const player = selectedTournament.players.find(p => p.id === playerId);
    if (!player) return;

    if (newStatus === 'paid' && !paymentMethod) {
      setTournamentPaymentChoicePlayer(player);
      return;
    }

    // 1. Update payment_status (+ method) in players table
    const { error } = await supabase
      .from('players')
      .update({
        payment_status: newStatus,
        payment_method: newStatus === 'paid' ? (paymentMethod || null) : null,
      })
      .eq('id', playerId);

    if (error) {
      console.error('[Tournament] Error updating player payment:', error);
      return;
    }

    // HUB-95: never create/rewrite player_accounts or phones on payment.
    const playerAccountId = player.player_account_id || null;
    const phoneForTx = player.phone_number || 'unknown';
    const methodLabel =
      paymentMethod === 'cash' ? 'Cash' : paymentMethod === 'card' ? 'Cartão' : null;

    if (newStatus === 'paid') {
      const rpcParams: any = {
        p_club_owner_id: effectiveUserId,
        p_player_name: player.name,
        p_player_phone: phoneForTx,
        p_transaction_type: 'tournament',
        p_amount: player.final_price || 0,
        p_reference_id: player.id,
        p_reference_type: 'tournament_player',
        p_notes: `Torneio: ${selectedTournament.name}${player.category_name ? ' - ' + player.category_name : ''}${methodLabel ? ` (${methodLabel})` : ''}`
      };
      if (playerAccountId) rpcParams.p_player_account_id = playerAccountId;

      const { error: txError } = await supabase.rpc('insert_player_transaction', rpcParams);
      if (txError) {
        console.error('[Tournament] Error creating player transaction:', txError, rpcParams);
      }
    } else {
      const { error: delError } = await supabase.rpc('delete_player_transaction', {
        p_club_owner_id: effectiveUserId,
        p_reference_id: player.id,
        p_reference_type: 'tournament_player',
        p_player_name: player.name,
        p_player_phone: phoneForTx === 'unknown' ? null : phoneForTx,
      });
      if (delError) {
        console.error('[Tournament] Error deleting player transaction:', delError);
      }
    }

    setTournamentPaymentChoicePlayer(null);
    // Reload tournament details
    await loadTournamentDetails(selectedTournament.id);
    loadData();
  };

  const handleOpenBarTabsForTournament = async () => {
    if (!selectedTournament || !effectiveUserId) return;

    const players = selectedTournament.players;
    if (players.length === 0) {
      alert('Nenhum jogador inscrito neste torneio.');
      return;
    }

    // Check which players already have a tab for this tournament
    const { data: existingTabs } = await supabase
      .from('bar_tabs')
      .select('player_name, player_phone')
      .eq('club_owner_id', effectiveUserId)
      .eq('tournament_id', selectedTournament.id);

    const existingNames = new Set(existingTabs?.map(t => t.player_name.toLowerCase()) || []);

    const newPlayers = players.filter(p => !existingNames.has(p.name.toLowerCase()));

    if (newPlayers.length === 0) {
      alert('Todos os jogadores ja tem conta aberta no bar para este torneio.');
      return;
    }

    // Create tabs for all new players (with player_account_id lookup)
    const tabsToCreate = await Promise.all(newPlayers.map(async (p) => {
      let playerAccountId: string | null = null;
      if (p.phone_number) {
        const normalizedPhone = p.phone_number.replace(/\s+/g, '');
        const { data: existingAccount } = await supabase
          .from('player_accounts')
          .select('id')
          .eq('phone_number', normalizedPhone)
          .maybeSingle();
        
        playerAccountId = existingAccount?.id || null;
      }

      return {
        club_owner_id: effectiveUserId,
        player_name: p.name,
        player_phone: p.phone_number || null,
        player_account_id: playerAccountId,
        tournament_id: selectedTournament.id,
        tournament_name: selectedTournament.name
      };
    }));

    const { error } = await supabase.from('bar_tabs').insert(tabsToCreate);

    if (error) {
      console.error('[BarTabs] Error creating tabs:', error);
      alert('Erro ao criar contas no bar. Verifique a consola.');
    } else {
      alert(`${newPlayers.length} conta(s) criada(s) no bar com sucesso!`);
    }
  };

  const handleOpenBarTabsForOpenGame = async () => {
    if (!selectedOpenGame || !effectiveUserId) return;

    const confirmedPlayers = selectedOpenGame.players.filter(p => p.status === 'confirmed');
    if (confirmedPlayers.length === 0) {
      alert('Nenhum jogador confirmado neste jogo.');
      return;
    }

    // Check which players already have a tab for this game
    const { data: existingTabs } = await supabase
      .from('bar_tabs')
      .select('player_name')
      .eq('club_owner_id', effectiveUserId)
      .eq('notes', `open_game:${selectedOpenGame.id}`);

    const existingNames = new Set(existingTabs?.map(t => t.player_name.toLowerCase()) || []);
    const newPlayers = confirmedPlayers.filter(p => p.name && !existingNames.has(p.name.toLowerCase()));

    if (newPlayers.length === 0) {
      alert('Todos os jogadores já têm conta aberta no bar para este jogo.');
      return;
    }

    const tabsToCreate = await Promise.all(newPlayers.map(async (p) => {
      let playerAccountId = p.player_account_id || null;

      // If no player_account_id, try lookup by phone
      if (!playerAccountId && p.phone_number) {
        const normalizedPhone = p.phone_number.replace(/\s+/g, '');
        const { data: existingAccount } = await supabase
          .from('player_accounts')
          .select('id')
          .eq('phone_number', normalizedPhone)
          .maybeSingle();
        playerAccountId = existingAccount?.id || null;
      }

      return {
        club_owner_id: effectiveUserId,
        player_name: p.name || 'Jogador',
        player_phone: p.phone_number || null,
        player_account_id: playerAccountId,
        notes: `open_game:${selectedOpenGame.id}`,
      };
    }));

    const { error } = await supabase.from('bar_tabs').insert(tabsToCreate);

    if (error) {
      console.error('[BarTabs] Error creating tabs for open game:', error);
      alert('Erro ao criar contas no bar. Verifique a consola.');
    } else {
      alert(`${newPlayers.length} conta(s) criada(s) no bar com sucesso!`);
    }
  };

  const handleEditBooking = async (booking: Booking) => {
    // Se for open_game, mostrar modal dedicado
    if (booking.event_type === 'open_game') {
      const idMatch = booking.notes?.match(/ID:\s*([0-9a-f-]+)/i);
      if (idMatch?.[1]) {
        await loadOpenGameDetails(idMatch[1]);
        return;
      }
    }
    
    // Se for tournament, mostrar modal de torneio
    if (booking.event_type === 'tournament') {
      let tournamentId = booking.tournament_id;
      
      // Fallback: se não tiver tournament_id, procurar pelo nome do torneio
      if (!tournamentId && booking.booked_by_name) {
        const searchName = booking.booked_by_name.replace(/^Torneio:\s*/i, '').trim();
        const { data: foundTournament } = await supabase
          .from('tournaments')
          .select('id')
          .ilike('name', `%${searchName}%`)
          .maybeSingle();
        
        if (foundTournament) {
          tournamentId = foundTournament.id;
          // Atualizar o booking com o tournament_id para futuras consultas
          await supabase
            .from('court_bookings')
            .update({ tournament_id: foundTournament.id })
            .eq('id', booking.id);
        }
      }

      if (tournamentId) {
        await loadTournamentDetails(tournamentId);
        return;
      }
    }
    
    // Fluxo normal para outros tipos
    const startDate = new Date(booking.start_time);
    const endDate = new Date(booking.end_time);
    const duration = (endDate.getTime() - startDate.getTime()) / 3600000;
    const startHM = toClubHM(startDate, clubTimezone);
    const endHM = toClubHM(endDate, clubTimezone);
    const startTimeStr = `${startHM.h.toString().padStart(2, '0')}:${startHM.m.toString().padStart(2, '0')}`;
    const endTimeStr = `${endHM.h.toString().padStart(2, '0')}:${endHM.m.toString().padStart(2, '0')}`;

    const durationMin = Math.round(duration * 60);
    const isStandardDuration = [60, 90, 120].includes(durationMin);
    setUseEndTime(!isStandardDuration);
    setCustomEndTime(endTimeStr);

    setEditingBooking(booking);
    setNewBooking({
      court_id: booking.court_id,
      date: toClubDateStr(startDate, clubTimezone),
      startTime: startTimeStr,
      duration: isStandardDuration ? duration : 1.5,
      notes: booking.notes || '',
      payment_status: booking.payment_status,
      event_type: booking.event_type || 'match'
    });

    const loadedPlayers: PlayerData[] = [
      {
        name: booking.player1_name || booking.booked_by_name || '',
        phone: booking.player1_phone || booking.booked_by_phone || '',
        isMember: booking.player1_is_member || false,
        discount: booking.player1_discount || 0,
        planName: ''
      },
      {
        name: booking.player2_name || '',
        phone: booking.player2_phone || '',
        isMember: booking.player2_is_member || false,
        discount: booking.player2_discount || 0,
        planName: ''
      },
      {
        name: booking.player3_name || '',
        phone: booking.player3_phone || '',
        isMember: booking.player3_is_member || false,
        discount: booking.player3_discount || 0,
        planName: ''
      },
      {
        name: booking.player4_name || '',
        phone: booking.player4_phone || '',
        isMember: booking.player4_is_member || false,
        discount: booking.player4_discount || 0,
        planName: ''
      }
    ];

    setPlayers(loadedPlayers);
    setPlayerSearchResults(new Map());
    setFocusedPlayerInput(null);

    // Buscar planName para jogadores que são membros
    if (effectiveUserId) {
      const playersWithPlan = await Promise.all(
        loadedPlayers.map(async (player, idx) => {
          if (player.isMember && player.name && player.name.length >= 2) {
            const normalizedPhone = player.phone ? normalizePhone(player.phone) : '';
            let query = supabase
              .from('member_subscriptions')
              .select(`
                id,
                member_name,
                member_phone,
                plan:membership_plans(name, court_discount_percent)
              `)
              .eq('club_owner_id', effectiveUserId)
              .eq('status', 'active');

            if (normalizedPhone && normalizedPhone.length >= 6) {
              query = query.or(`member_phone.ilike.%${normalizedPhone}%,member_phone.ilike.%${player.phone}%`);
            } else if (player.name && player.name.length >= 2) {
              query = query.ilike('member_name', `%${player.name}%`);
            }

            const { data } = await query.limit(1).maybeSingle();
            if (data && data.plan) {
              return {
                ...player,
                planName: (data.plan as any).name || ''
              };
            }
          }
          return player;
        })
      );
      setPlayers(playersWithPlan);
    }

    setShowNewBooking(true);
  };

  const resetBookingForm = () => {
    setNewBooking({
      court_id: '',
      date: '',
      startTime: operatingHours.start,
      duration: 1.5,
      notes: '',
      payment_status: 'pending',
      event_type: 'match'
    });
    setSelectedCourtIds([]);
    setUseEndTime(false);
    setCustomEndTime('10:30');
    setPlayers([
      { ...emptyPlayer },
      { ...emptyPlayer },
      { ...emptyPlayer },
      { ...emptyPlayer }
    ]);
    setPlayerSearchResults(new Map());
    setFocusedPlayerInput(null);
  };

  const generateTimeSlots = () =>
    generateOperatingSlotStarts(operatingHours.start, operatingHours.end);

  const timeSlots = generateTimeSlots();

  const handleDragStart = (booking: Booking) => {
    setDraggingBooking(booking);
  };

  const handleDragOver = (e: React.DragEvent, courtId: string, time: string) => {
    e.preventDefault();
    setDragOverSlot({ courtId, time });
  };

  const handleDragLeave = () => {
    setDragOverSlot(null);
  };

  const handleDrop = async (e: React.DragEvent, courtId: string, time: string) => {
    e.preventDefault();
    setDragOverSlot(null);

    if (!draggingBooking) return;

    const isBooked = isSlotBooked(courtId, time);
    if (isBooked && draggingBooking.court_id !== courtId) return;

    const dateStr = toClubDateStr(selectedDate, clubTimezone);
    const startTime = clubLocalToUTC(dateStr, time, clubTimezone);

    const oldStart = new Date(draggingBooking.start_time);
    const oldEnd = new Date(draggingBooking.end_time);
    const duration = oldEnd.getTime() - oldStart.getTime();

    const endTime = new Date(startTime.getTime() + duration);

    const { error } = await supabase
      .from('court_bookings')
      .update({
        court_id: courtId,
        start_time: startTime.toISOString(),
        end_time: endTime.toISOString()
      })
      .eq('id', draggingBooking.id);

    if (!error) {
      loadData();
    }

    setDraggingBooking(null);
  };

  const handleCancelBooking = async (bookingId: string) => {
    // First, get the booking to check if it's an open_game
    const { data: booking } = await supabase
      .from('court_bookings')
      .select('id, event_type, notes, player1_name, player2_name, player3_name, player4_name, booked_by_name, court_id, start_time, end_time')
      .eq('id', bookingId)
      .single();

    const { error } = await supabase
      .from('court_bookings')
      .update({ status: 'cancelled' })
      .eq('id', bookingId);

    if (!error && booking && effectiveUserId) {
      // Get court name
      let courtName = '';
      if (booking.court_id) {
        const { data: court } = await supabase
          .from('club_courts')
          .select('name')
          .eq('id', booking.court_id)
          .single();
        if (court) courtName = court.name;
      }

      // Notify manager about cancelled booking
      try {
        await fetch(
          `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/notify-manager`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${import.meta.env.VITE_SUPABASE_ANON_KEY}`,
            },
            body: JSON.stringify({
              userId: effectiveUserId,
              type: 'booking_cancelled',
              bookingId: booking.id,
              courtName: courtName,
              playerName: booking.player1_name || booking.booked_by_name || 'Cliente',
              playerNames: [
                booking.player1_name,
                booking.player2_name,
                booking.player3_name,
                booking.player4_name,
              ].filter(Boolean),
              scheduledAt: booking.start_time,
              endAt: booking.end_time,
            }),
          }
        );
      } catch (notifyError) {
        console.error('Error notifying manager:', notifyError);
      }

      // If this is an open_game booking, also cancel the linked open_game and notify players
      if (booking?.event_type === 'open_game' && booking?.notes) {
        const idMatch = booking.notes.match(/ID:\s*([0-9a-f-]+)/i);
        if (idMatch?.[1]) {
          // Notify players BEFORE cancelling
          await notifyPlayersGameCancelled(idMatch[1]);

          await supabase
            .from('open_games')
            .update({ status: 'cancelled' })
            .eq('id', idMatch[1]);
        }
      }
      loadData();
    }
  };

  const handleSlotClick = (courtId: string, slotTime: string) => {
    const isBooked = isSlotBooked(courtId, slotTime);

    if (!isBooked) {
      setSelectedSlot({ courtId, hour: 0 });
      const dateStr = toClubDateStr(selectedDate, clubTimezone);
      setNewBooking({
        ...newBooking,
        court_id: courtId,
        date: dateStr,
        startTime: slotTime
      });
      setSelectedCourtIds([courtId]);
      setShowNewBooking(true);
    }
  };

  const navigateDate = (direction: number) => {
    const newDate = new Date(selectedDate);
    newDate.setDate(newDate.getDate() + direction);
    setSelectedDate(newDate);
  };

  const formatDate = (date: Date) => {
    return date.toLocaleDateString('pt-PT', { timeZone: clubTimezone, weekday: 'long', day: 'numeric', month: 'long' });
  };

  const generateCalendarSlots = () =>
    generateOperatingSlotStarts(operatingHours.start, operatingHours.end).map(time => ({
      time,
      label: time
    }));

  const calendarSlots = generateCalendarSlots();

  const getBookingForSlot = (courtId: string, slotTime: string): Booking | null => {
    const [slotH, slotM] = slotTime.split(':').map(Number);
    const slotMinutes = slotH * 60 + slotM;

    return bookings.find(b => {
      if (b.court_id !== courtId) return false;

      const { h, m } = toClubHM(new Date(b.start_time), clubTimezone);
      const startMinutes = h * 60 + m;

      return startMinutes >= slotMinutes && startMinutes < slotMinutes + 30;
    }) || null;
  };

  const isSlotBooked = (courtId: string, slotTime: string): boolean => {
    const [slotH, slotM] = slotTime.split(':').map(Number);
    const slotMinutes = slotH * 60 + slotM;

    return bookings.some(b => {
      const startHM = toClubHM(new Date(b.start_time), clubTimezone);
      const endHM = toClubHM(new Date(b.end_time), clubTimezone);
      const startMinutes = startHM.h * 60 + startHM.m;
      const endMinutes = endHM.h * 60 + endHM.m;
      return b.court_id === courtId && slotMinutes >= startMinutes && slotMinutes < endMinutes;
    });
  };

  if (loading) {
    return (
      <div className="p-6 lg:p-8 flex items-center justify-center min-h-[400px]">
        <div className="text-gray-500">{t.message.loading}</div>
      </div>
    );
  }

  return (
    <div className="p-6 lg:p-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <h1 className="text-2xl font-bold text-gray-900">{t.bookings.title}</h1>
        <div className="flex items-center gap-3">
          <div className="flex bg-gray-100 rounded-lg p-1">
            <button
              onClick={() => setView('calendar')}
              className={`px-3 py-1.5 rounded-md text-sm font-medium transition ${
                view === 'calendar' ? 'bg-white shadow text-gray-900' : 'text-gray-600'
              }`}
            >
              <Calendar className="w-4 h-4 inline mr-1" />
              {t.bookings.calendar}
            </button>
            <button
              onClick={() => setView('list')}
              className={`px-3 py-1.5 rounded-md text-sm font-medium transition ${
                view === 'list' ? 'bg-white shadow text-gray-900' : 'text-gray-600'
              }`}
            >
              <List className="w-4 h-4 inline mr-1" />
              {t.bookings.list}
            </button>
          </div>
          <button
            onClick={() => {
              setEditingBooking(null);
              resetBookingForm();
              setNewBooking({
                ...newBooking,
                date: toClubDateStr(selectedDate, clubTimezone)
              });
              setShowNewBooking(true);
            }}
            className="bg-blue-600 text-white px-4 py-2 rounded-lg font-medium hover:bg-blue-700 transition flex items-center gap-2"
          >
            <Plus className="w-4 h-4" />
            {t.bookings.newBooking}
          </button>
        </div>
      </div>

      {courts.length === 0 ? (
        <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-12 text-center">
          <MapPin className="w-12 h-12 text-gray-300 mx-auto mb-4" />
          <h3 className="text-lg font-medium text-gray-900 mb-2">{t.courts.noCourts}</h3>
          <p className="text-gray-500">{t.courts.addFirst}</p>
        </div>
      ) : view === 'calendar' ? (
        <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
          {/* Date Navigation */}
          <div className="flex items-center justify-between p-4 border-b border-gray-100">
            <button
              onClick={() => navigateDate(-1)}
              className="p-2 hover:bg-gray-100 rounded-lg transition"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
            <div className="text-center flex flex-col items-center gap-1">
              <h2 className="text-lg font-semibold text-gray-900 capitalize">{formatDate(selectedDate)}</h2>
              <div className="flex items-center gap-2">
                <input
                  type="date"
                  value={toClubDateStr(selectedDate, clubTimezone)}
                  onChange={(e) => {
                    if (e.target.value) {
                      const [y, m, d] = e.target.value.split('-').map(Number);
                      setSelectedDate(new Date(y, m - 1, d));
                    }
                  }}
                  className="px-2 py-1 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                />
                <button
                  onClick={() => setSelectedDate(new Date())}
                  className="text-sm text-blue-600 hover:text-blue-700 font-medium"
                >
                  {t.bookings.today}
                </button>
              </div>
            </div>
            <button
              onClick={() => navigateDate(1)}
              className="p-2 hover:bg-gray-100 rounded-lg transition"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          </div>

          {/* Calendar Grid */}
          <div className="overflow-x-auto">
            <div className="min-w-[600px]">
              {/* Court Headers */}
              <div className="grid" style={{ gridTemplateColumns: `80px repeat(${courts.length}, minmax(0, 1fr))` }}>
                <div className="p-3 bg-gray-50 border-b border-r border-gray-100"></div>
                {courts.map(court => (
                  <div key={court.id} className="p-3 bg-gray-50 border-b border-r border-gray-100 text-center overflow-hidden">
                    <div className="font-medium text-gray-900 truncate">{court.name}</div>
                    <div className="text-xs text-gray-500 capitalize truncate">{t.courts[court.type as keyof typeof t.courts] || court.type}</div>
                  </div>
                ))}
              </div>

              {/* Time Slots - Single Grid */}
              <div
                className="grid"
                style={{
                  gridTemplateColumns: `80px repeat(${courts.length}, minmax(0, 1fr))`,
                  gridTemplateRows: `repeat(${calendarSlots.length}, minmax(60px, auto))`
                }}
              >
                {calendarSlots.map((slot, slotIndex) => (
                  <React.Fragment key={`slot-${slotIndex}`}>
                    {/* Time Label */}
                    <div
                      className="p-2 border-b border-r border-gray-100 text-xs text-gray-500 text-center flex items-center justify-center"
                      style={{ gridRow: slotIndex + 1, gridColumn: 1 }}
                    >
                      {slot.label}
                    </div>

                    {/* Court Slots */}
                    {courts.map((court, courtIndex) => {
                      const booking = getBookingForSlot(court.id, slot.time);
                      const booked = isSlotBooked(court.id, slot.time);

                      if (booking) {
                        const durationSlots = Math.round((new Date(booking.end_time).getTime() - new Date(booking.start_time).getTime()) / 1800000);
                        const isDragging = draggingBooking?.id === booking.id;
                        const colors = getEventColors(booking.event_type);
                        return (
                          <div
                            key={`${court.id}-${slot.time}`}
                            className="border-b border-r border-gray-100 p-1 overflow-hidden"
                            style={{
                              gridRow: `${slotIndex + 1} / span ${durationSlots}`,
                              gridColumn: courtIndex + 2
                            }}
                          >
                            <div
                              draggable
                              onDragStart={() => handleDragStart(booking)}
                              onDragEnd={() => setDraggingBooking(null)}
                              onClick={() => handleEditBooking(booking)}
                              className={`h-full w-full rounded-lg p-2 text-xs text-left transition group cursor-move overflow-hidden ${
                                isDragging ? `opacity-50 ${colors.bgDragging}` : `${colors.bg} ${colors.bgHover}`
                              }`}
                            >
                              {booking.event_type === 'open_game' ? (
                                // Open Game Layout
                                <div className="flex flex-col h-full gap-1">
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-sm">🎾</span>
                                    <span className={`font-semibold ${colors.text} text-[10px] leading-tight`}>
                                      Jogo Aberto
                                    </span>
                                  </div>
                                  {/* Show player names from booking fields */}
                                  {(() => {
                                    const playerNames = [
                                      booking.player1_name,
                                      booking.player2_name,
                                      booking.player3_name,
                                      booking.player4_name
                                    ].filter(Boolean);
                                    
                                    return playerNames.length > 0 && (
                                      <div className="flex flex-wrap gap-0.5 mt-0.5">
                                        {playerNames.map((name, idx) => (
                                          <div
                                            key={idx}
                                            className={`px-1.5 py-0.5 rounded text-[9px] font-medium ${colors.text} bg-white/60 truncate max-w-full`}
                                            title={name}
                                          >
                                            {name.split(' ')[0]}
                                          </div>
                                        ))}
                                      </div>
                                    );
                                  })()}
                                  <div className="mt-auto flex items-center justify-between">
                                    <span className={`px-1.5 py-0.5 rounded text-[9px] ${
                                      booking.payment_status === 'paid' ? 'bg-green-100 text-green-700' : 'bg-yellow-100 text-yellow-700'
                                    }`}>
                                      {t.bookings[booking.payment_status as keyof typeof t.bookings] || booking.payment_status}
                                    </span>
                                    <Edit2 className={`w-3 h-3 ${colors.textSecondary} opacity-0 group-hover:opacity-100 transition flex-shrink-0`} />
                                  </div>
                                </div>
                              ) : booking.event_type === 'tournament' ? (
                                // Tournament Layout
                                <div className="flex flex-col h-full gap-1">
                                  <div className="flex items-center gap-1.5">
                                    <Trophy className="w-3.5 h-3.5 text-amber-600" />
                                    <span className={`font-semibold ${colors.text} text-[10px] leading-tight truncate`}>
                                      {booking.booked_by_name || 'Torneio'}
                                    </span>
                                  </div>
                                  {/* Tournament player summary */}
                                  {(() => {
                                    const summary = booking.tournament_id ? tournamentSummaries.get(booking.tournament_id) : null;
                                    if (!summary || summary.playerCount === 0) return null;
                                    return (
                                      <>
                                        <div className="flex items-center gap-1 mt-0.5">
                                          <Users className="w-3 h-3 text-amber-700" />
                                          <span className="text-[9px] text-amber-800 font-medium">
                                            {summary.playerCount} inscritos
                                          </span>
                                          <span className="text-[9px] text-green-700 font-medium ml-auto">
                                            {summary.paidCount} pagos
                                          </span>
                                        </div>
                                        <div className="flex flex-wrap gap-0.5 mt-0.5">
                                          {summary.playerNames.slice(0, 6).map((name, idx) => (
                                            <div
                                              key={idx}
                                              className="px-1.5 py-0.5 rounded text-[9px] font-medium text-amber-900 bg-white/60 truncate max-w-full"
                                              title={name}
                                            >
                                              {name.split(' ')[0]}
                                            </div>
                                          ))}
                                          {summary.playerNames.length > 6 && (
                                            <div className="px-1.5 py-0.5 rounded text-[9px] font-medium text-amber-700 bg-white/40">
                                              +{summary.playerNames.length - 6}
                                            </div>
                                          )}
                                        </div>
                                      </>
                                    );
                                  })()}
                                  <div className="mt-auto flex items-center justify-between">
                                    {(() => {
                                      const summary = booking.tournament_id ? tournamentSummaries.get(booking.tournament_id) : null;
                                      if (summary && summary.playerCount > 0) {
                                        const allPaid = summary.paidCount === summary.playerCount;
                                        return (
                                          <span className={`px-1.5 py-0.5 rounded text-[9px] ${
                                            allPaid ? 'bg-green-100 text-green-700' : 'bg-yellow-100 text-yellow-700'
                                          }`}>
                                            {allPaid ? 'Todos Pagos' : `${summary.paidCount}/${summary.playerCount} Pagos`}
                                          </span>
                                        );
                                      }
                                      return (
                                        <span className={`px-1.5 py-0.5 rounded text-[9px] ${
                                          booking.payment_status === 'paid' ? 'bg-green-100 text-green-700' : 'bg-yellow-100 text-yellow-700'
                                        }`}>
                                          {t.bookings[booking.payment_status as keyof typeof t.bookings] || booking.payment_status}
                                        </span>
                                      );
                                    })()}
                                    <Edit2 className={`w-3 h-3 ${colors.textSecondary} opacity-0 group-hover:opacity-100 transition flex-shrink-0`} />
                                  </div>
                                </div>
                              ) : (
                                // Regular Booking Layout
                                <>
                              <div className="flex items-start justify-between">
                                <div className={`font-medium ${colors.text} truncate flex-1`}>
                                      {booking.event_type === 'match'
                                    ? (booking.booked_by_name || 'Guest')
                                    : (t.bookings?.[booking.event_type as keyof typeof t.bookings] || booking.event_type)
                                  }
                                </div>
                                <Edit2 className={`w-3 h-3 ${colors.textSecondary} opacity-0 group-hover:opacity-100 transition flex-shrink-0`} />
                              </div>
                              {booking.event_type === 'match' && booking.booked_by_phone && (
                                <div className={`${colors.textSecondary} truncate`}>{booking.booked_by_phone}</div>
                              )}
                              {booking.notes && booking.event_type !== 'match' && (
                                <div className={`${colors.textSecondary} truncate text-xs`}>{booking.notes}</div>
                              )}
                              <div className="mt-1 flex items-center gap-1">
                                <span className={`px-1.5 py-0.5 rounded text-xs ${
                                  booking.payment_status === 'paid' ? 'bg-green-100 text-green-700' : 'bg-yellow-100 text-yellow-700'
                                }`}>
                                  {t.bookings[booking.payment_status as keyof typeof t.bookings] || booking.payment_status}
                                </span>
                              </div>
                                </>
                              )}
                            </div>
                          </div>
                        );
                      }

                      if (booked) {
                        const isDropTarget = dragOverSlot?.courtId === court.id && dragOverSlot?.time === slot.time;
                        return (
                          <div
                            key={`${court.id}-${slot.time}`}
                            onDragOver={(e) => handleDragOver(e, court.id, slot.time)}
                            onDragLeave={handleDragLeave}
                            onDrop={(e) => handleDrop(e, court.id, slot.time)}
                            className={`border-b border-r border-gray-100 ${isDropTarget ? 'bg-blue-100' : ''}`}
                            style={{
                              gridRow: slotIndex + 1,
                              gridColumn: courtIndex + 2
                            }}
                          ></div>
                        );
                      }

                      const isDropTarget = dragOverSlot?.courtId === court.id && dragOverSlot?.time === slot.time;
                      return (
                        <div
                          key={`${court.id}-${slot.time}`}
                          onDragOver={(e) => handleDragOver(e, court.id, slot.time)}
                          onDragLeave={handleDragLeave}
                          onDrop={(e) => handleDrop(e, court.id, slot.time)}
                          onClick={() => handleSlotClick(court.id, slot.time)}
                          className={`border-b border-r border-gray-100 transition cursor-pointer ${
                            isDropTarget ? 'bg-blue-100' : 'hover:bg-green-50'
                          }`}
                          style={{
                            gridRow: slotIndex + 1,
                            gridColumn: courtIndex + 2
                          }}
                        ></div>
                      );
                    })}
                  </React.Fragment>
                ))}
              </div>
            </div>
          </div>
          <div className="p-3 border-t border-gray-100 bg-gray-50">
            <div className="flex flex-wrap gap-4 justify-center text-xs">
              <div className="flex items-center gap-1.5">
                <div className="w-3 h-3 rounded bg-blue-100 border border-blue-200"></div>
                <span className="text-gray-600">{t.bookings?.match || 'Match'}</span>
              </div>
              <div className="flex items-center gap-1.5">
                <div className="w-3 h-3 rounded bg-amber-100 border border-amber-200"></div>
                <span className="text-gray-600">{t.bookings?.tournament || 'Tournament'}</span>
              </div>
              <div className="flex items-center gap-1.5">
                <div className="w-3 h-3 rounded bg-emerald-100 border border-emerald-200"></div>
                <span className="text-gray-600">{t.bookings?.training || 'Training'}</span>
              </div>
              <div className="flex items-center gap-1.5">
                <div className="w-3 h-3 rounded bg-rose-100 border border-rose-200"></div>
                <span className="text-gray-600">{t.bookings?.event || 'Event'}</span>
              </div>
              <div className="flex items-center gap-1.5">
                <div className="w-3 h-3 rounded bg-gray-200 border border-gray-300"></div>
                <span className="text-gray-600">{t.bookings?.maintenance || 'Maintenance'}</span>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="bg-white rounded-xl shadow-sm border border-gray-100">
          <div className="p-4 border-b border-gray-100">
            <h2 className="font-semibold text-gray-900">{t.bookings.allBookings}</h2>
          </div>
          {bookings.length === 0 ? (
            <div className="p-8 text-center text-gray-500">{t.bookings.noBookings}</div>
          ) : (
            <div className="divide-y divide-gray-100">
              {bookings.map(booking => {
                const colors = getEventColors(booking.event_type);
                return (
                <div key={booking.id} className="p-4 flex items-center justify-between">
                  <div className="flex items-center gap-4">
                    <div className={`p-2 ${colors.bg} rounded-lg`}>
                      <MapPin className={`w-5 h-5 ${colors.textSecondary}`} />
                    </div>
                    <div>
                      <div className="font-medium text-gray-900 flex items-center gap-2">
                        {booking.court?.name}
                        <span className={`px-2 py-0.5 rounded text-xs ${colors.bg} ${colors.text}`}>
                          {booking.event_type === 'tournament'
                            ? (booking.booked_by_name || 'Tournament')
                            : booking.event_type === 'open_game'
                            ? `🎮 Jogo Aberto`
                            : (t.bookings?.[booking.event_type as keyof typeof t.bookings] || booking.event_type)
                          }
                        </span>
                      </div>
                      <div className="text-sm text-gray-500 flex items-center gap-2">
                        <Clock className="w-3 h-3" />
                        {new Date(booking.start_time).toLocaleTimeString('pt-PT', { timeZone: clubTimezone, hour: '2-digit', minute: '2-digit', hour12: false })}
                        {' - '}
                        {new Date(booking.end_time).toLocaleTimeString('pt-PT', { timeZone: clubTimezone, hour: '2-digit', minute: '2-digit', hour12: false })}
                      </div>
                      {booking.booked_by_name && booking.event_type === 'match' && (
                        <div className="text-sm text-gray-500 flex items-center gap-1">
                          <User className="w-3 h-3" />
                          {booking.booked_by_name}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className={`px-2 py-1 rounded text-xs font-medium ${
                      booking.payment_status === 'paid' ? 'bg-green-100 text-green-700' : 'bg-yellow-100 text-yellow-700'
                    }`}>
                      {booking.price.toFixed(2)} EUR - {t.bookings[booking.payment_status as keyof typeof t.bookings]}
                    </span>
                    <button
                      onClick={() => handleEditBooking(booking)}
                      className="p-2 text-blue-600 hover:bg-blue-50 rounded-lg transition"
                    >
                      <Edit2 className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => handleCancelBooking(booking.id)}
                      className="p-2 text-red-600 hover:bg-red-50 rounded-lg transition"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )})}
            </div>
          )}
        </div>
      )}

      {/* New Booking Modal */}
      {showNewBooking && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl max-w-md w-full max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between p-4 border-b border-gray-100">
              <h2 className="text-lg font-semibold text-gray-900">
                {editingBooking ? (t.common?.edit || 'Edit') : t.bookings.newBooking}
              </h2>
              <button onClick={() => { setShowNewBooking(false); setEditingBooking(null); resetBookingForm(); }} className="p-2 hover:bg-gray-100 rounded-lg">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleCreateBooking} className="p-4 space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t.bookings.selectCourt}</label>
                {editingBooking ? (
                  <select
                    value={newBooking.court_id}
                    onChange={(e) => setNewBooking({ ...newBooking, court_id: e.target.value })}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                    required
                  >
                    <option value="">{t.bookings.selectCourt}</option>
                    {courts.map(court => (
                      <option key={court.id} value={court.id}>{court.name} - {court.hourly_rate} EUR/h</option>
                    ))}
                  </select>
                ) : (
                  <div className="space-y-1.5 max-h-48 overflow-y-auto border border-gray-200 rounded-lg p-2">
                    {courts.length === 0 && (
                      <p className="text-sm text-gray-400 text-center py-2">Sem campos</p>
                    )}
                    {courts.map(court => {
                      const checked = selectedCourtIds.includes(court.id);
                      return (
                        <label
                          key={court.id}
                          className={`flex items-center gap-3 px-3 py-2 rounded-lg cursor-pointer transition ${
                            checked ? 'bg-blue-50 border border-blue-300' : 'bg-white border border-gray-100 hover:bg-gray-50'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => {
                              setSelectedCourtIds((prev) =>
                                prev.includes(court.id)
                                  ? prev.filter((id) => id !== court.id)
                                  : [...prev, court.id]
                              );
                            }}
                            className="w-4 h-4 text-blue-600 border-gray-300 rounded focus:ring-blue-500"
                          />
                          <span className="text-sm font-medium text-gray-900 flex-1">{court.name}</span>
                          <span className="text-xs text-gray-500">{court.hourly_rate} EUR/h</span>
                        </label>
                      );
                    })}
                    {courts.length > 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          if (selectedCourtIds.length === courts.length) {
                            setSelectedCourtIds([]);
                          } else {
                            setSelectedCourtIds(courts.map((c) => c.id));
                          }
                        }}
                        className="w-full text-xs text-blue-600 hover:text-blue-800 font-medium py-1.5 transition"
                      >
                        {selectedCourtIds.length === courts.length ? 'Desmarcar todos' : 'Selecionar todos'}
                      </button>
                    )}
                  </div>
                )}
                {!editingBooking && selectedCourtIds.length > 1 && (
                  <p className="text-xs text-blue-600 mt-1 font-medium">
                    {selectedCourtIds.length} campos selecionados — será criada uma reserva para cada campo
                  </p>
                )}
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t.bookings.selectDate}</label>
                <input
                  type="date"
                  value={newBooking.date}
                  onChange={(e) => setNewBooking({ ...newBooking, date: e.target.value })}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                  required
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t.bookings?.eventType || 'Event Type'}</label>
                <select
                  value={newBooking.event_type}
                  onChange={(e) => setNewBooking({ ...newBooking, event_type: e.target.value })}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                >
                  <option value="match">{t.bookings?.match || 'Match/Game'}</option>
                  <option value="tournament">{t.bookings?.tournament || 'Tournament'}</option>
                  <option value="training">{t.bookings?.training || 'Training'}</option>
                  <option value="event">{t.bookings?.event || 'Event'}</option>
                  <option value="maintenance">{t.bookings?.maintenance || 'Maintenance'}</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t.bookings.selectTime}</label>
                  <input
                    type="time"
                    value={newBooking.startTime}
                    onChange={(e) => setNewBooking({ ...newBooking, startTime: e.target.value })}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                    required
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-sm font-medium text-gray-700">{useEndTime ? (t.bookings?.endTime || 'Hora Fim') : t.bookings.duration}</label>
                    <button
                      type="button"
                      onClick={() => {
                        if (!useEndTime) {
                          const [sh, sm] = newBooking.startTime.split(':').map(Number);
                          const endMins = sh * 60 + sm + newBooking.duration * 60;
                          const eh = Math.floor(endMins / 60) % 24;
                          const em = endMins % 60;
                          setCustomEndTime(`${String(eh).padStart(2, '0')}:${String(em).padStart(2, '0')}`);
                        }
                        setUseEndTime(!useEndTime);
                      }}
                      className="text-xs text-blue-600 hover:text-blue-800 font-medium"
                    >
                      {useEndTime ? (t.bookings.duration || 'Duração') : (t.bookings?.endTime || 'Hora Fim')}
                    </button>
                  </div>
                  {useEndTime ? (
                    <input
                      type="time"
                      value={customEndTime}
                      onChange={(e) => setCustomEndTime(e.target.value)}
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                      required
                    />
                  ) : (
                    <select
                      value={newBooking.duration}
                      onChange={(e) => setNewBooking({ ...newBooking, duration: parseFloat(e.target.value) })}
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                    >
                      {(() => {
                        const baseDurations = new Set([60, 90, 120]);
                        const selectedCourt = courts.find(c => c.id === (selectedCourtIds[0] || newBooking.court_id));
                        const schedule = selectedCourt ? getActiveSchedule(selectedCourt.court_slots, clubActiveSchedule) : null;
                        const selectedSlot =
                          schedule && schedule.slots
                            ? getSlotConfigForTime(schedule, newBooking.startTime)
                            : null;
                        if (selectedSlot) {
                          selectedSlot.durations.forEach(d => baseDurations.add(d));
                        }
                        const sorted = Array.from(baseDurations).sort((a, b) => a - b);
                        return sorted.map(d => {
                          const h = Math.floor(d / 60);
                          const m = d % 60;
                          const label = m === 0 ? `${h}h` : `${h}h${String(m).padStart(2, '0')}`;
                          return <option key={d} value={d / 60}>{label}</option>;
                        });
                      })()}
                    </select>
                  )}
                </div>
              </div>
              {newBooking.event_type === 'match' && (
                <div className="space-y-3">
                  <div className="flex items-center gap-2 text-sm font-medium text-gray-700">
                    <User className="w-4 h-4" />
                    {t.bookings?.players || 'Players'} (Padel - 4 {t.bookings?.players || 'players'})
                  </div>
                  {players.map((player, idx) => (
                  <div key={idx} className={`p-3 rounded-lg border ${player.isMember ? 'bg-emerald-50 border-emerald-200' : 'bg-gray-50 border-gray-200'}`}>
                    <div className="flex items-center justify-between mb-2">
                      <div className="flex items-center gap-2 flex-1">
                        <span className="text-xs font-medium text-gray-500">
                          {t.bookings?.player || 'Player'} {idx + 1} {idx === 0 ? `(${t.bookings?.booker || 'Booker'})` : `(${t.common?.optional || 'optional'})`}
                        </span>
                        {player.isMember && (
                          <span className="flex items-center gap-1 text-xs font-medium text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-full">
                            <Award className="w-3 h-3" />
                            {player.planName} - {player.discount}% {t.members?.discount || 'discount'}
                          </span>
                        )}
                      </div>
                      {(player.name || player.phone) && (
                        <button
                          type="button"
                          onClick={() => handleClearPlayer(idx)}
                          className="p-1 text-red-600 hover:bg-red-100 rounded transition flex-shrink-0"
                          title={t.common?.clear || 'Clear'}
                        >
                          <X className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="relative">
                        <User className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
                        <input
                          type="text"
                          value={player.name}
                          onChange={(e) => handlePlayerNameChange(idx, e.target.value)}
                          onFocus={() => setFocusedPlayerInput(idx)}
                          onBlur={() => {
                            // Delay to allow click on dropdown item
                            setTimeout(() => setFocusedPlayerInput(null), 200);
                          }}
                          className="w-full pl-8 pr-2 py-1.5 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                          placeholder={t.bookings?.name || 'Name'}
                          required={idx === 0}
                        />
                        {searchingPlayer === idx && (
                          <div className="absolute right-2 top-1/2 -translate-y-1/2">
                            <div className="animate-spin w-3 h-3 border-2 border-blue-500 border-t-transparent rounded-full" />
                          </div>
                        )}
                        {focusedPlayerInput === idx && playerSearchResults.has(idx) && playerSearchResults.get(idx)!.length > 0 && (
                          <div className="absolute z-10 w-full mt-1 bg-white border border-gray-300 rounded-lg shadow-lg max-h-48 overflow-y-auto">
                            {playerSearchResults.get(idx)!.map((result, resultIdx) => (
                              <div
                                key={resultIdx}
                                onClick={() => handleSelectPlayer(idx, result)}
                                className="px-3 py-2.5 hover:bg-blue-50 cursor-pointer border-b border-gray-100 last:border-b-0"
                              >
                                <div className="flex flex-col gap-1">
                                  <div className="flex items-start justify-between gap-2">
                                    <div className="flex-1">
                                      <div className="text-sm font-medium text-gray-900 break-words">{result.member_name}</div>
                                      <div className="text-xs text-gray-500 break-words">{result.member_phone}</div>
                                    </div>
                                    {result.plan && (
                                      <span className="flex items-center gap-1 text-xs font-medium text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-full whitespace-nowrap flex-shrink-0">
                                        <Award className="w-3 h-3" />
                                        {result.plan.name} - {result.plan.court_discount_percent}%
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                      <div className="relative">
                        <Phone className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
                        <input
                          type="tel"
                          value={player.phone}
                          onChange={(e) => handlePlayerPhoneChange(idx, e.target.value)}
                          className="w-full pl-8 pr-2 py-1.5 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                          placeholder={t.bookings?.phone || 'Phone'}
                        />
                      </div>
                    </div>
                  </div>
                ))}
                </div>
              )}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t.bookings.paymentStatus}</label>
                <select
                  value={newBooking.payment_status}
                  onChange={(e) => setNewBooking({ ...newBooking, payment_status: e.target.value })}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                >
                  <option value="pending">{t.bookings.unpaid}</option>
                  <option value="paid">{t.bookings.paid}</option>
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t.bookings.notes}</label>
                <textarea
                  value={newBooking.notes}
                  onChange={(e) => setNewBooking({ ...newBooking, notes: e.target.value })}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                  rows={2}
                />
              </div>

              {(newBooking.court_id || selectedCourtIds.length > 0) && (() => {
                const previewCourtId = newBooking.court_id || selectedCourtIds[0];
                const previewCourt = courts.find((c) => c.id === previewCourtId);
                if (!previewCourt) return null;
                const basePrice = getBasePriceForCourt(previewCourt);
                const pricePerPlayer = basePrice / 4;
                let totalDiscount = 0;
                const breakdown = players.map((player, idx) => {
                  if (player.isMember && player.discount > 0) {
                    const d = pricePerPlayer * (player.discount / 100);
                    totalDiscount += d;
                    return { playerNum: idx + 1, name: player.name || `Player ${idx + 1}`, originalPrice: pricePerPlayer, discount: d, finalPrice: pricePerPlayer - d, isMember: true, discountPercent: player.discount };
                  }
                  return { playerNum: idx + 1, name: player.name || `Player ${idx + 1}`, originalPrice: pricePerPlayer, discount: 0, finalPrice: pricePerPlayer, isMember: false, discountPercent: 0 };
                });
                const pricing = { basePrice, totalDiscount, finalPrice: basePrice - totalDiscount, breakdown };
                const hasMemberDiscount = pricing.totalDiscount > 0;
                const multiCount = !editingBooking && selectedCourtIds.length > 1 ? selectedCourtIds.length : 0;
                return (
                  <div className="bg-gray-50 rounded-lg p-3 space-y-2">
                    <div className="text-sm text-gray-600">
                      {t.bookings.price}{multiCount > 0 ? ` (por campo × ${multiCount})` : ''}:
                    </div>
                    {hasMemberDiscount ? (
                      <>
                        <div className="space-y-1">
                          {pricing.breakdown.map((p, idx) => (
                            <div key={idx} className="flex justify-between text-xs">
                              <span className={p.isMember ? 'text-emerald-700' : 'text-gray-500'}>
                                {p.name || `Player ${p.playerNum}`}
                                {p.isMember && ` (-${p.discountPercent}%)`}
                              </span>
                              <span className={p.isMember ? 'text-emerald-700 font-medium' : 'text-gray-600'}>
                                {p.finalPrice.toFixed(2)} EUR
                              </span>
                            </div>
                          ))}
                        </div>
                        <div className="border-t border-gray-200 pt-2 flex justify-between items-center">
                          <div>
                            <div className="text-xs text-gray-400 line-through">{pricing.basePrice.toFixed(2)} EUR</div>
                            <div className="text-xs text-emerald-600">-{pricing.totalDiscount.toFixed(2)} EUR {t.members?.discount || 'discount'}</div>
                          </div>
                          <div className="text-lg font-bold text-emerald-600">{pricing.finalPrice.toFixed(2)} EUR</div>
                        </div>
                      </>
                    ) : (
                      <div className="text-lg font-bold text-gray-900">{pricing.basePrice.toFixed(2)} EUR</div>
                    )}
                    {multiCount > 0 && (
                      <div className="text-xs text-blue-600 font-medium border-t border-gray-200 pt-2">
                        Total estimado: {(pricing.finalPrice * multiCount).toFixed(2)} EUR ({multiCount} campos)
                      </div>
                    )}
                  </div>
                );
              })()}

              {editingBooking && (
                <button
                  type="button"
                  onClick={() => {
                    if (confirm(t.bookings?.confirmCancel || 'Cancel this booking?')) {
                      handleCancelBooking(editingBooking.id);
                      setShowNewBooking(false);
                      setEditingBooking(null);
                      resetBookingForm();
                    }
                  }}
                  className="w-full px-4 py-2 bg-red-50 text-red-600 border border-red-200 rounded-lg hover:bg-red-100 transition flex items-center justify-center gap-2"
                >
                  <Trash2 className="w-4 h-4" />
                  {t.bookings?.cancelBooking || 'Cancel Booking'}
                </button>
              )}

              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => { setShowNewBooking(false); setEditingBooking(null); resetBookingForm(); }}
                  className="flex-1 px-4 py-2 border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 transition"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={!editingBooking && selectedCourtIds.length === 0}
                  className="flex-1 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition flex items-center justify-center gap-2 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <Check className="w-4 h-4" />
                  {editingBooking
                    ? (t.common?.save || 'Save')
                    : selectedCourtIds.length > 1
                      ? `${t.bookings.book} (${selectedCourtIds.length} campos)`
                      : t.bookings.book}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Open Game Details Modal */}
      {selectedOpenGame && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-2xl w-full max-w-3xl max-h-[90vh] overflow-y-auto shadow-2xl">
            {/* Header */}
            <div className="sticky top-0 bg-white border-b border-gray-200 p-6 flex items-start justify-between">
              <div className="flex-1">
                <div className="flex items-center gap-3 mb-3">
                  <div className="flex items-center gap-2 text-indigo-600">
                    <Clock className="w-5 h-5" />
                    <span className="font-bold text-xl">
                      {formatGameTime(selectedOpenGame.scheduled_at)}
                    </span>
                    <span className="text-gray-400">-</span>
                    <span className="text-gray-500">
                      {formatGameTime(new Date(new Date(selectedOpenGame.scheduled_at).getTime() + selectedOpenGame.duration_minutes * 60000).toISOString())}
                    </span>
                  </div>
                  <span className={`px-3 py-1 rounded-full text-sm font-medium ${getGameStatusColor(selectedOpenGame.status)}`}>
                    {getGameStatusLabel(selectedOpenGame.status)}
                  </span>
                </div>
                
                <div className="flex items-center gap-3 flex-wrap">
                  <span className={`px-2 py-1 rounded-full text-xs font-medium ${
                    selectedOpenGame.game_type === 'competitive'
                      ? 'bg-red-50 text-red-700'
                      : 'bg-green-50 text-green-700'
                  }`}>
                    {selectedOpenGame.game_type === 'competitive' ? (
                      <span className="flex items-center gap-1"><Trophy className="w-3 h-3" /> {getGameTypeLabel(selectedOpenGame.game_type)}</span>
                    ) : (
                      <span className="flex items-center gap-1"><Heart className="w-3 h-3" /> {getGameTypeLabel(selectedOpenGame.game_type)}</span>
                    )}
                  </span>
                  <span className="px-2 py-1 rounded-full text-xs font-medium bg-purple-50 text-purple-700">
                    {getGenderLabel(selectedOpenGame.gender)}
                  </span>
                  {selectedOpenGame.court_name && (
                    <span className="flex items-center gap-1 text-sm text-gray-600">
                      <MapPin className="w-4 h-4" />
                      {selectedOpenGame.court_name}
                    </span>
                  )}
                  <span className="flex items-center gap-1 text-sm text-gray-600">
                    <Users className="w-4 h-4" />
                    {selectedOpenGame.players.filter(p => p.status === 'confirmed').length}/{selectedOpenGame.max_players} jogadores
                  </span>
                  {selectedOpenGame.level_min !== null && selectedOpenGame.level_max !== null && (
                    <span className="flex items-center gap-1 text-sm text-gray-600">
                      <TrendingUp className="w-4 h-4" />
                      Nível {selectedOpenGame.level_min?.toFixed(1)} - {selectedOpenGame.level_max?.toFixed(1)}
                    </span>
                  )}
                  {selectedOpenGame.price_per_player > 0 && (
                    <span className="font-medium text-gray-700 text-sm">
                      €{selectedOpenGame.price_per_player.toFixed(2)}/jogador
                    </span>
                  )}
                </div>

                {/* Creator */}
                <div className="flex items-center gap-2 mt-3">
                  <span className="text-xs text-gray-400">Criado por:</span>
                  <div className="flex items-center gap-2">
                    {selectedOpenGame.creator_avatar ? (
                      <img src={selectedOpenGame.creator_avatar} alt="" className="w-6 h-6 rounded-full object-cover" />
                    ) : (
                      <div className="w-6 h-6 rounded-full bg-indigo-500 flex items-center justify-center text-xs text-white font-bold">
                        {selectedOpenGame.creator_name?.charAt(0).toUpperCase() || '?'}
                      </div>
                    )}
                    <span className="text-sm font-medium text-gray-700">{selectedOpenGame.creator_name}</span>
                  </div>
                </div>
              </div>
              
              <button
                onClick={() => setSelectedOpenGame(null)}
                className="p-2 hover:bg-gray-100 rounded-lg transition"
              >
                <X className="w-5 h-5 text-gray-500" />
              </button>
            </div>

            {/* Players */}
            <div className="p-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {/* Confirmed Players */}
                <div>
                  <h4 className="text-sm font-semibold text-gray-700 mb-3 flex items-center gap-2">
                    <UserCheck className="w-4 h-4 text-green-500" />
                    Jogadores Confirmados ({selectedOpenGame.players.filter(p => p.status === 'confirmed').length}/{selectedOpenGame.max_players})
                  </h4>
                  {selectedOpenGame.players.filter(p => p.status === 'confirmed').length === 0 ? (
                    <p className="text-sm text-gray-400 italic">Nenhum jogador confirmado</p>
                  ) : (
                    <div className="space-y-2">
                      {selectedOpenGame.players
                        .filter(p => p.status === 'confirmed')
                        .map(player => (
                          <div key={player.id} className="flex items-center gap-3 bg-gray-50 rounded-lg p-3 border border-gray-100">
                            {player.avatar_url ? (
                              <img src={player.avatar_url} alt="" className="w-10 h-10 rounded-full object-cover" />
                            ) : (
                              <div className="w-10 h-10 rounded-full bg-gray-700 flex items-center justify-center text-white text-sm font-bold">
                                {player.name?.charAt(0).toUpperCase() || '?'}
                              </div>
                            )}
                            <div className="flex-1">
                              <div className="flex items-center gap-2 mb-1">
                                <p className="text-sm font-medium text-gray-900">{player.name}</p>
                                {player.is_member && (
                                  <span className="text-[10px] font-bold text-emerald-600 bg-emerald-50 px-1.5 py-0.5 rounded">
                                    Membro
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-2">
                                {player.level !== null && player.level !== undefined && (
                                  <span
                                    className="text-[10px] font-bold text-white px-2 py-0.5 rounded-full"
                                    style={{ backgroundColor: levelColors(player.level).hex }}
                                  >
                                    Nv. {player.level.toFixed(1)}
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-2 mt-1">
                                <span className={`text-sm font-semibold ${player.is_member ? 'text-emerald-600' : 'text-gray-900'}`}>
                                  €{player.price?.toFixed(2) || '0.00'}
                                </span>
                                {player.is_member && player.discount_percent && player.discount_percent > 0 && (
                                  <span className="text-[10px] text-emerald-600">
                                    (-{player.discount_percent}%)
                                  </span>
                                )}
                              </div>
                            </div>
                            <button
                              onClick={() => handleTogglePlayerPayment(player.id, player.payment_status || 'pending')}
                              className={`flex items-center gap-1.5 px-3 py-2 rounded-lg transition-colors ${
                                player.payment_status === 'paid'
                                  ? 'bg-green-100 text-green-700 hover:bg-green-200'
                                  : 'bg-gray-200 text-gray-600 hover:bg-gray-300'
                              }`}
                              title={player.payment_status === 'paid' ? 'Marcar como não pago' : 'Marcar como pago'}
                            >
                              <Check className={`w-4 h-4 ${player.payment_status === 'paid' ? 'opacity-100' : 'opacity-30'}`} />
                              <span className="text-xs font-medium">
                                {player.payment_status === 'paid' ? 'Pago' : 'Pendente'}
                              </span>
                            </button>
                          </div>
                        ))}
                    </div>
                  )}
                </div>

                {/* Pending Players */}
                <div>
                  <h4 className="text-sm font-semibold text-gray-700 mb-3 flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 text-yellow-500" />
                    Pedidos Pendentes ({selectedOpenGame.players.filter(p => p.status === 'pending').length})
                  </h4>
                  {selectedOpenGame.players.filter(p => p.status === 'pending').length === 0 ? (
                    <p className="text-sm text-gray-400 italic">Sem pedidos pendentes</p>
                  ) : (
                    <div className="space-y-2">
                      {selectedOpenGame.players
                        .filter(p => p.status === 'pending')
                        .map(player => (
                          <div key={player.id} className="flex items-center gap-3 bg-yellow-50 rounded-lg p-3 border border-yellow-200">
                            {player.avatar_url ? (
                              <img src={player.avatar_url} alt="" className="w-10 h-10 rounded-full object-cover border-2 border-yellow-300" />
                            ) : (
                              <div className="w-10 h-10 rounded-full bg-yellow-500 flex items-center justify-center text-white text-sm font-bold">
                                {player.name?.charAt(0).toUpperCase() || '?'}
                              </div>
                            )}
                            <div className="flex-1">
                              <p className="text-sm font-medium text-gray-900">{player.name}</p>
                              <div className="flex items-center gap-2">
                                {player.level !== null && player.level !== undefined && (
                                  <span
                                    className="text-[10px] font-bold text-white px-2 py-0.5 rounded-full"
                                    style={{ backgroundColor: levelColors(player.level).hex }}
                                  >
                                    Nv. {player.level.toFixed(1)}
                                  </span>
                                )}
                              </div>
                            </div>
                            <span className="text-xs text-yellow-600 font-medium">
                              Pendente
                            </span>
                          </div>
                        ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Bar Tab for Players */}
              {selectedOpenGame.players.filter(p => p.status === 'confirmed').length > 0 && (
                <div className="mt-6 pt-6 border-t border-gray-200">
                  <button
                    onClick={handleOpenBarTabsForOpenGame}
                    className="w-full px-4 py-2.5 bg-orange-600 text-white rounded-lg hover:bg-orange-700 transition flex items-center justify-center gap-2 font-medium"
                  >
                    <CreditCard className="w-4 h-4" />
                    Abrir Contas no Bar para Jogadores
                  </button>
                </div>
              )}

              {/* Notes & Actions */}
              <div className="mt-6 pt-6 border-t border-gray-200">
                {selectedOpenGame.notes && (
                  <p className="text-sm text-gray-600 italic mb-4">
                    <span className="font-medium">Notas:</span> {selectedOpenGame.notes}
                  </p>
                )}
                <p className="text-xs text-gray-400 mb-4">
                  Criado em {formatDateTime(selectedOpenGame.created_at)}
                </p>
                <div className="flex items-center gap-3">
                  {selectedOpenGame.status === 'open' && (
                    <button
                      onClick={() => handleCancelOpenGame(selectedOpenGame.id)}
                      className="flex items-center gap-2 px-4 py-2 text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg hover:bg-red-100 transition"
                    >
                      <X className="w-4 h-4" />
                      Cancelar jogo
                    </button>
                  )}
                  <button
                    onClick={() => handleDeleteOpenGame(selectedOpenGame.id)}
                    className="flex items-center gap-2 px-4 py-2 text-sm text-red-700 bg-red-100 border border-red-300 rounded-lg hover:bg-red-200 transition"
                  >
                    <Trash2 className="w-4 h-4" />
                    Eliminar
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Tournament Details Modal */}
      {selectedTournament && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-2xl w-full max-w-3xl max-h-[90vh] overflow-y-auto shadow-2xl">
            {/* Header */}
            <div className="sticky top-0 bg-gradient-to-r from-amber-500 to-yellow-600 rounded-t-2xl px-6 py-5 flex items-center justify-between z-10">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 bg-white/20 rounded-full flex items-center justify-center">
                  <Trophy className="w-5 h-5 text-white" />
                </div>
                <div>
                  <h2 className="text-lg font-bold text-white">{selectedTournament.name}</h2>
                  <p className="text-sm text-white/80">
                    {selectedTournament.start_date} - {selectedTournament.end_date}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setSelectedTournament(null)}
                className="p-2 bg-white/20 rounded-full hover:bg-white/30 transition"
              >
                <X className="w-5 h-5 text-white" />
              </button>
            </div>

            <div className="p-6">
              {/* Tournament Info */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
                <div className="bg-amber-50 rounded-lg p-3 text-center">
                  <p className="text-xs text-amber-600 font-medium">Status</p>
                  <p className="text-sm font-bold text-amber-900 capitalize">{selectedTournament.status}</p>
                </div>
                <div className="bg-blue-50 rounded-lg p-3 text-center">
                  <p className="text-xs text-blue-600 font-medium">Inscritos</p>
                  <p className="text-sm font-bold text-blue-900">{selectedTournament.players.length}</p>
                </div>
                <div className="bg-green-50 rounded-lg p-3 text-center">
                  <p className="text-xs text-green-600 font-medium">Pagos</p>
                  <p className="text-sm font-bold text-green-900">
                    {selectedTournament.players.filter(p => p.payment_status === 'paid').length}
                  </p>
                </div>
                <div className="bg-purple-50 rounded-lg p-3 text-center">
                  <p className="text-xs text-purple-600 font-medium">Receita</p>
                  <p className="text-sm font-bold text-purple-900">
                    {selectedTournament.players
                      .filter(p => p.payment_status === 'paid')
                      .reduce((sum, p) => sum + p.final_price, 0)
                      .toFixed(2)}€
                  </p>
                </div>
              </div>

              {/* Pricing Info */}
              <div className="bg-gray-50 rounded-lg p-4 mb-6">
                <h4 className="text-sm font-semibold text-gray-700 mb-2">Preços</h4>
                <div className="flex flex-wrap gap-4 text-sm">
                  {selectedTournament.member_price !== null && selectedTournament.member_price !== undefined && (
                    <span className="text-green-700">
                      <UserCheck className="w-4 h-4 inline mr-1" />
                      Membros: <strong>{selectedTournament.member_price}€</strong>
                    </span>
                  )}
                  {selectedTournament.non_member_price !== null && selectedTournament.non_member_price !== undefined && (
                    <span className="text-orange-700">
                      <User className="w-4 h-4 inline mr-1" />
                      Não-Membros: <strong>{selectedTournament.non_member_price}€</strong>
                    </span>
                  )}
                  {(!selectedTournament.member_price && !selectedTournament.non_member_price) && (
                    <span className="text-gray-700">
                      Taxa: <strong>{selectedTournament.registration_fee}€</strong>
                    </span>
                  )}
                  {selectedTournament.allow_club_payment && (
                    <span className="text-blue-700 bg-blue-100 px-2 py-0.5 rounded-full text-xs font-medium">
                      Pagamento no Clube ativo
                    </span>
                  )}
                </div>
              </div>

              {/* Players List */}
              <div>
                <div className="flex items-center justify-between gap-3 mb-3">
                  <h4 className="text-base font-semibold text-gray-900 flex items-center gap-2">
                    <Users className="w-5 h-5 text-gray-600" />
                    Jogadores Inscritos ({selectedTournament.players.length})
                  </h4>
                  {selectedTournament.players.length > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        printTournamentPlayerChecklist({
                          tournamentName: selectedTournament.name,
                          dateLabel: `${selectedTournament.start_date} - ${selectedTournament.end_date}`,
                          players: selectedTournament.players,
                        })
                      }
                      className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-gray-700 bg-gray-100 hover:bg-gray-200 rounded-lg transition"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      Imprimir
                    </button>
                  )}
                </div>

                {selectedTournament.players.length === 0 ? (
                  <p className="text-sm text-gray-400 italic py-4 text-center">Nenhum jogador inscrito</p>
                ) : (
                  <div className="space-y-2">
                    {selectedTournament.players.map(player => (
                      <div
                        key={player.id}
                        className={`flex items-center gap-3 rounded-lg p-3 border transition ${
                          player.payment_status === 'paid'
                            ? 'bg-green-50 border-green-200'
                            : player.payment_status === 'exempt'
                            ? 'bg-blue-50 border-blue-200'
                            : 'bg-white border-gray-200'
                        }`}
                      >
                        {/* Player Avatar */}
                        <div className={`w-10 h-10 rounded-full flex items-center justify-center text-white text-sm font-bold ${
                          player.is_staff ? 'bg-blue-500' : player.is_member ? 'bg-green-500' : 'bg-gray-400'
                        }`}>
                          {player.name.charAt(0).toUpperCase()}
                        </div>

                        {/* Player Info */}
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <p className="text-sm font-medium text-gray-900 truncate">{player.name}</p>
                            {player.is_staff ? (
                              <span className="text-[10px] font-bold text-blue-700 bg-blue-100 px-1.5 py-0.5 rounded-full">
                                STAFF
                              </span>
                            ) : player.is_member ? (
                              <span className="text-[10px] font-bold text-green-700 bg-green-100 px-1.5 py-0.5 rounded-full">
                                {player.plan_name || 'MEMBRO'}
                              </span>
                            ) : null}
                            {player.category_name && (
                              <span className="text-[10px] font-medium text-purple-700 bg-purple-100 px-1.5 py-0.5 rounded-full">
                                {player.category_name}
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

                        {/* Price */}
                        <div className="text-right mr-2">
                          {player.is_staff ? (
                            <p className="text-sm font-bold text-blue-600">Isento</p>
                          ) : (
                            <>
                              <p className={`text-sm font-bold ${player.final_price === 0 ? 'text-green-600' : 'text-gray-900'}`}>
                                {player.final_price === 0 ? 'Grátis' : `${player.final_price}€`}
                              </p>
                              {player.is_member && player.discount_percent > 0 && (
                                <p className="text-[10px] text-green-600">-{player.discount_percent}%</p>
                              )}
                            </>
                          )}
                        </div>

                        {/* Payment Toggle */}
                        {player.payment_status === 'exempt' ? (
                          <span className="text-xs font-medium text-blue-600 bg-blue-100 px-2 py-1 rounded-full">
                            Isento
                          </span>
                        ) : (
                          <button
                            onClick={() => handleToggleTournamentPlayerPayment(player.id, player.payment_status)}
                            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition ${
                              player.payment_status === 'paid'
                                ? 'bg-green-100 text-green-700 hover:bg-green-200'
                                : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                            }`}
                          >
                            {player.payment_status === 'paid' ? (
                              <>
                                <Check className="w-3.5 h-3.5" />
                                Pago
                              </>
                            ) : (
                              <>
                                <Clock className="w-3.5 h-3.5" />
                                Pendente
                              </>
                            )}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Summary */}
              {selectedTournament.players.length > 0 && (
                <div className="mt-6 pt-4 border-t border-gray-200">
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-gray-600">
                      Total Pagos: {selectedTournament.players.filter(p => p.payment_status === 'paid').length}/{selectedTournament.players.filter(p => p.payment_status !== 'exempt').length}
                    </span>
                    <span className="font-bold text-gray-900">
                      Total Recebido: {selectedTournament.players
                        .filter(p => p.payment_status === 'paid')
                        .reduce((sum, p) => sum + p.final_price, 0)
                        .toFixed(2)}€
                    </span>
                  </div>
                  <div className="mt-2 space-y-1 text-sm">
                    <div className="flex items-center justify-between text-green-700">
                      <span className="font-medium">Total Cash</span>
                      <span className="font-bold">
                        {selectedTournament.players
                          .filter(p => p.payment_status === 'paid' && p.payment_method === 'cash')
                          .reduce((sum, p) => sum + p.final_price, 0)
                          .toFixed(2)}€
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-blue-700">
                      <span className="font-medium">Total Cartão</span>
                      <span className="font-bold">
                        {selectedTournament.players
                          .filter(p => p.payment_status === 'paid' && p.payment_method === 'card')
                          .reduce((sum, p) => sum + p.final_price, 0)
                          .toFixed(2)}€
                      </span>
                    </div>
                  </div>
                  <div className="w-full bg-gray-200 rounded-full h-2 mt-2">
                    <div
                      className="bg-green-500 h-2 rounded-full transition-all"
                      style={{
                        width: `${
                          selectedTournament.players.filter(p => p.payment_status !== 'exempt').length > 0
                            ? (selectedTournament.players.filter(p => p.payment_status === 'paid').length /
                              selectedTournament.players.filter(p => p.payment_status !== 'exempt').length) * 100
                            : 0
                        }%`
                      }}
                    />
                  </div>

                  {/* Open bar tabs for tournament */}
                  <button
                    onClick={handleOpenBarTabsForTournament}
                    className="mt-4 w-full px-4 py-2.5 bg-orange-600 text-white rounded-lg hover:bg-orange-700 transition flex items-center justify-center gap-2 font-medium"
                  >
                    <CreditCard className="w-4 h-4" />
                    Abrir Contas no Bar para Jogadores
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {tournamentPaymentChoicePlayer && selectedTournament && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[60] p-4">
          <div className="bg-white rounded-xl shadow-xl max-w-sm w-full">
            <div className="flex items-center justify-between p-4 border-b border-gray-100">
              <h2 className="text-lg font-semibold text-gray-900">Método de Pagamento</h2>
              <button
                type="button"
                onClick={() => setTournamentPaymentChoicePlayer(null)}
                className="p-2 hover:bg-gray-100 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4">
              <div className="text-center mb-4">
                <p className="text-sm text-gray-600">{tournamentPaymentChoicePlayer.name}</p>
                {tournamentPaymentChoicePlayer.category_name && (
                  <p className="text-xs text-purple-600 mt-0.5">{tournamentPaymentChoicePlayer.category_name}</p>
                )}
                <p className="text-2xl font-bold text-gray-900 mt-1">
                  {(tournamentPaymentChoicePlayer.final_price || 0).toFixed(2)} EUR
                </p>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => void handleToggleTournamentPlayerPayment(tournamentPaymentChoicePlayer.id, 'pending', 'cash')}
                  className="flex flex-col items-center gap-2 p-4 rounded-xl border-2 border-green-200 hover:border-green-400 hover:bg-green-50 transition"
                >
                  <Banknote className="w-8 h-8 text-green-600" />
                  <span className="font-semibold text-green-700">Cash</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleToggleTournamentPlayerPayment(tournamentPaymentChoicePlayer.id, 'pending', 'card')}
                  className="flex flex-col items-center gap-2 p-4 rounded-xl border-2 border-blue-200 hover:border-blue-400 hover:bg-blue-50 transition"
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
