import { useState, useEffect, useRef } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/authContext';
import { compressImage } from '../lib/imageCompressor';
import {
  Gift,
  RefreshCw,
  Edit3,
  X,
  Check,
  Star,
  Gamepad2,
  Trophy,
  Coffee,
  Zap,
  Users,
  TrendingUp,
  AlertCircle,
  Search,
  Plus,
  Trash2,
  ShoppingBag,
  Image as ImageIcon,
  Upload,
} from 'lucide-react';

interface RewardRule {
  id: string;
  club_id: string | null;
  organizer_id?: string | null;
  action_type: string;
  points: number;
  description: string | null;
  spend_threshold: number | null;
  is_active: boolean;
}

interface PlayerRewardEntry {
  player_account_id: string;
  player_name: string;
  player_avatar: string | null;
  total_points: number;
  tier: string;
}

interface CatalogItem {
  id: string;
  club_id: string | null;
  organizer_id?: string | null;
  title: string;
  description: string | null;
  image_url: string | null;
  cost_points: number;
  category: string;
  stock: number | null;
  is_active: boolean;
  sort_order: number;
}

interface Redemption {
  id: string;
  catalog_item_id: string;
  player_account_id: string;
  points_spent: number;
  status: string;
  redeemed_at: string;
  player_name?: string;
  item_title?: string;
}

interface RewardsManagementProps {
  staffClubOwnerId?: string | null;
  /** Manager lite: scope by organizer_id (R1), club_id null */
  organizerMode?: boolean;
}

const ACTION_LABELS: Record<string, { label: string; icon: JSX.Element; description: string }> = {
  create_game: { label: 'Criar jogo aberto', icon: <Gamepad2 className="w-4 h-4" />, description: 'Pontos quando o jogador cria um jogo aberto' },
  join_game: { label: 'Entrar num jogo', icon: <Users className="w-4 h-4" />, description: 'Pontos quando o jogador entra num jogo aberto' },
  submit_result: { label: 'Submeter resultado', icon: <Edit3 className="w-4 h-4" />, description: 'Pontos quando o jogador submete um resultado' },
  confirm_result: { label: 'Confirmar resultado', icon: <Check className="w-4 h-4" />, description: 'Pontos quando o jogador confirma um resultado' },
  tournament_played: { label: 'Participar num torneio', icon: <Trophy className="w-4 h-4" />, description: 'Pontos quando o jogador participa num torneio' },
  bar_spend: { label: 'Consumo no bar', icon: <Coffee className="w-4 h-4" />, description: 'Pontos por cada X€ gastos no bar' },
  first_game: { label: 'Primeiro jogo', icon: <Zap className="w-4 h-4" />, description: 'Bónus pelo primeiro jogo na plataforma' },
  streak_3: { label: '3 jogos seguidos', icon: <TrendingUp className="w-4 h-4" />, description: 'Bónus por 3 jogos consecutivos' },
  streak_7: { label: '7 jogos seguidos', icon: <Star className="w-4 h-4" />, description: 'Bónus por 7 jogos consecutivos' },
  custom: { label: 'Personalizado', icon: <Gift className="w-4 h-4" />, description: 'Regra personalizada' },
};

const CATEGORY_LABELS: Record<string, { label: string; emoji: string }> = {
  drink: { label: 'Bebida', emoji: '🍹' },
  food: { label: 'Comida', emoji: '🍕' },
  court: { label: 'Campo', emoji: '🎾' },
  merchandise: { label: 'Merchandise', emoji: '👕' },
  lesson: { label: 'Aula', emoji: '📚' },
  discount: { label: 'Desconto', emoji: '💰' },
  experience: { label: 'Experiência', emoji: '⭐' },
  other: { label: 'Outros', emoji: '🎁' },
};

const TIER_LABELS: Record<string, { label: string; color: string; emoji: string }> = {
  silver: { label: 'Silver', color: 'bg-gray-100 text-gray-700', emoji: '🥈' },
  gold: { label: 'Gold', color: 'bg-yellow-100 text-yellow-700', emoji: '🥇' },
  platinum: { label: 'Platinum', color: 'bg-purple-100 text-purple-700', emoji: '🏅' },
  diamond: { label: 'Diamond', color: 'bg-cyan-100 text-cyan-700', emoji: '💎' },
};

type ScopeKind = 'organizer' | 'club';

interface ScopeClub {
  id: string;
  name: string;
}

export default function RewardsManagement({ staffClubOwnerId, organizerMode = false }: RewardsManagementProps) {
  const { user } = useAuth();
  const effectiveUserId = staffClubOwnerId || user?.id;
  const imageInputRef = useRef<HTMLInputElement>(null);

  const [rules, setRules] = useState<RewardRule[]>([]);
  const [players, setPlayers] = useState<PlayerRewardEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [clubId, setClubId] = useState<string | null>(null);
  const [clubName, setClubName] = useState<string | null>(null);
  const [showRuleForm, setShowRuleForm] = useState(false);
  const [editingRule, setEditingRule] = useState<RewardRule | null>(null);
  const [ruleForm, setRuleForm] = useState({
    action_type: 'custom',
    points: 10,
    description: '',
    spend_threshold: 10,
    is_active: true,
  });
  const [saving, setSaving] = useState(false);
  const [activeTab, setActiveTab] = useState<'rules' | 'catalog' | 'redemptions' | 'leaderboard'>('rules');
  const [searchTerm, setSearchTerm] = useState('');

  // Super-admin can switch between own organizer scope and any club (e.g. APC)
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [scopeClubs, setScopeClubs] = useState<ScopeClub[]>([]);
  const [scopeKind, setScopeKind] = useState<ScopeKind>(organizerMode ? 'organizer' : 'club');
  const [selectedClubId, setSelectedClubId] = useState<string | null>(null);
  const [saReady, setSaReady] = useState(!organizerMode);

  // Catalog state
  const [catalogItems, setCatalogItems] = useState<CatalogItem[]>([]);
  const [editingCatalog, setEditingCatalog] = useState<CatalogItem | null>(null);
  const [showCatalogForm, setShowCatalogForm] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [catalogForm, setCatalogForm] = useState({
    title: '', description: '', image_url: '', cost_points: 50,
    category: 'other', stock: '', is_active: true, sort_order: 0,
  });

  // Redemptions state
  const [redemptions, setRedemptions] = useState<Redemption[]>([]);

  const usingOrganizerScope = organizerMode && scopeKind === 'organizer';

  useEffect(() => {
    let cancelled = false;
    async function initSaScope() {
      if (!user?.id || !organizerMode) {
        setSaReady(true);
        return;
      }
      const { data: sa } = await supabase
        .from('super_admins')
        .select('id')
        .eq('user_id', user.id)
        .maybeSingle();
      if (cancelled) return;
      if (sa) {
        setIsSuperAdmin(true);
        const { data: clubs } = await supabase
          .from('clubs')
          .select('id, name')
          .order('name');
        if (!cancelled) {
          setScopeClubs((clubs || []).map(c => ({ id: c.id, name: c.name })));
        }
      } else {
        setIsSuperAdmin(false);
        setScopeKind('organizer');
      }
      if (!cancelled) setSaReady(true);
    }
    initSaScope();
    return () => { cancelled = true; };
  }, [user?.id, organizerMode]);

  useEffect(() => {
    if (effectiveUserId && saReady) loadData();
  }, [effectiveUserId, organizerMode, saReady, scopeKind, selectedClubId]);

  async function loadData() {
    if (!effectiveUserId) return;
    setLoading(true);
    setLoadError(null);
    setRules([]);
    setCatalogItems([]);
    setRedemptions([]);
    setPlayers([]);

    let cid: string | null = null;
    let oid: string | null = null;
    const useOrg = organizerMode && scopeKind === 'organizer';

    if (useOrg) {
      oid = effectiveUserId;
      setClubId(null);
      setClubName(null);
    } else if (organizerMode && scopeKind === 'club') {
      // Super-admin managing a club programme (e.g. APC)
      if (!selectedClubId) {
        setLoadError('Escolha um clube para configurar as regras e o catálogo.');
        setLoading(false);
        return;
      }
      cid = selectedClubId;
      setClubId(cid);
      setClubName(scopeClubs.find(c => c.id === cid)?.name ?? null);
    } else {
      const { data: clubs, error: clubsError } = await supabase
        .from('clubs')
        .select('id, name')
        .eq('owner_id', effectiveUserId)
        .limit(1);

      if (clubsError) {
        setLoadError(clubsError.message);
        setLoading(false);
        return;
      }

      if (!clubs || clubs.length === 0) {
        setLoadError('Não foi encontrado um clube associado a esta conta.');
        setLoading(false);
        return;
      }

      cid = clubs[0].id;
      setClubId(cid);
      setClubName(clubs[0].name ?? null);
    }

    const scopeFilter = (q: any) =>
      useOrg ? q.eq('organizer_id', oid) : q.eq('club_id', cid);

    const { data: rulesData, error: rulesError } = await scopeFilter(
      supabase.from('reward_rules').select('*')
    ).order('action_type');

    if (rulesError) {
      setLoadError('Erro ao carregar regras: ' + rulesError.message);
      setLoading(false);
      return;
    }
    if (rulesData) setRules(rulesData);

    const { data: catalogData, error: catalogError } = await scopeFilter(
      supabase.from('reward_catalog').select('*')
    ).order('sort_order', { ascending: true });

    if (catalogError) {
      setLoadError('Erro ao carregar catálogo: ' + catalogError.message);
    } else if (catalogData) {
      setCatalogItems(catalogData);
    }

    const { data: redemptionsData } = await scopeFilter(
      supabase
        .from('reward_redemptions')
        .select('id, catalog_item_id, player_account_id, points_spent, status, redeemed_at')
    )
      .order('redeemed_at', { ascending: false })
      .limit(50);

    if (redemptionsData && redemptionsData.length > 0) {
      const rdPaIds = [...new Set(redemptionsData.map((r: Redemption) => r.player_account_id))];
      const rdItemIds = [...new Set(redemptionsData.map((r: Redemption) => r.catalog_item_id))];

      const [{ data: rdAccounts }, { data: rdItems }] = await Promise.all([
        supabase.from('player_accounts').select('id, name').in('id', rdPaIds),
        supabase.from('reward_catalog').select('id, title').in('id', rdItemIds),
      ]);

      const rdAccMap = new Map((rdAccounts || []).map(a => [a.id, a.name]));
      const rdItemMap = new Map((rdItems || []).map(i => [i.id, i.title]));

      setRedemptions(redemptionsData.map((r: Redemption) => ({
        ...r,
        player_name: rdAccMap.get(r.player_account_id) || 'Jogador',
        item_title: rdItemMap.get(r.catalog_item_id) || 'Item',
      })));
    }

    const { data: playerData } = await scopeFilter(
      supabase.from('player_rewards').select('player_account_id, total_points, tier')
    )
      .order('total_points', { ascending: false })
      .limit(50);

    if (playerData && playerData.length > 0) {
      const paIds = playerData.map((p: { player_account_id: string }) => p.player_account_id);
      const { data: accounts } = await supabase
        .from('player_accounts')
        .select('id, name, avatar_url')
        .in('id', paIds);

      const accountMap = new Map((accounts || []).map(a => [a.id, a]));

      setPlayers(playerData.map((p: { player_account_id: string; total_points: number; tier: string }) => {
        const acct = accountMap.get(p.player_account_id);
        return {
          player_account_id: p.player_account_id,
          player_name: acct?.name || 'Jogador',
          player_avatar: acct?.avatar_url || null,
          total_points: p.total_points,
          tier: p.tier || 'silver',
        };
      }));
    }

    setLoading(false);
  }

  function currentScopeIds(): { clubId: string | null; organizerId: string | null; useOrg: boolean } {
    const useOrg = organizerMode && scopeKind === 'organizer';
    if (useOrg) {
      return { clubId: null, organizerId: effectiveUserId || null, useOrg: true };
    }
    if (organizerMode && scopeKind === 'club') {
      return { clubId: selectedClubId, organizerId: null, useOrg: false };
    }
    return { clubId, organizerId: null, useOrg: false };
  }

  const DEFAULT_POINTS: Record<string, number> = {
    create_game: 15, join_game: 10, submit_result: 5, confirm_result: 5,
    tournament_played: 20, bar_spend: 5, first_game: 25, streak_3: 15, streak_7: 30, custom: 10,
  };

  function availableActionTypes(excludeRuleId?: string): string[] {
    const used = new Set(
      rules.filter(r => r.id !== excludeRuleId).map(r => r.action_type)
    );
    return Object.keys(ACTION_LABELS).filter(t => !used.has(t));
  }

  function openCreateRule() {
    const available = availableActionTypes();
    if (available.length === 0) {
      alert('Todas as ações possíveis já têm regra neste âmbito. Edite ou apague uma existente.');
      return;
    }
    const actionType = available.includes('custom') ? 'custom' : available[0];
    setEditingRule(null);
    setRuleForm({
      action_type: actionType,
      points: DEFAULT_POINTS[actionType] || 10,
      description: ACTION_LABELS[actionType]?.description || '',
      spend_threshold: 10,
      is_active: true,
    });
    setShowRuleForm(true);
  }

  function openEditRule(rule: RewardRule) {
    setEditingRule(rule);
    setRuleForm({
      action_type: rule.action_type,
      points: rule.points,
      description: rule.description || ACTION_LABELS[rule.action_type]?.description || '',
      spend_threshold: rule.spend_threshold || 10,
      is_active: rule.is_active,
    });
    setShowRuleForm(true);
  }

  function closeRuleForm() {
    setShowRuleForm(false);
    setEditingRule(null);
  }

  async function saveRuleForm() {
    const scope = currentScopeIds();
    if (scope.useOrg ? !scope.organizerId : !scope.clubId) {
      alert(scope.useOrg
        ? 'Sessão sem organizador — faça login novamente.'
        : 'Escolha ou associe um clube antes de guardar a regra.');
      return;
    }
    if (!ruleForm.action_type) {
      alert('Escolha o tipo de ação.');
      return;
    }

    const conflict = rules.find(
      r => r.action_type === ruleForm.action_type && r.id !== editingRule?.id
    );
    if (conflict) {
      alert('Já existe uma regra para esta ação neste âmbito.');
      return;
    }

    setSaving(true);
    const payload = {
      action_type: ruleForm.action_type,
      points: Math.max(0, ruleForm.points || 0),
      description: ruleForm.description.trim() || null,
      spend_threshold: ruleForm.action_type === 'bar_spend' ? Math.max(1, ruleForm.spend_threshold || 10) : null,
      is_active: ruleForm.is_active,
      updated_at: new Date().toISOString(),
    };

    if (editingRule) {
      const { error } = await supabase
        .from('reward_rules')
        .update(payload)
        .eq('id', editingRule.id);
      if (error) {
        alert('Erro ao guardar: ' + error.message);
      } else {
        setRules(prev => prev.map(r =>
          r.id === editingRule.id ? { ...r, ...payload } : r
        ));
        closeRuleForm();
      }
    } else {
      const { data, error } = await supabase
        .from('reward_rules')
        .insert({
          ...payload,
          club_id: scope.useOrg ? null : scope.clubId,
          organizer_id: scope.useOrg ? scope.organizerId : null,
        })
        .select()
        .single();
      if (error) {
        alert('Erro ao criar: ' + error.message);
      } else if (data) {
        setRules(prev => [...prev, data as RewardRule].sort((a, b) => a.action_type.localeCompare(b.action_type)));
        closeRuleForm();
      }
    }
    setSaving(false);
  }

  async function deleteRule(rule: RewardRule) {
    if (!confirm(`Apagar a regra «${ACTION_LABELS[rule.action_type]?.label || rule.action_type}»? Esta ação não se pode desfazer.`)) {
      return;
    }
    setSaving(true);
    const { error } = await supabase.from('reward_rules').delete().eq('id', rule.id);
    if (error) {
      alert('Erro ao apagar: ' + error.message);
    } else {
      setRules(prev => prev.filter(r => r.id !== rule.id));
      if (editingRule?.id === rule.id) closeRuleForm();
    }
    setSaving(false);
  }

  async function toggleRuleActive(rule: RewardRule) {
    setSaving(true);
    const next = !rule.is_active;
    const { error } = await supabase
      .from('reward_rules')
      .update({ is_active: next, updated_at: new Date().toISOString() })
      .eq('id', rule.id);
    if (error) {
      alert('Erro ao alterar estado: ' + error.message);
    } else {
      setRules(prev => prev.map(r => (r.id === rule.id ? { ...r, is_active: next } : r)));
    }
    setSaving(false);
  }

  async function createMissingRules() {
    const scope = currentScopeIds();
    if (scope.useOrg ? !scope.organizerId : !scope.clubId) {
      alert(scope.useOrg
        ? 'Sessão sem organizador — faça login novamente.'
        : 'Escolha ou associe um clube antes de criar regras.');
      return;
    }
    setSaving(true);

    const missing = availableActionTypes();
    if (missing.length === 0) {
      alert('Todas as regras já estão criadas!');
      setSaving(false);
      return;
    }

    const inserts = missing.map(actionType => ({
      club_id: scope.useOrg ? null : scope.clubId,
      organizer_id: scope.useOrg ? scope.organizerId : null,
      action_type: actionType,
      points: DEFAULT_POINTS[actionType] || 10,
      description: ACTION_LABELS[actionType]?.description || '',
      spend_threshold: actionType === 'bar_spend' ? 10 : null,
      is_active: true,
    }));

    const { error } = await supabase.from('reward_rules').insert(inserts);
    if (error) {
      alert('Erro: ' + error.message);
    } else {
      loadData();
    }
    setSaving(false);
  }

  async function handleCatalogImageUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !effectiveUserId) return;
    setUploadingImage(true);
    try {
      const compressed = await compressImage(file);
      const ext = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
      const path = `${effectiveUserId}/${Date.now()}.${ext}`;
      const { error: uploadError } = await supabase.storage
        .from('reward-images')
        .upload(path, compressed, { cacheControl: '3600', upsert: false, contentType: compressed.type || file.type });
      if (uploadError) {
        alert('Erro ao carregar imagem: ' + uploadError.message);
        return;
      }
      const { data: urlData } = supabase.storage.from('reward-images').getPublicUrl(path);
      setCatalogForm(prev => ({ ...prev, image_url: urlData.publicUrl }));
    } catch (err) {
      console.error('Reward image upload error:', err);
      alert('Erro ao processar imagem');
    } finally {
      setUploadingImage(false);
      if (imageInputRef.current) imageInputRef.current.value = '';
    }
  }

  async function saveCatalogItem() {
    const scope = currentScopeIds();
    if ((scope.useOrg ? !scope.organizerId : !scope.clubId) || !catalogForm.title.trim()) {
      if (!catalogForm.title.trim()) return;
      alert(scope.useOrg
        ? 'Sessão sem organizador — faça login novamente.'
        : 'Escolha ou associe um clube antes de guardar o catálogo.');
      return;
    }
    setSaving(true);

    const payload = {
      club_id: scope.useOrg ? null : scope.clubId,
      organizer_id: scope.useOrg ? scope.organizerId : null,
      title: catalogForm.title.trim(),
      description: catalogForm.description.trim() || null,
      image_url: catalogForm.image_url.trim() || null,
      cost_points: catalogForm.cost_points,
      category: catalogForm.category,
      stock: catalogForm.stock ? parseInt(catalogForm.stock) : null,
      is_active: catalogForm.is_active,
      sort_order: catalogForm.sort_order,
    };

    if (editingCatalog) {
      const { error } = await supabase
        .from('reward_catalog')
        .update({ ...payload, updated_at: new Date().toISOString() })
        .eq('id', editingCatalog.id);
      if (error) alert('Erro: ' + error.message);
      else {
        setCatalogItems(prev => prev.map(i => i.id === editingCatalog.id ? { ...i, ...payload } as CatalogItem : i));
      }
    } else {
      const { data, error } = await supabase
        .from('reward_catalog')
        .insert(payload)
        .select()
        .single();
      if (error) alert('Erro: ' + error.message);
      else if (data) setCatalogItems(prev => [...prev, data as CatalogItem]);
    }

    setShowCatalogForm(false);
    setEditingCatalog(null);
    setCatalogForm({ title: '', description: '', image_url: '', cost_points: 50, category: 'other', stock: '', is_active: true, sort_order: 0 });
    setSaving(false);
  }

  async function deleteCatalogItem(itemId: string) {
    if (!confirm('Tem certeza que quer apagar esta recompensa?')) return;
    const { error } = await supabase.from('reward_catalog').delete().eq('id', itemId);
    if (error) alert('Erro: ' + error.message);
    else setCatalogItems(prev => prev.filter(i => i.id !== itemId));
  }

  async function toggleCatalogActive(item: CatalogItem) {
    const { error } = await supabase
      .from('reward_catalog')
      .update({ is_active: !item.is_active, updated_at: new Date().toISOString() })
      .eq('id', item.id);
    if (!error) setCatalogItems(prev => prev.map(i => i.id === item.id ? { ...i, is_active: !i.is_active } : i));
  }

  async function updateRedemptionStatus(redemptionId: string, newStatus: string) {
    const updateData: any = { status: newStatus };
    if (newStatus === 'approved') updateData.approved_at = new Date().toISOString();
    if (newStatus === 'used') updateData.used_at = new Date().toISOString();

    const { error } = await supabase
      .from('reward_redemptions')
      .update(updateData)
      .eq('id', redemptionId);

    if (error) alert('Erro: ' + error.message);
    else {
      setRedemptions(prev => prev.map(r => r.id === redemptionId ? { ...r, status: newStatus } : r));

      // If cancelled, refund points
      if (newStatus === 'cancelled') {
        const redemption = redemptions.find(r => r.id === redemptionId);
        if (redemption) {
          const scope = currentScopeIds();
          await supabase.rpc('award_reward_points', {
            p_player_account_id: redemption.player_account_id,
            p_club_id: scope.useOrg ? null : scope.clubId,
            p_action_type: 'custom',
            p_custom_description: 'Reembolso: resgate cancelado',
            p_organizer_id: scope.useOrg ? scope.organizerId : null,
          });
        }
      }
    }
  }

  function openEditCatalog(item: CatalogItem) {
    setEditingCatalog(item);
    setCatalogForm({
      title: item.title,
      description: item.description || '',
      image_url: item.image_url || '',
      cost_points: item.cost_points,
      category: item.category,
      stock: item.stock !== null ? String(item.stock) : '',
      is_active: item.is_active,
      sort_order: item.sort_order,
    });
    setShowCatalogForm(true);
  }

  if (loading) {
    return (
      <div className="p-6">
        <div className="flex items-center gap-3 mb-6">
          <Gift className="w-8 h-8 text-amber-600" />
          <h1 className="text-2xl font-bold text-gray-900">Rewards</h1>
        </div>
        <div className="flex items-center justify-center py-20">
          <RefreshCw className="w-8 h-8 text-gray-400 animate-spin" />
          <span className="ml-3 text-gray-500">A carregar...</span>
        </div>
      </div>
    );
  }

  return (
    <div className="p-6 max-w-5xl mx-auto">
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <div className="flex items-center gap-3">
          <Gift className="w-8 h-8 text-amber-600" />
          <div>
            <h1 className="text-2xl font-bold text-gray-900">Sistema de Rewards</h1>
            <p className="text-sm text-gray-500">
              {usingOrganizerScope
                ? 'Pontos e catálogo do organizador (torneios). Finalize na Tour consome estas regras.'
                : 'Configure pontos de reward para ações dos jogadores'}
            </p>
          </div>
        </div>
        <button
          onClick={loadData}
          className="flex items-center gap-2 px-4 py-2 bg-white border border-gray-300 rounded-lg hover:bg-gray-50 text-sm font-medium text-gray-700 transition-colors"
        >
          <RefreshCw className="w-4 h-4" />
          Atualizar
        </button>
      </div>

      {isSuperAdmin && organizerMode && (
        <div className="mb-6 bg-white border border-amber-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center gap-3">
          <div className="flex-1">
            <p className="text-sm font-semibold text-gray-900">Âmbito (super-admin)</p>
            <p className="text-xs text-gray-500">
              Organize as regras do seu organizador ou de um clube (ex. APC). Sem isto, o Player/APC não reflecte as alterações.
            </p>
          </div>
          <div className="flex flex-wrap gap-2 items-center">
            <button
              type="button"
              onClick={() => { setScopeKind('organizer'); setSelectedClubId(null); }}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                scopeKind === 'organizer' ? 'bg-amber-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
              }`}
            >
              O meu organizador
            </button>
            <select
              value={scopeKind === 'club' ? (selectedClubId || '') : ''}
              onChange={e => {
                const id = e.target.value;
                if (!id) {
                  setScopeKind('organizer');
                  setSelectedClubId(null);
                  return;
                }
                setScopeKind('club');
                setSelectedClubId(id);
              }}
              className="px-3 py-1.5 border border-gray-200 rounded-lg text-xs font-medium text-gray-700 bg-white min-w-[200px]"
            >
              <option value="">Clube…</option>
              {scopeClubs.map(c => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>
        </div>
      )}

      {loadError && (
        <div className="mb-4 flex items-start gap-2 bg-red-50 border border-red-200 text-red-700 rounded-xl p-3 text-sm">
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{loadError}</span>
        </div>
      )}

      {/* Stats */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <div className="flex items-center gap-2 mb-1">
            <Gift className="w-4 h-4 text-amber-500" />
            <span className="text-xs text-gray-500 font-medium">Regras ativas</span>
          </div>
          <p className="text-2xl font-bold text-gray-900">{rules.filter(r => r.is_active).length}</p>
        </div>
        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <div className="flex items-center gap-2 mb-1">
            <Users className="w-4 h-4 text-blue-500" />
            <span className="text-xs text-gray-500 font-medium">Jogadores com pontos</span>
          </div>
          <p className="text-2xl font-bold text-blue-600">{players.length}</p>
        </div>
        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <div className="flex items-center gap-2 mb-1">
            <Star className="w-4 h-4 text-yellow-500" />
            <span className="text-xs text-gray-500 font-medium">Total pontos distribuídos</span>
          </div>
          <p className="text-2xl font-bold text-yellow-600">{players.reduce((sum, p) => sum + p.total_points, 0)}</p>
        </div>
        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <div className="flex items-center gap-2 mb-1">
            <TrendingUp className="w-4 h-4 text-purple-500" />
            <span className="text-xs text-gray-500 font-medium">Líder</span>
          </div>
          <p className="text-lg font-bold text-purple-600 truncate">{players[0]?.player_name || '-'}</p>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-2 mb-6 flex-wrap">
        <button
          onClick={() => setActiveTab('rules')}
          className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
            activeTab === 'rules' ? 'bg-amber-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
          }`}
        >
          ⚙️ Regras
        </button>
        <button
          onClick={() => setActiveTab('catalog')}
          className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
            activeTab === 'catalog' ? 'bg-amber-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
          }`}
        >
          🎁 Catálogo ({catalogItems.length})
        </button>
        <button
          onClick={() => setActiveTab('redemptions')}
          className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors relative ${
            activeTab === 'redemptions' ? 'bg-amber-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
          }`}
        >
          📋 Resgates
          {redemptions.filter(r => r.status === 'pending').length > 0 && (
            <span className="absolute -top-1 -right-1 w-5 h-5 bg-red-500 text-white rounded-full text-[10px] flex items-center justify-center font-bold">
              {redemptions.filter(r => r.status === 'pending').length}
            </span>
          )}
        </button>
        <button
          onClick={() => setActiveTab('leaderboard')}
          className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
            activeTab === 'leaderboard' ? 'bg-amber-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
          }`}
        >
          🏆 Ranking
        </button>
      </div>

      {/* Rules Tab */}
      {activeTab === 'rules' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-gray-500">
              Crie, edite ou apague regras. O Player só lista as activas.
            </p>
            <div className="flex flex-wrap gap-2">
              {availableActionTypes().length > 0 && rules.length > 0 && (
                <button
                  type="button"
                  onClick={createMissingRules}
                  disabled={saving || !!loadError}
                  className="px-3 py-2 bg-gray-100 text-gray-700 rounded-lg text-sm font-medium hover:bg-gray-200 disabled:opacity-50"
                >
                  Criar em falta ({availableActionTypes().length})
                </button>
              )}
              <button
                type="button"
                onClick={openCreateRule}
                disabled={saving || !!loadError}
                className="flex items-center gap-2 px-4 py-2 bg-amber-600 text-white rounded-lg text-sm font-medium hover:bg-amber-700 disabled:opacity-50"
              >
                <Plus className="w-4 h-4" />
                Adicionar regra
              </button>
            </div>
          </div>

          {rules.length === 0 ? (
            <div className="bg-white rounded-xl border border-gray-200 p-8 text-center">
              <Gift className="w-12 h-12 text-gray-300 mx-auto mb-4" />
              <h3 className="text-lg font-semibold text-gray-600 mb-2">Sem regras configuradas</h3>
              <p className="text-sm text-gray-400 mb-4">
                {loadError
                  ? 'Resolva o erro acima para carregar ou criar regras.'
                  : 'Adicione uma regra ou crie o conjunto padrão'}
              </p>
              {!loadError && (
                <div className="flex flex-wrap justify-center gap-2">
                  <button
                    onClick={openCreateRule}
                    disabled={saving}
                    className="px-6 py-2.5 bg-amber-600 text-white rounded-lg text-sm font-semibold hover:bg-amber-700 transition-colors disabled:opacity-50"
                  >
                    Adicionar regra
                  </button>
                  <button
                    onClick={createMissingRules}
                    disabled={saving}
                    className="px-6 py-2.5 bg-white border border-gray-200 text-gray-700 rounded-lg text-sm font-semibold hover:bg-gray-50 transition-colors disabled:opacity-50"
                  >
                    Criar regras padrão
                  </button>
                </div>
              )}
            </div>
          ) : (
            <>
              {rules.map(rule => {
                const actionInfo = ACTION_LABELS[rule.action_type] || { label: rule.action_type, icon: <Gift className="w-4 h-4" />, description: '' };
                const displayDescription = rule.description || actionInfo.description;

                return (
                  <div
                    key={rule.id}
                    className={`bg-white rounded-xl border ${rule.is_active ? 'border-gray-200' : 'border-gray-100 opacity-60'} p-4 transition-all`}
                  >
                    <div className="flex items-center justify-between gap-3 flex-wrap">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${rule.is_active ? 'bg-amber-50 text-amber-600' : 'bg-gray-50 text-gray-400'}`}>
                          {actionInfo.icon}
                        </div>
                        <div className="min-w-0">
                          <p className="font-medium text-gray-900 text-sm">{actionInfo.label}</p>
                          <p className="text-xs text-gray-400">{displayDescription}</p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <div className="text-right mr-1">
                          <span className="text-xl font-bold text-amber-600">{rule.points}</span>
                          <span className="text-xs text-gray-400 ml-1">pts</span>
                          {rule.action_type === 'bar_spend' && rule.spend_threshold && (
                            <p className="text-[10px] text-gray-400">por cada {rule.spend_threshold}€</p>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => toggleRuleActive(rule)}
                          disabled={saving}
                          className={`px-2 py-0.5 rounded-full text-xs font-medium transition-colors disabled:opacity-50 ${
                            rule.is_active
                              ? 'bg-green-100 text-green-700 hover:bg-green-200'
                              : 'bg-red-100 text-red-700 hover:bg-red-200'
                          }`}
                          title={rule.is_active ? 'Desativar' : 'Ativar'}
                        >
                          {rule.is_active ? 'Ativo' : 'Inativo'}
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditRule(rule)}
                          className="p-1.5 bg-gray-100 text-gray-600 rounded-lg hover:bg-gray-200"
                          title="Editar"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteRule(rule)}
                          disabled={saving}
                          className="p-1.5 bg-gray-100 text-gray-500 rounded-lg hover:bg-red-100 hover:text-red-600 disabled:opacity-50"
                          title="Apagar"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </>
          )}

          {showRuleForm && (
            <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4" onClick={closeRuleForm}>
              <div className="bg-white rounded-2xl w-full max-w-lg shadow-xl" onClick={e => e.stopPropagation()}>
                <div className="p-5 border-b border-gray-100 flex items-center justify-between">
                  <h3 className="text-lg font-bold text-gray-900">
                    {editingRule ? 'Editar regra' : 'Nova regra'}
                  </h3>
                  <button type="button" onClick={closeRuleForm} className="p-1 hover:bg-gray-100 rounded-lg">
                    <X className="w-5 h-5 text-gray-500" />
                  </button>
                </div>
                <div className="p-5 space-y-4">
                  <div>
                    <label className="text-sm font-medium text-gray-700 block mb-1">Ação *</label>
                    <select
                      value={ruleForm.action_type}
                      onChange={e => {
                        const actionType = e.target.value;
                        setRuleForm(prev => ({
                          ...prev,
                          action_type: actionType,
                          points: prev.points || DEFAULT_POINTS[actionType] || 10,
                          description: prev.description || ACTION_LABELS[actionType]?.description || '',
                        }));
                      }}
                      className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:ring-2 focus:ring-amber-500"
                    >
                      {(editingRule
                        ? [ruleForm.action_type, ...availableActionTypes(editingRule.id).filter(t => t !== ruleForm.action_type)]
                        : availableActionTypes()
                      ).map(type => (
                        <option key={type} value={type}>
                          {ACTION_LABELS[type]?.label || type}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-sm font-medium text-gray-700 block mb-1">Descrição (texto no Player)</label>
                    <textarea
                      value={ruleForm.description}
                      onChange={e => setRuleForm(prev => ({ ...prev, description: e.target.value }))}
                      rows={2}
                      placeholder="Ex: Pontos ao participar num torneio"
                      className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:ring-2 focus:ring-amber-500"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="text-sm font-medium text-gray-700 block mb-1">Pontos *</label>
                      <input
                        type="number"
                        min="0"
                        max="1000"
                        value={ruleForm.points}
                        onChange={e => setRuleForm(prev => ({ ...prev, points: parseInt(e.target.value) || 0 }))}
                        className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:ring-2 focus:ring-amber-500"
                      />
                    </div>
                    {ruleForm.action_type === 'bar_spend' && (
                      <div>
                        <label className="text-sm font-medium text-gray-700 block mb-1">Por cada (€)</label>
                        <input
                          type="number"
                          min="1"
                          value={ruleForm.spend_threshold}
                          onChange={e => setRuleForm(prev => ({ ...prev, spend_threshold: parseInt(e.target.value) || 10 }))}
                          className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:ring-2 focus:ring-amber-500"
                        />
                      </div>
                    )}
                  </div>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={ruleForm.is_active}
                      onChange={e => setRuleForm(prev => ({ ...prev, is_active: e.target.checked }))}
                      className="w-4 h-4 text-amber-600 rounded"
                    />
                    <span className="text-sm text-gray-700">Activa (visível / atribui pontos)</span>
                  </label>
                </div>
                <div className="p-5 border-t border-gray-100 flex flex-wrap gap-3 justify-between">
                  {editingRule ? (
                    <button
                      type="button"
                      onClick={() => deleteRule(editingRule)}
                      disabled={saving}
                      className="px-4 py-2 text-red-600 hover:bg-red-50 rounded-lg text-sm font-medium disabled:opacity-50"
                    >
                      Apagar
                    </button>
                  ) : <span />}
                  <div className="flex gap-3 ml-auto">
                    <button
                      type="button"
                      onClick={closeRuleForm}
                      className="px-4 py-2 bg-gray-100 text-gray-600 rounded-lg text-sm font-medium hover:bg-gray-200"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      onClick={saveRuleForm}
                      disabled={saving || !ruleForm.action_type}
                      className="px-6 py-2 bg-amber-600 text-white rounded-lg text-sm font-semibold hover:bg-amber-700 disabled:opacity-50"
                    >
                      {saving ? 'A guardar...' : editingRule ? 'Guardar alterações' : 'Criar regra'}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Catalog Tab */}
      {activeTab === 'catalog' && (
        <div className="space-y-4">
          <div className={`rounded-xl border p-3 text-sm ${usingOrganizerScope ? 'bg-amber-50 border-amber-200 text-amber-900' : 'bg-blue-50 border-blue-200 text-blue-900'}`}>
            {usingOrganizerScope ? (
              <>
                <p className="font-semibold">🏆 Âmbito: Organizador (a tua conta)</p>
                <p className="text-xs mt-0.5 opacity-90">
                  No Player, estas recompensas aparecem com o <strong>logo e o nome do organizador</strong>. O jogador deve pedir o prémio a ti (organizador), não a um clube.
                </p>
              </>
            ) : (
              <>
                <p className="font-semibold">🏢 Âmbito: Clube{clubName ? ` — ${clubName}` : ''}</p>
                <p className="text-xs mt-0.5 opacity-90">
                  No Player, estas recompensas aparecem com o <strong>logo e o nome do clube</strong>. O jogador deve pedir o prémio no balcão/receção deste clube.
                </p>
              </>
            )}
          </div>
          <div className="flex items-center justify-between">
            <p className="text-sm text-gray-500">Defina as recompensas que os jogadores podem resgatar com os seus pontos</p>
            <button
              onClick={() => {
                setEditingCatalog(null);
                setCatalogForm({ title: '', description: '', image_url: '', cost_points: 50, category: 'other', stock: '', is_active: true, sort_order: catalogItems.length });
                setShowCatalogForm(true);
              }}
              className="flex items-center gap-2 px-4 py-2 bg-amber-600 text-white rounded-lg text-sm font-medium hover:bg-amber-700 transition-colors"
            >
              <Plus className="w-4 h-4" />
              Adicionar recompensa
            </button>
          </div>

          {catalogItems.length === 0 && !showCatalogForm ? (
            <div className="bg-white rounded-xl border border-gray-200 p-8 text-center">
              <ShoppingBag className="w-12 h-12 text-gray-300 mx-auto mb-4" />
              <h3 className="text-lg font-semibold text-gray-600 mb-2">Catálogo vazio</h3>
              <p className="text-sm text-gray-400 mb-4">Adicione recompensas para os jogadores poderem resgatar</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {catalogItems.map(item => {
                const cat = CATEGORY_LABELS[item.category] || CATEGORY_LABELS.other;
                return (
                  <div
                    key={item.id}
                    className={`bg-white rounded-xl border ${item.is_active ? 'border-gray-200' : 'border-gray-100 opacity-60'} overflow-hidden transition-all hover:shadow-md`}
                  >
                    {item.image_url && (
                      <div className="aspect-[4/5] bg-gray-100 overflow-hidden">
                        <img src={item.image_url} alt={item.title} className="w-full h-full object-cover" />
                      </div>
                    )}
                    <div className="p-4">
                      <div className="flex items-start justify-between mb-2">
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 mb-1">
                            <span>{cat.emoji}</span>
                            <span className="px-2 py-0.5 bg-gray-100 rounded-full text-[10px] text-gray-500 font-medium">{cat.label}</span>
                          </div>
                          <h4 className="font-bold text-gray-900 text-sm">{item.title}</h4>
                          {item.description && <p className="text-xs text-gray-500 mt-0.5">{item.description}</p>}
                        </div>
                        <div className="text-right ml-3 flex-shrink-0">
                          <p className="text-lg font-bold text-amber-600">{item.cost_points}</p>
                          <p className="text-[10px] text-gray-400">pontos</p>
                        </div>
                      </div>
                      <div className="flex items-center justify-between mt-3 pt-3 border-t border-gray-100">
                        <div className="flex items-center gap-2">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${item.is_active ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>
                            {item.is_active ? 'Ativo' : 'Inativo'}
                          </span>
                          {item.stock !== null && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-blue-100 text-blue-700">
                              Stock: {item.stock}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            onClick={() => toggleCatalogActive(item)}
                            className={`p-1.5 rounded-lg transition-colors ${item.is_active ? 'bg-red-50 text-red-500 hover:bg-red-100' : 'bg-green-50 text-green-500 hover:bg-green-100'}`}
                            title={item.is_active ? 'Desativar' : 'Ativar'}
                          >
                            {item.is_active ? <X className="w-3.5 h-3.5" /> : <Check className="w-3.5 h-3.5" />}
                          </button>
                          <button
                            onClick={() => openEditCatalog(item)}
                            className="p-1.5 bg-gray-100 text-gray-500 rounded-lg hover:bg-gray-200 transition-colors"
                            title="Editar"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => deleteCatalogItem(item.id)}
                            className="p-1.5 bg-gray-100 text-gray-500 rounded-lg hover:bg-red-100 hover:text-red-600 transition-colors"
                            title="Apagar"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Catalog Form Modal */}
          {showCatalogForm && (
            <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4" onClick={() => setShowCatalogForm(false)}>
              <div className="bg-white rounded-2xl w-full max-w-lg shadow-xl" onClick={e => e.stopPropagation()}>
                <div className="p-5 border-b border-gray-100 flex items-center justify-between">
                  <h3 className="text-lg font-bold text-gray-900">
                    {editingCatalog ? '✏️ Editar recompensa' : '➕ Nova recompensa'}
                  </h3>
                  <button onClick={() => setShowCatalogForm(false)} className="p-1 hover:bg-gray-100 rounded-lg">
                    <X className="w-5 h-5 text-gray-500" />
                  </button>
                </div>
                <div className="p-5 space-y-4">
                  <div className={`rounded-lg border px-3 py-2 text-xs ${usingOrganizerScope ? 'bg-amber-50 border-amber-200 text-amber-900' : 'bg-blue-50 border-blue-200 text-blue-900'}`}>
                    {usingOrganizerScope
                      ? '🏆 Esta recompensa será do ORGANIZADOR (a tua conta). O jogador verá o teu logo/nome e pedir-te-á o prémio.'
                      : `🏢 Esta recompensa será do CLUBE${clubName ? ` ${clubName}` : ''}. O jogador verá o logo/nome do clube e pedirá o prémio no clube.`}
                  </div>
                  <div>
                    <label className="text-sm font-medium text-gray-700 block mb-1">Título *</label>
                    <input
                      type="text"
                      value={catalogForm.title}
                      onChange={e => setCatalogForm(prev => ({ ...prev, title: e.target.value }))}
                      placeholder="Ex: Café grátis"
                      className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:ring-2 focus:ring-amber-500"
                    />
                  </div>
                  <div>
                    <label className="text-sm font-medium text-gray-700 block mb-1">Descrição</label>
                    <textarea
                      value={catalogForm.description}
                      onChange={e => setCatalogForm(prev => ({ ...prev, description: e.target.value }))}
                      placeholder="Descrição da recompensa..."
                      rows={2}
                      className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:ring-2 focus:ring-amber-500"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="text-sm font-medium text-gray-700 block mb-1">Custo (pontos) *</label>
                      <input
                        type="number"
                        min="1"
                        value={catalogForm.cost_points}
                        onChange={e => setCatalogForm(prev => ({ ...prev, cost_points: parseInt(e.target.value) || 0 }))}
                        className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:ring-2 focus:ring-amber-500"
                      />
                    </div>
                    <div>
                      <label className="text-sm font-medium text-gray-700 block mb-1">Categoria</label>
                      <select
                        value={catalogForm.category}
                        onChange={e => setCatalogForm(prev => ({ ...prev, category: e.target.value }))}
                        className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:ring-2 focus:ring-amber-500"
                      >
                        {Object.entries(CATEGORY_LABELS).map(([key, val]) => (
                          <option key={key} value={key}>{val.emoji} {val.label}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="text-sm font-medium text-gray-700 block mb-1">Stock (vazio = ilimitado)</label>
                      <input
                        type="number"
                        min="0"
                        value={catalogForm.stock}
                        onChange={e => setCatalogForm(prev => ({ ...prev, stock: e.target.value }))}
                        placeholder="Ilimitado"
                        className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:ring-2 focus:ring-amber-500"
                      />
                    </div>
                    <div>
                      <label className="text-sm font-medium text-gray-700 block mb-1">Ordem</label>
                      <input
                        type="number"
                        min="0"
                        value={catalogForm.sort_order}
                        onChange={e => setCatalogForm(prev => ({ ...prev, sort_order: parseInt(e.target.value) || 0 }))}
                        className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:ring-2 focus:ring-amber-500"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="text-sm font-medium text-gray-700 block mb-1">Imagem (opcional) — formato vertical 4:5, como no Marketplace</label>
                    <div className="flex items-start gap-3">
                      {catalogForm.image_url ? (
                        <img
                          src={catalogForm.image_url}
                          alt="Pré-visualização"
                          className="w-20 aspect-[4/5] rounded-lg object-cover border border-gray-100"
                        />
                      ) : (
                        <div className="w-20 aspect-[4/5] rounded-lg bg-gray-50 border border-dashed border-gray-200 flex items-center justify-center">
                          <ImageIcon className="w-6 h-6 text-gray-300" />
                        </div>
                      )}
                      <div className="flex-1 space-y-2">
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => imageInputRef.current?.click()}
                            disabled={uploadingImage}
                            className="inline-flex items-center gap-2 px-3 py-2 bg-gray-100 text-gray-700 rounded-lg text-sm font-medium hover:bg-gray-200 disabled:opacity-50"
                          >
                            <Upload className="w-4 h-4" />
                            {uploadingImage ? 'A carregar…' : 'Carregar ficheiro'}
                          </button>
                          {catalogForm.image_url && (
                            <button
                              type="button"
                              onClick={() => setCatalogForm(prev => ({ ...prev, image_url: '' }))}
                              className="px-3 py-2 text-sm text-red-600 hover:bg-red-50 rounded-lg"
                            >
                              Remover
                            </button>
                          )}
                        </div>
                        <input
                          ref={imageInputRef}
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={handleCatalogImageUpload}
                        />
                        <input
                          type="text"
                          value={catalogForm.image_url}
                          onChange={e => setCatalogForm(prev => ({ ...prev, image_url: e.target.value }))}
                          placeholder="Ou cole um URL https://…"
                          className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:ring-2 focus:ring-amber-500"
                        />
                      </div>
                    </div>
                  </div>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={catalogForm.is_active}
                      onChange={e => setCatalogForm(prev => ({ ...prev, is_active: e.target.checked }))}
                      className="w-4 h-4 text-amber-600 rounded"
                    />
                    <span className="text-sm text-gray-700">Ativo (visível para jogadores)</span>
                  </label>
                </div>
                <div className="p-5 border-t border-gray-100 flex gap-3 justify-end">
                  <button
                    onClick={() => setShowCatalogForm(false)}
                    className="px-4 py-2 bg-gray-100 text-gray-600 rounded-lg text-sm font-medium hover:bg-gray-200"
                  >
                    Cancelar
                  </button>
                  <button
                    onClick={saveCatalogItem}
                    disabled={saving || !catalogForm.title.trim()}
                    className="px-6 py-2 bg-amber-600 text-white rounded-lg text-sm font-semibold hover:bg-amber-700 disabled:opacity-50"
                  >
                    {saving ? 'A guardar...' : editingCatalog ? 'Guardar alterações' : 'Criar recompensa'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Redemptions Tab */}
      {activeTab === 'redemptions' && (
        <div className="space-y-3">
          <p className="text-sm text-gray-500 mb-3">Pedidos de resgate dos jogadores. Aprove ou cancele cada pedido.</p>
          
          {redemptions.length === 0 ? (
            <div className="bg-white rounded-xl border border-gray-200 p-8 text-center">
              <ShoppingBag className="w-12 h-12 text-gray-300 mx-auto mb-4" />
              <h3 className="text-lg font-semibold text-gray-600 mb-2">Sem resgates</h3>
              <p className="text-sm text-gray-400">Quando os jogadores resgatarem recompensas, aparecerão aqui</p>
            </div>
          ) : (
            <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-gray-50 border-b border-gray-100">
                    <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500">Data</th>
                    <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500">Jogador</th>
                    <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500">Recompensa</th>
                    <th className="text-center px-4 py-3 text-xs font-semibold text-gray-500">Pontos</th>
                    <th className="text-center px-4 py-3 text-xs font-semibold text-gray-500">Status</th>
                    <th className="text-center px-4 py-3 text-xs font-semibold text-gray-500">Ações</th>
                  </tr>
                </thead>
                <tbody>
                  {redemptions.map(r => (
                    <tr key={r.id} className="border-b border-gray-50 hover:bg-gray-50">
                      <td className="px-4 py-3 text-xs text-gray-500">
                        {new Date(r.redeemed_at).toLocaleDateString('pt-PT', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                      </td>
                      <td className="px-4 py-3 font-medium text-gray-900">{r.player_name}</td>
                      <td className="px-4 py-3 text-gray-700">{r.item_title}</td>
                      <td className="px-4 py-3 text-center font-bold text-amber-600">{r.points_spent}</td>
                      <td className="px-4 py-3 text-center">
                        <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                          r.status === 'pending' ? 'bg-yellow-100 text-yellow-700' :
                          r.status === 'approved' ? 'bg-blue-100 text-blue-700' :
                          r.status === 'used' ? 'bg-green-100 text-green-700' :
                          'bg-red-100 text-red-700'
                        }`}>
                          {r.status === 'pending' ? '⏳ Pendente' :
                           r.status === 'approved' ? '✓ Aprovado' :
                           r.status === 'used' ? '✅ Utilizado' :
                           '✗ Cancelado'}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-center">
                        {r.status === 'pending' && (
                          <div className="flex items-center justify-center gap-1">
                            <button
                              onClick={() => updateRedemptionStatus(r.id, 'approved')}
                              className="p-1 bg-green-100 text-green-700 rounded hover:bg-green-200"
                              title="Aprovar"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => updateRedemptionStatus(r.id, 'cancelled')}
                              className="p-1 bg-red-100 text-red-700 rounded hover:bg-red-200"
                              title="Cancelar (reembolsar)"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                        {r.status === 'approved' && (
                          <button
                            onClick={() => updateRedemptionStatus(r.id, 'used')}
                            className="px-2 py-1 bg-green-600 text-white rounded text-xs font-medium hover:bg-green-700"
                          >
                            Marcar utilizado
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Leaderboard Tab */}
      {activeTab === 'leaderboard' && (
        <div className="space-y-3">
          <div className="flex items-center gap-3 mb-3">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
              <input
                type="text"
                placeholder="Pesquisar jogador..."
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
                className="w-full pl-10 pr-4 py-2 border border-gray-200 rounded-lg text-sm focus:ring-2 focus:ring-amber-500"
              />
            </div>
          </div>

          {players.length === 0 ? (
            <div className="bg-white rounded-xl border border-gray-200 p-8 text-center">
              <Trophy className="w-12 h-12 text-gray-300 mx-auto mb-4" />
              <h3 className="text-lg font-semibold text-gray-600 mb-2">Sem jogadores ainda</h3>
              <p className="text-sm text-gray-400">Quando os jogadores acumularem pontos, aparecerão aqui</p>
            </div>
          ) : (
            <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-gray-50 border-b border-gray-100">
                    <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500">#</th>
                    <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500">Jogador</th>
                    <th className="text-center px-4 py-3 text-xs font-semibold text-gray-500">Pontos</th>
                    <th className="text-center px-4 py-3 text-xs font-semibold text-gray-500">Tier</th>
                  </tr>
                </thead>
                <tbody>
                  {players
                    .filter(p => !searchTerm || p.player_name.toLowerCase().includes(searchTerm.toLowerCase()))
                    .map((p, idx) => {
                      const tierInfo = TIER_LABELS[p.tier] || TIER_LABELS.silver;
                      return (
                        <tr key={p.player_account_id} className="border-b border-gray-50 hover:bg-gray-50">
                          <td className="px-4 py-3">
                            <span className={`w-6 h-6 rounded-full inline-flex items-center justify-center text-xs font-bold ${
                              idx === 0 ? 'bg-yellow-400 text-white' : idx === 1 ? 'bg-gray-300 text-white' : idx === 2 ? 'bg-amber-600 text-white' : 'bg-gray-100 text-gray-500'
                            }`}>
                              {idx + 1}
                            </span>
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-3">
                              {p.player_avatar ? (
                                <img src={p.player_avatar} alt="" className="w-8 h-8 rounded-full object-cover" />
                              ) : (
                                <div className="w-8 h-8 rounded-full bg-gray-700 flex items-center justify-center text-white text-xs font-bold">
                                  {p.player_name.charAt(0).toUpperCase()}
                                </div>
                              )}
                              <span className="font-medium text-gray-900">{p.player_name}</span>
                            </div>
                          </td>
                          <td className="px-4 py-3 text-center">
                            <span className="font-bold text-amber-600">{p.total_points}</span>
                          </td>
                          <td className="px-4 py-3 text-center">
                            <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${tierInfo.color}`}>
                              {tierInfo.emoji} {tierInfo.label}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
