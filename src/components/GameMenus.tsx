import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  Biohazard,
  Check,
  ChevronLeft,
  ChevronRight,
  Code2,
  Compass,
  Copy,
  Crosshair,
  Dice5,
  Eye,
  Flame,
  Globe,
  Info,
  Layers,
  MapPin,
  Maximize2,
  Minimize2,
  Play,
  Radio,
  RefreshCw,
  RotateCcw,
  Search,
  Shield,
  SlidersHorizontal,
  Smartphone,
  Target,
  UserCheck,
  Users,
  Volume2,
  VolumeX,
  Wrench,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { GUN_GAME_LADDER } from '../game/FpsEngine';
import { MAP_ORDER, MAPS } from '../game/arena';
import {
  BackendProbeResult,
  getMultiplayerServerOverride,
  probeMultiplayerBackend,
  setMultiplayerServerOverride,
} from '../game/multiplayer';
import {
  ChatChannel,
  Difficulty,
  HudSnapshot,
  LobbyAdPerks,
  MapId,
  MatchConfig,
  MatchMode,
  MultiplayerRoomSummary,
  PlayerAccount,
  PokiRewardKind,
  TeamId,
  TouchControlsMode,
  WeaponCategory,
  WeaponId,
} from '../game/types';
import { WEAPON_CATEGORIES, WEAPON_ORDER, WEAPONS } from '../game/weapons';
import { CommsSnapshot } from '../services/commsService';
import { pokiService } from '../services/pokiSdk';
import { LobbyCommsPanel } from './LobbyCommsPanel';
import { ScoreboardModal } from './ScoreboardModal';
import { WeaponArtwork } from './WeaponArtwork';

type LobbyCameraPreset = 'orbit' | 'overview' | 'zone_a' | 'zone_b' | 'zone_c' | 'arsenal';
type LobbyTabId = 'command' | 'arenas' | 'armory' | 'rooms' | 'about';

interface GameMenusProps {
  hud: HudSnapshot;
  config: MatchConfig;
  account: PlayerAccount | null;
  comms: CommsSnapshot;
  commsChannel: 'auto' | 'lounge';
  onChangeCommsChannel: (mode: 'auto' | 'lounge') => void;
  onSendChat: (text: string, channel?: ChatChannel) => void;
  onToggleMic: () => void;
  onSetPttMode: (enabled: boolean) => void;
  onSetPttActive: (active: boolean) => void;
  onToggleDeafen: () => void;
  onToggleMutePeer: (peerId: string) => void;
  onClearUnread: () => void;
  inspecting3D: boolean;
  onToggleInspect3D: () => void;
  onLobbyDrag: (dx: number, dy: number) => void;
  onLobbyZoom: (delta: number) => void;
  onLobbyPreset: (preset: LobbyCameraPreset) => void;
  onOpenAccount: () => void;
  onOpenAndroidApp: () => void;
  isAppInstalled?: boolean;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
  lobbyAdPerks: LobbyAdPerks;
  onClaimLobbyPerk: (perkKey: keyof LobbyAdPerks) => void;
  onWatchInMatchReward: (kind: PokiRewardKind) => void;
  onDoubleMatchStats: () => void;
  endStatsDoubled: boolean;
  adBusy: boolean;
  adStatusMessage: string | null;
  onUpdateConfig: (next: Partial<MatchConfig>) => void;
  onStartMatch: (override?: Partial<MatchConfig>, showCommercialBreak?: boolean) => void;
  onResumeMatch: () => void;
  onReturnToLobby: () => void;
  onOpenRangeArmory?: () => void;
  onTeleportRangeZone?: (zone: 'bay' | 'killhouse' | 'armor' | 'sniper') => void;
}

const SLOT_CONFIGS: Array<{
  idx: 0 | 1 | 2;
  label: string;
  shortLabel: string;
  configKey: 'startingWeapon' | 'startingSecondary' | 'startingHeavy';
}> = [
  { idx: 0, label: 'Slot [1] Primary', shortLabel: 'Primary', configKey: 'startingWeapon' },
  { idx: 1, label: 'Slot [2] Secondary', shortLabel: 'Secondary', configKey: 'startingSecondary' },
  { idx: 2, label: 'Slot [3] Heavy', shortLabel: 'Heavy', configKey: 'startingHeavy' },
];

const MODE_CARDS: Array<{ id: MatchMode; title: string; meta: string; desc: string }> = [
  {
    id: 'tdm',
    title: 'Team Deathmatch',
    meta: 'Squads · 4v4 to 10v10',
    desc: 'Vanguard vs Syndicate tactical squad combat',
  },
  {
    id: 'ffa',
    title: 'Free-For-All',
    meta: 'Solo · Every Operator Hostile',
    desc: 'Every operator is hostile · Distributed spawns',
  },
  {
    id: 'gun_game',
    title: 'Gun Game',
    meta: '18 Tiers · Escalation Ladder',
    desc: 'Each elimination upgrades your weapon tier',
  },
  {
    id: 'zombies',
    title: 'Zombie Survival',
    meta: 'Co-op Horde · Wave Defense',
    desc: 'Hold out against Walkers, Runners & Brutes',
  },
  {
    id: 'gun_range',
    title: 'Gun Range',
    meta: 'Solo Practice · All 50 Weapons',
    desc: 'Explore firing lanes, CQB house, moving targets & armor bay',
  },
];

function formatMatchModeLabel(mode?: MatchMode): string {
  if (mode === 'ffa') return 'Free-For-All';
  if (mode === 'gun_game') return 'Gun Game';
  if (mode === 'zombies') return 'Zombie Survival';
  if (mode === 'gun_range') return 'Gun Range';
  return 'TDM';
}

export const GameMenus: React.FC<GameMenusProps> = ({
  hud,
  config,
  account,
  comms,
  commsChannel,
  onChangeCommsChannel,
  onSendChat,
  onToggleMic,
  onSetPttMode,
  onSetPttActive,
  onToggleDeafen,
  onToggleMutePeer,
  onClearUnread,
  inspecting3D,
  onToggleInspect3D,
  onLobbyDrag,
  onLobbyZoom,
  onLobbyPreset,
  onOpenAccount,
  onOpenAndroidApp,
  isAppInstalled = false,
  isFullscreen = false,
  onToggleFullscreen,
  lobbyAdPerks,
  onClaimLobbyPerk,
  onWatchInMatchReward,
  onDoubleMatchStats,
  endStatsDoubled,
  adBusy,
  adStatusMessage,
  onUpdateConfig,
  onStartMatch,
  onResumeMatch,
  onReturnToLobby,
  onOpenRangeArmory,
  onTeleportRangeZone,
}) => {
  const [lobbyTab, setLobbyTab] = useState<LobbyTabId>('command');
  const [armoryView, setArmoryView] = useState<'loadout' | 'ladder'>('loadout');
  const [mapFilter, setMapFilter] = useState<'all' | 'infantry' | 'combined'>('all');
  const [cameraPreset, setCameraPreset] = useState<LobbyCameraPreset>('orbit');
  const [editingSlot, setEditingSlot] = useState<0 | 1 | 2>(0);
  const [weaponCategory, setWeaponCategory] = useState<WeaponCategory | 'all'>('all');
  const [weaponQuery, setWeaponQuery] = useState('');
  const [rooms, setRooms] = useState<MultiplayerRoomSummary[]>([]);
  const [loadingRooms, setLoadingRooms] = useState(false);
  const [backendProbe, setBackendProbe] = useState<BackendProbeResult | null>(null);
  const [serverUrlInput, setServerUrlInput] = useState(() => getMultiplayerServerOverride());
  const [showServerConfig, setShowServerConfig] = useState(false);
  const [copiedInvite, setCopiedInvite] = useState(false);

  const dragPointerRef = useRef<{ id: number; x: number; y: number } | null>(null);

  const refreshRooms = useCallback(async () => {
    setLoadingRooms(true);
    try {
      const probe = await probeMultiplayerBackend();
      setBackendProbe(probe);
      setRooms(probe.rooms);
    } finally {
      setLoadingRooms(false);
    }
  }, []);

  useEffect(() => {
    if (hud.phase === 'lobby' && (lobbyTab === 'rooms' || config.mode === 'multiplayer')) {
      void refreshRooms();
    }
  }, [hud.phase, lobbyTab, config.mode, refreshRooms]);

  useEffect(() => {
    if (hud.phase !== 'lobby' || lobbyTab !== 'rooms') return;
    const timer = window.setInterval(() => {
      void refreshRooms();
    }, 4500);
    return () => window.clearInterval(timer);
  }, [hud.phase, lobbyTab, refreshRooms]);

  const filteredMaps = useMemo(() => {
    return MAP_ORDER.filter((id) => {
      const m = MAPS[id];
      if (mapFilter === 'infantry') return Boolean(m.infantryOnly);
      if (mapFilter === 'combined') return !m.infantryOnly;
      return true;
    });
  }, [mapFilter]);

  const filteredWeapons = useMemo(() => {
    const q = weaponQuery.trim().toLowerCase();
    return WEAPON_ORDER.filter((id) => {
      const spec = WEAPONS[id];
      if (weaponCategory !== 'all' && spec.category !== weaponCategory) return false;
      if (!q) return true;
      return (
        spec.name.toLowerCase().includes(q) ||
        spec.caliber.toLowerCase().includes(q) ||
        spec.role.toLowerCase().includes(q)
      );
    });
  }, [weaponCategory, weaponQuery]);

  const assignStartingWeapon = (wid: WeaponId) => {
    const target = SLOT_CONFIGS[editingSlot];
    onUpdateConfig({ [target.configKey]: wid });
  };

  const selectMap = (mid: MapId) => {
    const info = MAPS[mid];
    if (info.infantryOnly) {
      onUpdateConfig({ mapId: mid, teamSize: 5 });
    } else {
      onUpdateConfig({ mapId: mid });
    }
    setCameraPreset('orbit');
    onLobbyPreset('orbit');
  };

  const cycleMap = (dir: -1 | 1) => {
    const idx = MAP_ORDER.indexOf(config.mapId);
    const nextIdx = (idx + dir + MAP_ORDER.length) % MAP_ORDER.length;
    selectMap(MAP_ORDER[nextIdx]);
  };

  const handleSelectPreset = (preset: LobbyCameraPreset) => {
    setCameraPreset(preset);
    onLobbyPreset(preset);
  };

  const randomizeLoadout = () => {
    const primaries = WEAPON_ORDER.filter((id) => {
      const c = WEAPONS[id].category;
      return c === 'assault' || c === 'smg' || c === 'lmg' || c === 'sniper' || c === 'shotgun';
    });
    const secondaries = WEAPON_ORDER.filter((id) => WEAPONS[id].category === 'pistol' || WEAPONS[id].category === 'smg');
    const heavies = WEAPON_ORDER.filter((id) => WEAPONS[id].category === 'launcher' || WEAPONS[id].category === 'sniper');
    const pick = (arr: WeaponId[], fallback: WeaponId): WeaponId =>
      arr.length > 0 ? arr[Math.floor(Math.random() * arr.length)] : fallback;
    onUpdateConfig({
      startingWeapon: pick(primaries, 'm4a1'),
      startingSecondary: pick(secondaries, 'deagle50'),
      startingHeavy: pick(heavies, 'fgm148_javelin'),
    });
  };

  const copyRoomInviteLink = () => {
    const rid = (config.roomId || 'alpha-1').trim() || 'alpha-1';
    const serverOverride = getMultiplayerServerOverride();
    const params: Record<string, string> = serverOverride
      ? { room: rid, server: serverOverride }
      : { room: rid };
    void pokiService.getShareableUrl(params).then((url) => {
      void navigator.clipboard?.writeText(url).then(() => {
        setCopiedInvite(true);
        window.setTimeout(() => setCopiedInvite(false), 2200);
      });
    });
  };

  const handleSelectMatchMode = (mode: MatchMode) => {
    onUpdateConfig({
      matchMode: mode,
      playerTeam: mode === 'zombies' || mode === 'gun_range' ? 'blue' : config.playerTeam,
      mode: mode === 'gun_range' ? 'solo' : config.mode,
    });
    if (mode === 'gun_game') {
      setArmoryView('ladder');
    } else if (armoryView === 'ladder') {
      setArmoryView('loadout');
    }
  };

  const handleBackdropPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest('[data-lobby-interactive="true"]')) return;
    dragPointerRef.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleBackdropPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragPointerRef.current || dragPointerRef.current.id !== e.pointerId) return;
    const dx = e.clientX - dragPointerRef.current.x;
    const dy = e.clientY - dragPointerRef.current.y;
    dragPointerRef.current.x = e.clientX;
    dragPointerRef.current.y = e.clientY;
    onLobbyDrag(dx, dy);
  };

  const handleBackdropPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragPointerRef.current?.id === e.pointerId) {
      dragPointerRef.current = null;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    }
  };

  const handleBackdropWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (!target.closest('[data-lobby-interactive="true"]') || inspecting3D) {
      onLobbyZoom(e.deltaY);
    }
  };

  const carriedIds: [WeaponId, WeaponId, WeaponId] = [
    config.startingWeapon,
    config.startingSecondary,
    config.startingHeavy,
  ];
  const showcaseWeapon = WEAPONS[carriedIds[editingSlot]] || WEAPONS.m4a1;
  const activeMap =
    config.matchMode === 'gun_range' ? MAPS.range : MAPS[config.mapId] || MAPS.yard;

  if (hud.phase === 'lobby') {
    if (inspecting3D) {
      return (
        <div
          className="fixed inset-0 z-20 cursor-grab active:cursor-grabbing select-none"
          onPointerDown={handleBackdropPointerDown}
          onPointerMove={handleBackdropPointerMove}
          onPointerUp={handleBackdropPointerUp}
          onPointerCancel={handleBackdropPointerUp}
          onWheel={handleBackdropWheel}
        >
          {/* Top-left Map Readout */}
          <div
            data-lobby-interactive="true"
            className="absolute top-4 left-4 rounded-xl bg-[#080c14]/86 backdrop-blur-md border border-white/10 px-4 py-3 shadow-2xl max-w-sm"
          >
            <div className="flex items-center justify-between gap-4">
              <span className="font-display text-base font-bold text-white flex items-center gap-2">
                <Compass className="w-4 h-4 text-amber-400" />
                {activeMap.name}
              </span>
              <span className="font-mono text-xs text-amber-300 tabular-nums">{activeMap.sizeLabel}</span>
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              Drag anywhere to orbit 3D arena · Scroll wheel to zoom
            </p>
          </div>

          {/* Bottom Interactive Camera Controls Dock */}
          <div
            data-lobby-interactive="true"
            className="absolute bottom-4 left-1/2 -translate-x-1/2 w-[94vw] max-w-4xl rounded-xl bg-[#080c14]/88 backdrop-blur-md border border-white/10 p-3 shadow-2xl flex flex-wrap items-center justify-between gap-2.5"
          >
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'orbit', label: 'Auto Orbit' },
                  { id: 'overview', label: 'Overview' },
                  { id: 'zone_a', label: 'Zone A' },
                  { id: 'zone_b', label: 'Zone B' },
                  { id: 'zone_c', label: 'Zone C' },
                  { id: 'arsenal', label: 'Arsenal' },
                ] as const
              ).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => handleSelectPreset(p.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
                    cameraPreset === p.id
                      ? 'bg-amber-500 border-amber-400 text-slate-950 font-semibold'
                      : 'bg-white/5 border-white/10 text-slate-200 hover:bg-white/10'
                  }`}
                >
                  {p.label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => onLobbyZoom(-220)}
                className="px-2.5 py-1.5 rounded-lg bg-white/5 border border-white/10 hover:bg-white/10 text-slate-200 cursor-pointer"
                aria-label="Zoom In"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onLobbyZoom(220)}
                className="px-2.5 py-1.5 rounded-lg bg-white/5 border border-white/10 hover:bg-white/10 text-slate-200 cursor-pointer"
                aria-label="Zoom Out"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex items-center gap-2 ml-auto">
              <button
                type="button"
                onClick={onToggleInspect3D}
                className="px-4 py-2 rounded-lg bg-white/10 hover:bg-white/15 border border-white/15 text-slate-100 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
              >
                Back to Lobby
              </button>
              <button
                type="button"
                onClick={() => onStartMatch()}
                className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                Deploy
              </button>
            </div>
          </div>
        </div>
      );
    }

    const navTabs: Array<{ id: LobbyTabId; label: string; icon: React.ReactNode }> = [
      { id: 'command', label: 'Command', icon: <Crosshair className="w-3.5 h-3.5" /> },
      { id: 'arenas', label: `Arenas (${MAP_ORDER.length})`, icon: <MapPin className="w-3.5 h-3.5" /> },
      { id: 'armory', label: `Armory (${WEAPON_ORDER.length})`, icon: <Wrench className="w-3.5 h-3.5" /> },
      { id: 'rooms', label: 'Multiplayer', icon: <Globe className="w-3.5 h-3.5" /> },
      { id: 'about', label: 'About', icon: <Info className="w-3.5 h-3.5" /> },
    ];

    const armedPerkCount =
      (lobbyAdPerks.airstrikePack ? 1 : 0) +
      (lobbyAdPerks.juggernaut ? 1 : 0) +
      (lobbyAdPerks.heavyOrdnance ? 1 : 0);

    return (
      <div
        className={`fixed inset-0 z-20 flex flex-col overflow-y-auto touch-pan-y select-none ${
          lobbyTab === 'command'
            ? 'bg-gradient-to-b from-[#070a10]/55 via-transparent to-[#070a10]/65 cursor-grab active:cursor-grabbing'
            : 'bg-[#070a10]/68 backdrop-blur-[2px]'
        }`}
        onPointerDown={handleBackdropPointerDown}
        onPointerMove={handleBackdropPointerMove}
        onPointerUp={handleBackdropPointerUp}
        onPointerCancel={handleBackdropPointerUp}
        onWheel={handleBackdropWheel}
      >
        {/* Clean 3-Zone Top Bar */}
        <header
          data-lobby-interactive="true"
          className="sticky top-0 z-30 flex flex-wrap items-center justify-between gap-4 px-4 py-2.5 sm:px-6 bg-[#080c14]/90 backdrop-blur-md border-b border-white/10"
        >
          {/* Zone 1: Single-line Brand Wordmark */}
          <a
            href="#command"
            onClick={(e) => {
              e.preventDefault();
              setLobbyTab('command');
            }}
            className="font-display text-xl sm:text-2xl font-bold tracking-tight text-white whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 rounded"
          >
            Vanguard Arena
          </a>

          {/* Zone 2: Clean Single-Line Text Nav Links */}
          <nav
            aria-label="Lobby navigation"
            className="flex items-center gap-3 sm:gap-5 overflow-x-auto max-w-full"
          >
            {navTabs.map((t) => {
              const isActive = lobbyTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setLobbyTab(t.id)}
                  className={`flex items-center gap-1.5 py-2 border-b-2 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
                    isActive
                      ? 'border-amber-400 text-white'
                      : 'border-transparent text-slate-400 hover:text-white'
                  }`}
                >
                  <span className={isActive ? 'text-amber-400' : 'text-slate-400'}>{t.icon}</span>
                  <span>{t.label}</span>
                  {t.id === 'rooms' && comms.peers.length > 0 && (
                    <span className="font-mono text-[10px] text-emerald-400 tabular-nums">
                      ({comms.peers.length})
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Operator & Primary CTA */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onOpenAccount}
              className="flex items-center gap-1.5 min-h-[40px] px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
              title="Customize Callsign or Sign In"
            >
              <UserCheck className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span className="font-semibold text-white max-w-[96px] truncate">{config.username}</span>
              {account && !account.isGuest && (
                <span className="text-[11px] font-mono text-emerald-400">· Pro</span>
              )}
            </button>

            <button
              type="button"
              onClick={() => onUpdateConfig({ muted: !config.muted })}
              className="min-w-[40px] min-h-[40px] p-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 transition-colors shrink-0 flex items-center justify-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
              aria-label={config.muted ? 'Unmute Audio' : 'Mute Audio'}
              title={config.muted ? 'Muted (Click to Unmute)' : 'Audio On'}
            >
              {config.muted ? <VolumeX className="w-4 h-4 text-slate-400" /> : <Volume2 className="w-4 h-4" />}
            </button>

            {onToggleFullscreen && (
              <button
                type="button"
                onClick={onToggleFullscreen}
                className="min-w-[40px] min-h-[40px] p-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 transition-colors shrink-0 flex items-center justify-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                aria-label={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
                title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
              >
                {isFullscreen ? <Minimize2 className="w-4 h-4 text-amber-400" /> : <Maximize2 className="w-4 h-4" />}
              </button>
            )}

            <button
              type="button"
              onClick={() => onStartMatch()}
              className="flex items-center gap-1.5 min-h-[40px] px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs sm:text-sm transition-colors whitespace-nowrap shrink-0 shadow-lg cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              <Play className="w-3.5 h-3.5 fill-current shrink-0" />
              {config.matchMode === 'gun_range'
                ? 'Enter Range'
                : config.mode === 'multiplayer'
                ? 'Join Match'
                : 'Play Now'}
            </button>
          </div>
        </header>

        {/* Main Viewport Stage */}
        {lobbyTab === 'command' ? (
          <div className="flex-1 flex flex-col lg:flex-row items-stretch justify-between gap-4 p-3 sm:p-5 pointer-events-none">
            {/* LEFT TACTICAL RAIL: Mode, Arena Camera & Loadout */}
            <aside
              data-lobby-interactive="true"
              className="w-full lg:w-[375px] xl:w-[405px] shrink-0 rounded-xl bg-[#080c14]/84 backdrop-blur-md border border-white/10 shadow-2xl flex flex-col divide-y divide-white/10 pointer-events-auto my-auto lg:my-0 lg:max-h-[calc(100dvh-96px)] lg:overflow-y-auto"
            >
              {/* 1. Combat Mode Selector */}
              <div className="p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-sm font-bold text-white">Combat Mode</h2>
                  <span className="text-xs text-slate-400">
                    {formatMatchModeLabel(config.matchMode)}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {MODE_CARDS.map((mc) => {
                    const active = config.matchMode === mc.id;
                    const isZombieCard = mc.id === 'zombies';
                    const isRangeCard = mc.id === 'gun_range';
                    return (
                      <button
                        key={mc.id}
                        type="button"
                        onClick={() => handleSelectMatchMode(mc.id)}
                        className={`text-left p-2.5 rounded-lg border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
                          isRangeCard ? 'col-span-2' : ''
                        } ${
                          active
                            ? isZombieCard
                              ? 'bg-lime-500/18 border-lime-400 text-white'
                              : isRangeCard
                              ? 'bg-cyan-500/18 border-cyan-400 text-white'
                              : 'bg-amber-500/18 border-amber-400 text-white'
                            : 'bg-white/[0.03] border-white/10 hover:bg-white/[0.07] text-slate-300'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 font-display text-xs sm:text-sm font-bold text-white">
                          {isZombieCard ? (
                            <Biohazard className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-lime-400' : 'text-slate-500'}`} />
                          ) : isRangeCard ? (
                            <Target className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-cyan-400' : 'text-slate-500'}`} />
                          ) : (
                            <Award className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-amber-400' : 'text-slate-500'}`} />
                          )}
                          <span className="truncate">{mc.title}</span>
                          {isRangeCard && (
                            <span className="ml-auto text-[10px] font-mono text-cyan-300 shrink-0">
                              Aim &amp; Test
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-400 mt-0.5 truncate">{mc.meta}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 2. Active Arena & Live 3D Camera */}
              <div className="p-4 space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs text-amber-400 font-medium">
                      {activeMap.infantryOnly ? '5v5 Infantry CQB' : 'Combined Arms'} · {activeMap.sizeLabel}
                    </div>
                    <h2 className="font-display text-lg font-bold text-white truncate">
                      {activeMap.name}
                    </h2>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => cycleMap(-1)}
                      className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 cursor-pointer"
                      aria-label="Previous Arena"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => cycleMap(1)}
                      className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 cursor-pointer"
                      aria-label="Next Arena"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setLobbyTab('arenas')}
                      className="px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-white whitespace-nowrap cursor-pointer"
                    >
                      All (7)
                    </button>
                  </div>
                </div>

                <p className="text-xs text-slate-400 leading-relaxed">{activeMap.description}</p>

                <div className="text-[11px] font-mono text-slate-300 truncate">
                  Zones · {activeMap.zones.map((zn, idx) => `${['A', 'B', 'C'][idx]} ${zn}`).join('  /  ')}
                </div>

                <div className="flex flex-wrap items-center gap-1 pt-0.5">
                  {(
                    [
                      { id: 'orbit', label: 'Orbit' },
                      { id: 'overview', label: 'Overview' },
                      { id: 'zone_a', label: 'Zone A' },
                      { id: 'zone_b', label: 'Zone B' },
                      { id: 'zone_c', label: 'Zone C' },
                      { id: 'arsenal', label: 'Arsenal' },
                    ] as const
                  ).map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => handleSelectPreset(p.id)}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-mono border transition-colors cursor-pointer ${
                        cameraPreset === p.id
                          ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200 font-semibold'
                          : 'bg-white/[0.03] border-white/10 text-slate-400 hover:text-white'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* 3. Equipped 3-Slot Combat Loadout / Gun Game Escalation */}
              <div className="p-4 space-y-2.5 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h2 className="font-display text-sm font-bold text-white flex items-center gap-1.5">
                      {config.matchMode === 'gun_game' ? (
                        <>
                          <Layers className="w-4 h-4 text-amber-400" />
                          Gun Game Ladder (18 Tiers)
                        </>
                      ) : (
                        <>
                          <Wrench className="w-4 h-4 text-cyan-400" />
                          Active Combat Loadout
                        </>
                      )}
                    </h2>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {config.matchMode !== 'gun_game' && (
                      <button
                        type="button"
                        onClick={randomizeLoadout}
                        className="flex items-center gap-1 px-2 py-1 rounded-md bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] font-medium text-amber-300 cursor-pointer"
                        title="Randomize 3-Slot Loadout"
                      >
                        <Dice5 className="w-3.5 h-3.5" />
                        Random
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setArmoryView(config.matchMode === 'gun_game' ? 'ladder' : 'loadout');
                        setLobbyTab('armory');
                      }}
                      className="px-2.5 py-1 rounded-md bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-cyan-300 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {config.matchMode === 'gun_game' ? 'Inspect Tiers' : 'Armory (50)'}
                    </button>
                  </div>
                </div>

                {config.matchMode === 'gun_game' ? (
                  <div className="space-y-2">
                    {[0, 8, 17].map((tierIdx) => {
                      const w = WEAPONS[GUN_GAME_LADDER[tierIdx]];
                      return (
                        <div
                          key={tierIdx}
                          className="flex items-center gap-3 p-2 rounded-lg bg-white/[0.03] border border-white/10"
                        >
                          <div className="w-20 shrink-0">
                            <WeaponArtwork weapon={w} className="w-full h-10" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="text-[11px] font-mono text-amber-400">
                              Tier {tierIdx + 1} · {tierIdx === 0 ? 'Opening' : tierIdx === 17 ? 'Final' : 'Mid'}
                            </div>
                            <div className="font-display text-xs font-bold text-white truncate">{w.name}</div>
                            <div className="text-[11px] font-mono text-slate-400 tabular-nums">
                              DMG {w.damage * w.pellets} · {w.rpm} RPM
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="space-y-2">
                    {SLOT_CONFIGS.map((slot) => {
                      const wid = carriedIds[slot.idx];
                      const w = WEAPONS[wid];
                      const totalDmg = w.damage * w.pellets;
                      const dmgPct = Math.min(100, Math.round((totalDmg / 180) * 100));
                      const rofPct = Math.min(100, Math.round((w.rpm / 1050) * 100));
                      return (
                        <button
                          key={slot.idx}
                          type="button"
                          onClick={() => {
                            setEditingSlot(slot.idx);
                            setArmoryView('loadout');
                            setLobbyTab('armory');
                          }}
                          className="w-full text-left flex items-center gap-3 p-2 rounded-lg bg-white/[0.03] hover:bg-white/[0.08] border border-white/10 hover:border-cyan-400/60 transition-colors cursor-pointer"
                        >
                          <div className="w-20 shrink-0">
                            <WeaponArtwork weapon={w} className="w-full h-10" />
                          </div>
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                              <span className="text-amber-400 font-semibold">{slot.shortLabel} [{slot.idx + 1}]</span>
                              <span className="text-slate-400 tabular-nums">{w.magSize}/{w.reserveMax}</span>
                            </div>
                            <div className="font-display text-xs sm:text-sm font-bold text-white truncate">
                              {w.name}
                            </div>
                            <div className="grid grid-cols-2 gap-2 items-center text-[10px] font-mono text-slate-400 tabular-nums">
                              <div className="flex items-center gap-1.5">
                                <span className="text-amber-300 font-semibold">DMG {totalDmg}</span>
                                <div className="flex-1 h-1 rounded-xs bg-slate-900 overflow-hidden">
                                  <div className="h-full bg-amber-400" style={{ width: `${dmgPct}%` }} />
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5">
                                <span className="text-sky-300">{w.rpm}</span>
                                <div className="flex-1 h-1 rounded-xs bg-slate-900 overflow-hidden">
                                  <div className="h-full bg-sky-400" style={{ width: `${rofPct}%` }} />
                                </div>
                              </div>
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </aside>

            {/* CENTER OPEN 3D BATTLEFIELD STAGE + DOCKED SQUAD COMMS */}
            <div className="hidden lg:flex flex-1 flex-col justify-between items-center py-1 gap-3 pointer-events-none min-w-0">
              {/* Top Mission Briefing & Career Telemetry Strip (Zero Pills) */}
              <div
                data-lobby-interactive="true"
                className="pointer-events-auto flex items-center gap-3 px-4 py-2 rounded-lg bg-[#080c14]/82 backdrop-blur-md border border-white/12 text-xs text-slate-200 shadow-xl"
              >
                <span className="font-display font-bold text-white">
                  {formatMatchModeLabel(config.matchMode)}
                </span>
                <span className="text-slate-600">·</span>
                <span className="text-amber-300 font-medium">{activeMap.name}</span>
                <span className="text-slate-600">·</span>
                <span className="text-slate-400">{activeMap.environment}</span>
                {account && (
                  <>
                    <span className="text-slate-600">·</span>
                    <button
                      type="button"
                      onClick={onOpenAccount}
                      className="font-mono text-slate-300 hover:text-white tabular-nums cursor-pointer"
                      title="View Operator Career & Account"
                    >
                      Career <span className="text-white font-semibold">{account.kills}K</span> /{' '}
                      <span className="text-amber-300 font-semibold">
                        {(account.kills / Math.max(1, account.deaths)).toFixed(2)} K/D
                      </span>
                    </button>
                  </>
                )}
                {comms.connected && (
                  <>
                    <span className="text-slate-600">·</span>
                    <span className="font-mono text-emerald-400 tabular-nums flex items-center gap-1">
                      <Radio className="w-3 h-3" />
                      {comms.peers.length} Online
                    </span>
                  </>
                )}
              </div>

              {/* Center Bottom: Compact 3D Controls + Docked Squad Comms & Voice */}
              <div className="w-full max-w-[600px] flex flex-col items-center gap-2 pointer-events-none">
                <div
                  data-lobby-interactive="true"
                  className="pointer-events-auto flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#080c14]/84 backdrop-blur-md border border-white/10 shadow-xl"
                >
                  <button
                    type="button"
                    onClick={() => cycleMap(-1)}
                    className="min-w-[30px] min-h-[30px] flex items-center justify-center rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 cursor-pointer"
                    aria-label="Previous Arena"
                    title="Previous Arena"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <div className="px-2 text-center min-w-[140px]">
                    <div className="font-display text-xs font-bold text-white truncate">{activeMap.name}</div>
                    <div className="text-[10px] text-slate-400">Drag sky to orbit · Scroll to zoom</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => cycleMap(1)}
                    className="min-w-[30px] min-h-[30px] flex items-center justify-center rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 cursor-pointer"
                    aria-label="Next Arena"
                    title="Next Arena"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                  <div className="w-px h-5 bg-white/10 mx-0.5" />
                  <button
                    type="button"
                    onClick={onToggleInspect3D}
                    className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/50 text-xs font-semibold text-cyan-200 whitespace-nowrap cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    Inspect 3D
                  </button>
                </div>

                <LobbyCommsPanel
                  comms={comms}
                  commsChannel={commsChannel}
                  mpMode={config.mode === 'multiplayer'}
                  roomId={config.roomId}
                  onChangeChannelMode={onChangeCommsChannel}
                  onSendChat={onSendChat}
                  onToggleMic={onToggleMic}
                  onSetPttMode={onSetPttMode}
                  onSetPttActive={onSetPttActive}
                  onToggleDeafen={onToggleDeafen}
                  onToggleMutePeer={onToggleMutePeer}
                  onClearUnread={onClearUnread}
                />
              </div>
            </div>

            {/* RIGHT DEPLOYMENT RAIL: Match Setup, Perks & Deploy */}
            <aside
              data-lobby-interactive="true"
              className="w-full lg:w-[360px] xl:w-[390px] shrink-0 rounded-xl bg-[#080c14]/84 backdrop-blur-md border border-white/10 shadow-2xl flex flex-col justify-between divide-y divide-white/10 overflow-hidden pointer-events-auto my-auto lg:my-0 lg:max-h-[calc(100dvh-96px)] lg:overflow-y-auto"
            >
              {/* 1. Deployment Configuration */}
              <div className="p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-display text-sm font-bold text-white flex items-center gap-1.5">
                    <SlidersHorizontal className="w-4 h-4 text-amber-400" />
                    Deployment Setup
                  </h2>
                  <button
                    type="button"
                    onClick={onOpenAndroidApp}
                    className="flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-500/12 hover:bg-emerald-500/20 border border-emerald-500/40 text-[11px] font-semibold text-emerald-300 whitespace-nowrap shrink-0 cursor-pointer"
                    title="Install on Android or Download Android Studio Project"
                  >
                    <Smartphone className="w-3 h-3 shrink-0" />
                    {isAppInstalled ? 'App Installed' : 'Android App'}
                  </button>
                </div>

                {/* Solo vs Online Multiplayer */}
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => onUpdateConfig({ mode: 'solo' })}
                    className={`py-2 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                      config.mode === 'solo'
                        ? 'bg-amber-500 border-amber-400 text-slate-950'
                        : 'bg-white/[0.03] border-white/10 text-slate-300 hover:bg-white/[0.07]'
                    }`}
                  >
                    {config.matchMode === 'zombies' ? 'Solo Survival' : 'Solo vs AI'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdateConfig({ mode: 'multiplayer' })}
                    className={`py-2 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                      config.mode === 'multiplayer'
                        ? 'bg-sky-500 border-sky-400 text-slate-950'
                        : 'bg-white/[0.03] border-white/10 text-slate-300 hover:bg-white/[0.07]'
                    }`}
                  >
                    {config.matchMode === 'zombies' ? 'Co-op Zombies' : 'Online Multiplayer'}
                  </button>
                </div>

                {config.mode === 'multiplayer' && (
                  <div className="flex items-center gap-1.5 p-2 rounded-lg bg-white/[0.03] border border-white/10">
                    <span className="text-xs text-slate-400 shrink-0">Room:</span>
                    <input
                      type="text"
                      maxLength={20}
                      value={config.roomId}
                      onChange={(e) =>
                        onUpdateConfig({
                          roomId: e.target.value.replace(/[^a-zA-Z0-9_-]/g, ''),
                        })
                      }
                      onBlur={() => {
                        if (!config.roomId.trim()) {
                          onUpdateConfig({ roomId: 'alpha-1' });
                        }
                      }}
                      placeholder="Room ID"
                      className="flex-1 min-w-0 px-2 py-1 rounded bg-[#080c14] border border-white/15 text-xs font-mono text-white"
                    />
                    <button
                      type="button"
                      onClick={copyRoomInviteLink}
                      className="p-1.5 rounded bg-white/5 hover:bg-white/10 border border-white/10 text-sky-300 shrink-0 cursor-pointer"
                      title={copiedInvite ? 'Invite Copied!' : 'Copy Room Invite Link'}
                      aria-label="Copy Room Invite Link"
                    >
                      {copiedInvite ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                    {config.matchMode !== 'zombies' && (
                      <button
                        type="button"
                        onClick={() => onUpdateConfig({ botFill: !config.botFill })}
                        className={`px-2 py-1 rounded text-[11px] font-mono border shrink-0 cursor-pointer ${
                          config.botFill
                            ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-300'
                            : 'bg-white/5 border-white/10 text-slate-400'
                        }`}
                      >
                        {config.botFill ? 'Bots ON' : 'Humans'}
                      </button>
                    )}
                  </div>
                )}

                {config.matchMode === 'gun_range' ? (
                  <div className="rounded-lg bg-cyan-950/35 border border-cyan-500/40 p-3 text-xs space-y-2">
                    <div className="font-display font-bold text-cyan-300 flex items-center gap-1.5">
                      <Target className="w-4 h-4" />
                      Proving Ground Features
                    </div>
                    <ul className="space-y-1 text-slate-300 leading-snug list-disc pl-4">
                      <li>Swap instantly between all 50 weapons (<span className="font-mono text-cyan-300">[I]</span>)</li>
                      <li>25–200m ballistic lanes, pop-up silhouettes &amp; moving rails</li>
                      <li>CQB shoot-house, steel duel tree &amp; breachable walls</li>
                      <li>Parked armor test bay (ricochets &amp; launcher practice)</li>
                      <li>60-second aim drill with personal best tracking (<span className="font-mono text-amber-300">[J]</span>)</li>
                    </ul>
                  </div>
                ) : config.matchMode === 'zombies' ? (
                  <div className="rounded-lg bg-lime-950/30 border border-lime-500/40 p-3 text-xs space-y-1">
                    <div className="font-display font-bold text-lime-300 flex items-center gap-1.5">
                      <Biohazard className="w-3.5 h-3.5" />
                      Outbreak Survival Rules
                    </div>
                    <p className="text-xs text-slate-300 leading-snug">
                      3 Lives · Wave clearing restores +35 HP, ammo &amp; +1 Frag · Armored Brutes drop +30 HP &amp; magazines · Friendly fire OFF in Co-op
                    </p>
                  </div>
                ) : (
                  <>
                    {config.matchMode === 'tdm' && (
                      <div>
                        <div className="text-xs text-slate-400 mb-1.5">Your Faction</div>
                        <div className="grid grid-cols-2 gap-2">
                          {(['blue', 'red'] as TeamId[]).map((tid) => (
                            <button
                              key={tid}
                              type="button"
                              onClick={() => onUpdateConfig({ playerTeam: tid })}
                              className={`py-2 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                                config.playerTeam === tid
                                  ? tid === 'blue'
                                    ? 'bg-blue-600 border-blue-400 text-white'
                                    : 'bg-red-600 border-red-400 text-white'
                                  : 'bg-white/[0.03] border-white/10 text-slate-300 hover:bg-white/[0.07]'
                              }`}
                            >
                              {tid === 'blue' ? 'Vanguard (Blue)' : 'Syndicate (Red)'}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <div className="text-xs text-slate-400 mb-1.5">
                          {config.matchMode === 'tdm' ? 'Squad Size' : 'Combatants'}
                        </div>
                        <div className="grid grid-cols-4 gap-1">
                          {([4, 5, 6, 10] as const).map((sz) => (
                            <button
                              key={sz}
                              type="button"
                              onClick={() => onUpdateConfig({ teamSize: sz })}
                              className={`py-1.5 rounded-md text-xs font-mono border tabular-nums cursor-pointer ${
                                config.teamSize === sz
                                  ? 'bg-blue-600 border-blue-400 text-white font-semibold'
                                  : 'bg-white/[0.03] border-white/10 text-slate-300 hover:bg-white/[0.07]'
                              }`}
                            >
                              {config.matchMode === 'tdm' ? `${sz}v${sz}` : `${sz * 2}`}
                            </button>
                          ))}
                        </div>
                      </div>

                      {config.matchMode !== 'gun_game' && (
                        <div>
                          <div className="text-xs text-slate-400 mb-1.5">Kill Target</div>
                          <div className="grid grid-cols-3 gap-1">
                            {([25, 50, 75] as const).map((lim) => (
                              <button
                                key={lim}
                                type="button"
                                onClick={() => onUpdateConfig({ scoreLimit: lim })}
                                className={`py-1.5 rounded-md text-xs font-mono border tabular-nums cursor-pointer ${
                                  config.scoreLimit === lim
                                    ? 'bg-blue-600 border-blue-400 text-white font-semibold'
                                    : 'bg-white/[0.03] border-white/10 text-slate-300 hover:bg-white/[0.07]'
                                }`}
                              >
                                {lim}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </>
                )}

                <div>
                  <div className="text-xs text-slate-400 mb-1.5">
                    {config.matchMode === 'zombies' ? 'Horde Intensity' : 'Bot Difficulty'}
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(['recruit', 'tactical', 'veteran'] as Difficulty[]).map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => onUpdateConfig({ difficulty: d })}
                        className={`py-1.5 rounded-lg text-xs font-medium capitalize border transition-colors cursor-pointer ${
                          config.difficulty === d
                            ? 'bg-blue-600 border-blue-400 text-white font-semibold'
                            : 'bg-white/[0.03] border-white/10 text-slate-300 hover:bg-white/[0.07]'
                        }`}
                      >
                        {d}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 pt-0.5">
                  <div>
                    <div className="flex justify-between text-xs text-slate-400 mb-1">
                      <span>Sensitivity</span>
                      <span className="font-mono text-slate-200 tabular-nums">
                        {config.sensitivity.toFixed(1)}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.3}
                      max={2.4}
                      step={0.1}
                      value={config.sensitivity}
                      onChange={(e) => onUpdateConfig({ sensitivity: parseFloat(e.target.value) })}
                      className="w-full accent-amber-500 cursor-pointer"
                    />
                  </div>

                  <div>
                    <div className="text-xs text-slate-400 mb-1">Touch Controls</div>
                    <div className="grid grid-cols-3 gap-1">
                      {(['auto', 'on', 'off'] as TouchControlsMode[]).map((tm) => (
                        <button
                          key={tm}
                          type="button"
                          onClick={() => onUpdateConfig({ touchControls: tm })}
                          className={`py-1 rounded-md text-[11px] font-medium uppercase border cursor-pointer ${
                            config.touchControls === tm
                              ? 'bg-cyan-600 border-cyan-400 text-white font-semibold'
                              : 'bg-white/[0.03] border-white/10 text-slate-300'
                          }`}
                        >
                          {tm}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              {/* 2. Optional Tactical Perks */}
              <div className="p-4 space-y-2">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span>Pre-Match Support Perks (Watch Ad)</span>
                  <span className="font-mono tabular-nums text-cyan-300">{armedPerkCount}/2 armed</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-1 xl:grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    disabled={
                      adBusy ||
                      lobbyAdPerks.airstrikePack ||
                      (lobbyAdPerks.juggernaut && lobbyAdPerks.heavyOrdnance)
                    }
                    onClick={() => onClaimLobbyPerk('airstrikePack')}
                    className={`min-h-[40px] flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-55 whitespace-nowrap ${
                      lobbyAdPerks.airstrikePack
                        ? 'bg-emerald-500/18 border-emerald-400 text-emerald-300'
                        : 'bg-white/[0.03] hover:bg-white/[0.08] border-cyan-500/40 text-cyan-300'
                    }`}
                  >
                    <Flame className="w-3.5 h-3.5 shrink-0" />
                    <span>{lobbyAdPerks.airstrikePack ? 'Armed · +2 Strikes' : '+2 Strikes & UAV'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={
                      adBusy ||
                      lobbyAdPerks.juggernaut ||
                      (lobbyAdPerks.airstrikePack && lobbyAdPerks.heavyOrdnance)
                    }
                    onClick={() => onClaimLobbyPerk('juggernaut')}
                    className={`min-h-[40px] flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-55 whitespace-nowrap ${
                      lobbyAdPerks.juggernaut
                        ? 'bg-emerald-500/18 border-emerald-400 text-emerald-300'
                        : 'bg-white/[0.03] hover:bg-white/[0.08] border-cyan-500/40 text-cyan-300'
                    }`}
                  >
                    <Shield className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {lobbyAdPerks.juggernaut
                        ? 'Armed · 150 HP'
                        : config.matchMode === 'zombies'
                        ? '150 HP & +2 Lives'
                        : '150 Over-Armor'}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={
                      adBusy ||
                      lobbyAdPerks.heavyOrdnance ||
                      (lobbyAdPerks.airstrikePack && lobbyAdPerks.juggernaut)
                    }
                    onClick={() => onClaimLobbyPerk('heavyOrdnance')}
                    className={`min-h-[40px] flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-55 whitespace-nowrap ${
                      lobbyAdPerks.heavyOrdnance
                        ? 'bg-emerald-500/18 border-emerald-400 text-emerald-300'
                        : 'bg-white/[0.03] hover:bg-white/[0.08] border-cyan-500/40 text-cyan-300'
                    }`}
                  >
                    <Layers className="w-3.5 h-3.5 shrink-0" />
                    <span>{lobbyAdPerks.heavyOrdnance ? 'Armed · +50%' : 'Belts & Frags'}</span>
                  </button>
                </div>
                {adStatusMessage && (
                  <div className="text-xs font-mono text-cyan-300 bg-[#070b12] border border-cyan-500/30 rounded-lg px-3 py-1.5">
                    {adStatusMessage}
                  </div>
                )}
              </div>

              {/* 3. Primary Deploy Action & Controls */}
              <div className="p-4 space-y-2.5 bg-white/[0.02]">
                <div className="flex items-center gap-2 lg:hidden">
                  <button
                    type="button"
                    onClick={onToggleInspect3D}
                    className="flex-1 flex items-center justify-center gap-1.5 min-h-[40px] px-3 py-2 rounded-lg bg-white/5 hover:bg-white/10 border border-cyan-400/40 text-xs font-semibold text-cyan-200 cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    Inspect 3D Arena
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => onStartMatch()}
                  className={`w-full min-h-[48px] flex items-center justify-center gap-2 px-5 py-3 rounded-lg font-bold text-sm transition-colors shadow-lg cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white ${
                    config.matchMode === 'zombies'
                      ? 'bg-lime-500 hover:bg-lime-400 text-slate-950'
                      : 'bg-amber-500 hover:bg-amber-400 text-slate-950'
                  }`}
                >
                  <Play className="w-4 h-4 fill-current" />
                  {config.mode === 'multiplayer'
                    ? `Join "${config.roomId || 'alpha-1'}" · ${formatMatchModeLabel(config.matchMode)}`
                    : `Deploy · ${formatMatchModeLabel(config.matchMode)} (${activeMap.name})`}
                </button>

                <div className="text-[11px] font-mono text-slate-400 flex flex-wrap justify-between gap-x-2 gap-y-1">
                  <span>WASD Move</span>
                  <span>LMB Fire</span>
                  <span>RMB Scope</span>
                  <span>R Reload</span>
                  <span>E Interact</span>
                  <span>Enter Chat</span>
                  <span>B Talk</span>
                </div>
              </div>
            </aside>

            {/* MOBILE/TABLET SQUAD COMMS CARD (shown when center column is hidden) */}
            <div className="lg:hidden w-full pointer-events-auto">
              <LobbyCommsPanel
                comms={comms}
                commsChannel={commsChannel}
                mpMode={config.mode === 'multiplayer'}
                roomId={config.roomId}
                compact
                onChangeChannelMode={onChangeCommsChannel}
                onSendChat={onSendChat}
                onToggleMic={onToggleMic}
                onSetPttMode={onSetPttMode}
                onSetPttActive={onSetPttActive}
                onToggleDeafen={onToggleDeafen}
                onToggleMutePeer={onToggleMutePeer}
                onClearUnread={onClearUnread}
              />
            </div>
          </div>
        ) : (
          /* SUB-TABS CONTAINER: Arenas, Armory, Multiplayer, About */
          <div className="flex-1 flex items-start justify-center p-3 sm:p-5 pointer-events-none">
            <div
              data-lobby-interactive="true"
              className="my-auto w-full max-w-6xl rounded-xl bg-[#080c14]/90 backdrop-blur-md border border-white/10 shadow-2xl p-4 sm:p-6 pointer-events-auto"
            >
              {lobbyTab === 'arenas' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/10">
                    <div className="flex flex-wrap items-center gap-3">
                      <h2 className="font-display text-xl font-bold text-white">
                        Combat Arenas ({filteredMaps.length})
                      </h2>
                      <div className="flex items-center rounded-lg bg-white/[0.04] border border-white/10 p-1 text-xs">
                        {(
                          [
                            { id: 'all', label: 'All (7)' },
                            { id: 'infantry', label: '5v5 Infantry (3)' },
                            { id: 'combined', label: 'Combined Arms (4)' },
                          ] as const
                        ).map((tab) => (
                          <button
                            key={tab.id}
                            type="button"
                            onClick={() => setMapFilter(tab.id)}
                            className={`px-3 py-1.5 rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                              mapFilter === tab.id
                                ? 'bg-amber-500 text-slate-950 font-semibold'
                                : 'text-slate-300 hover:text-white'
                            }`}
                          >
                            {tab.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs text-slate-400 mr-1">3D Camera:</span>
                      {(
                        [
                          { id: 'orbit', label: 'Orbit' },
                          { id: 'overview', label: 'Overview' },
                          { id: 'zone_a', label: 'Zone A' },
                          { id: 'zone_b', label: 'Zone B' },
                          { id: 'zone_c', label: 'Zone C' },
                          { id: 'arsenal', label: 'Arsenal' },
                        ] as const
                      ).map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => handleSelectPreset(p.id)}
                          className={`px-2.5 py-1.5 rounded-md text-xs font-mono border cursor-pointer ${
                            cameraPreset === p.id
                              ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200 font-semibold'
                              : 'bg-white/[0.03] border-white/10 text-slate-400 hover:text-white'
                          }`}
                        >
                          {p.label}
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={onToggleInspect3D}
                        className="px-3 py-1.5 rounded-md text-xs font-semibold bg-cyan-500/20 border border-cyan-400/60 text-cyan-200 hover:bg-cyan-500/30 whitespace-nowrap cursor-pointer"
                      >
                        Full 3D View
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 max-h-[62vh] overflow-y-auto touch-pan-y pr-1">
                    {filteredMaps.map((mid: MapId) => {
                      const m = MAPS[mid];
                      const selected = config.mapId === mid;
                      return (
                        <button
                          key={mid}
                          type="button"
                          onClick={() => selectMap(mid)}
                          className={`text-left p-4 rounded-xl border transition-colors cursor-pointer ${
                            selected
                              ? 'bg-amber-500/12 border-amber-400 text-white'
                              : 'bg-white/[0.03] border-white/10 hover:bg-white/[0.06] text-slate-200'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 mb-1">
                            <span className="font-display text-base font-bold text-white flex items-center gap-1.5 truncate">
                              <MapPin className={`w-4 h-4 shrink-0 ${selected ? 'text-amber-400' : 'text-slate-400'}`} />
                              <span className="truncate">{m.name}</span>
                            </span>
                            <span className="text-xs font-mono text-slate-300 tabular-nums shrink-0">{m.sizeLabel}</span>
                          </div>
                          <div className="text-xs text-amber-300/90 mb-2 truncate">
                            {m.environment} · {m.infantryOnly ? '5v5 Infantry CQB' : 'Air & Armor Combined Arms'}
                          </div>
                          <div className="text-[11px] font-mono text-slate-400 mb-2 truncate">
                            {m.zones.map((zn, idx) => `${['A', 'B', 'C'][idx]}: ${zn}`).join(' · ')}
                          </div>
                          <p className="text-xs text-slate-300 leading-relaxed">{m.description}</p>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {lobbyTab === 'armory' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/10">
                    <div>
                      <h2 className="font-display text-xl font-bold text-white">
                        Tactical Armory ({WEAPON_ORDER.length} Weapons)
                      </h2>
                      <p className="text-xs text-slate-400">
                        Configure your 3-slot loadout for TDM, FFA &amp; Zombies or inspect all 18 Gun Game tiers
                      </p>
                    </div>

                    <div className="flex items-center rounded-lg bg-white/[0.04] border border-white/10 p-1">
                      <button
                        type="button"
                        onClick={() => setArmoryView('loadout')}
                        className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap cursor-pointer ${
                          armoryView === 'loadout' ? 'bg-cyan-600 text-white font-semibold' : 'text-slate-300'
                        }`}
                      >
                        3-Slot Workshop (50)
                      </button>
                      <button
                        type="button"
                        onClick={() => setArmoryView('ladder')}
                        className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap cursor-pointer ${
                          armoryView === 'ladder' ? 'bg-amber-500 text-slate-950 font-semibold' : 'text-slate-300'
                        }`}
                      >
                        Gun Game Ladder (18)
                      </button>
                    </div>
                  </div>

                  {armoryView === 'ladder' ? (
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 max-h-[58vh] overflow-y-auto touch-pan-y pr-1">
                      {GUN_GAME_LADDER.map((wid, idx) => {
                        const w = WEAPONS[wid];
                        return (
                          <div
                            key={`${idx}-${wid}`}
                            className="p-2.5 rounded-lg bg-white/[0.03] border border-white/10"
                          >
                            <div className="flex items-center justify-between text-[11px] font-mono mb-0.5">
                              <span className="text-amber-400 font-bold">Tier {idx + 1}</span>
                              <span className="text-slate-400 truncate max-w-[90px]">{w.caliber}</span>
                            </div>
                            <div className="font-display text-xs font-bold text-white truncate">{w.name}</div>
                            <div className="my-1.5">
                              <WeaponArtwork weapon={w} className="w-full h-11" />
                            </div>
                            <div className="text-[11px] text-slate-300 font-mono tabular-nums">
                              DMG {w.damage * w.pellets} · {w.rpm} RPM
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                      {/* Left 4 Cols: 3-Slot Selector + Featured Inspection */}
                      <div className="lg:col-span-4 space-y-3">
                        <div className="grid grid-cols-3 lg:grid-cols-1 gap-2">
                          {SLOT_CONFIGS.map((slot) => {
                            const wid = carriedIds[slot.idx];
                            const w = WEAPONS[wid];
                            const isEditing = editingSlot === slot.idx;
                            return (
                              <button
                                key={slot.idx}
                                type="button"
                                onClick={() => setEditingSlot(slot.idx)}
                                className={`text-left p-2.5 rounded-lg border transition-colors cursor-pointer ${
                                  isEditing
                                    ? 'bg-cyan-500/15 border-cyan-400 text-white'
                                    : 'bg-white/[0.03] border-white/10 hover:bg-white/[0.06] text-slate-300'
                                }`}
                              >
                                <div className="flex items-center justify-between text-[11px] font-mono">
                                  <span className="font-bold text-amber-400">{slot.label}</span>
                                  <span className="hidden sm:inline text-slate-400">{w.caliber}</span>
                                </div>
                                <div className="flex items-center justify-between gap-2 mt-1">
                                  <span className="font-display text-xs sm:text-sm font-bold text-white truncate">
                                    {w.name}
                                  </span>
                                  <div className="hidden lg:block w-24 shrink-0">
                                    <WeaponArtwork weapon={w} className="w-full h-8" />
                                  </div>
                                </div>
                              </button>
                            );
                          })}
                        </div>

                        {/* Featured Showcase */}
                        <div className="rounded-xl bg-white/[0.03] border border-white/10 p-3.5 space-y-3">
                          <div className="flex items-center justify-between text-xs font-mono">
                            <span className="text-cyan-300">Editing Slot [{editingSlot + 1}]</span>
                            <span className="text-slate-400">{showcaseWeapon.optic.toUpperCase()} Optic</span>
                          </div>
                          <WeaponArtwork weapon={showcaseWeapon} className="w-full h-24" />
                          <div>
                            <div className="font-display text-base font-bold text-white">
                              {showcaseWeapon.name}
                            </div>
                            <div className="text-xs text-slate-400">
                              {showcaseWeapon.role} · {showcaseWeapon.caliber} · {showcaseWeapon.fireMode}
                            </div>
                          </div>
                          <div className="grid grid-cols-2 gap-2 text-xs font-mono pt-2.5 border-t border-white/10 tabular-nums">
                            <div className="text-slate-300">
                              DMG{' '}
                              <span className="text-amber-300 font-bold">
                                {showcaseWeapon.damage * showcaseWeapon.pellets}
                                {showcaseWeapon.pellets > 1 ? ` (${showcaseWeapon.damage}×${showcaseWeapon.pellets})` : ''}
                              </span>
                            </div>
                            <div className="text-slate-300">
                              HS{' '}
                              <span className="text-rose-300 font-bold">
                                {Math.round(showcaseWeapon.damage * showcaseWeapon.pellets * showcaseWeapon.headshotMult)}
                              </span>
                            </div>
                            <div className="text-slate-300">
                              ROF <span className="text-sky-300 font-bold">{showcaseWeapon.rpm} RPM</span>
                            </div>
                            <div className="text-slate-300">
                              RNG <span className="text-emerald-300 font-bold">{showcaseWeapon.range}m</span>
                            </div>
                            <div className="text-slate-300">
                              VEL <span className="text-white font-bold">{showcaseWeapon.muzzleVelocity} m/s</span>
                            </div>
                            <div className="text-slate-300">
                              MAG <span className="text-white font-bold">{showcaseWeapon.magSize}/{showcaseWeapon.reserveMax}</span>
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* Right 8 Cols: Filters + Weapon Grid */}
                      <div className="lg:col-span-8 flex flex-col gap-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1">
                            {WEAPON_CATEGORIES.map((cat) => (
                              <button
                                key={cat.id}
                                type="button"
                                onClick={() => setWeaponCategory(cat.id)}
                                className={`px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                                  weaponCategory === cat.id
                                    ? 'bg-amber-500 text-slate-950 font-semibold'
                                    : 'bg-white/[0.04] text-slate-300 hover:bg-white/[0.08]'
                                }`}
                              >
                                {cat.label}
                              </button>
                            ))}
                          </div>
                          <div className="relative w-full sm:w-48">
                            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                            <input
                              type="text"
                              value={weaponQuery}
                              onChange={(e) => setWeaponQuery(e.target.value)}
                              placeholder="Search 50 guns..."
                              className="w-full pl-8 pr-2.5 py-1.5 rounded-lg bg-[#080c14] border border-white/15 focus:border-cyan-400 focus:outline-none text-xs text-white"
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-[52vh] overflow-y-auto touch-pan-y pr-1">
                          {filteredWeapons.map((wid: WeaponId) => {
                            const w = WEAPONS[wid];
                            const slotMatch = carriedIds.indexOf(wid);
                            const isTargetSelected = slotMatch === editingSlot;
                            const totalDmg = w.damage * w.pellets;
                            const dmgPct = Math.min(100, Math.round((totalDmg / 220) * 100));
                            const rofPct = Math.min(100, Math.round((w.rpm / 1150) * 100));
                            const rngPct = Math.min(100, Math.round((w.range / 320) * 100));

                            return (
                              <button
                                key={wid}
                                type="button"
                                onClick={() => assignStartingWeapon(wid)}
                                className={`text-left p-2.5 rounded-lg border transition-colors cursor-pointer ${
                                  isTargetSelected
                                    ? 'bg-cyan-500/15 border-cyan-400 text-white'
                                    : slotMatch !== -1
                                    ? 'bg-amber-500/10 border-amber-400/60 text-white'
                                    : 'bg-white/[0.03] border-white/10 hover:bg-white/[0.07] text-slate-200'
                                }`}
                              >
                                <div className="flex items-start justify-between gap-1.5 mb-0.5">
                                  <span className="font-display text-xs font-bold text-white truncate">
                                    {w.name}
                                  </span>
                                  <span className="font-mono text-[11px] text-amber-300 font-semibold tabular-nums shrink-0">
                                    {totalDmg} DMG
                                    {slotMatch !== -1 ? ` · S${slotMatch + 1}` : ''}
                                  </span>
                                </div>
                                <div className="text-[11px] text-slate-400 truncate">
                                  {w.caliber} · {w.fireMode} · {w.magSize}/{w.reserveMax}
                                  {w.guidance !== 'none' ? (w.guidance === 'lock_on' ? ' · LOCK' : ' · GUIDED') : ''}
                                </div>
                                <div className="my-1.5">
                                  <WeaponArtwork weapon={w} className="w-full h-11" />
                                </div>
                                <div className="space-y-1 text-[10px] text-slate-400 tabular-nums">
                                  <div className="flex items-center gap-2">
                                    <span className="w-9 shrink-0">Power</span>
                                    <div className="flex-1 h-1 bg-slate-900 rounded-sm overflow-hidden">
                                      <div className="h-full bg-amber-400" style={{ width: `${dmgPct}%` }} />
                                    </div>
                                    <span className="w-7 text-right font-mono text-slate-300">{totalDmg}</span>
                                  </div>
                                  <div className="flex items-center gap-2">
                                    <span className="w-9 shrink-0">ROF</span>
                                    <div className="flex-1 h-1 bg-slate-900 rounded-sm overflow-hidden">
                                      <div className="h-full bg-sky-400" style={{ width: `${rofPct}%` }} />
                                    </div>
                                    <span className="w-7 text-right font-mono text-slate-300">{w.rpm}</span>
                                  </div>
                                  <div className="flex items-center gap-2">
                                    <span className="w-9 shrink-0">Range</span>
                                    <div className="flex-1 h-1 bg-slate-900 rounded-sm overflow-hidden">
                                      <div className="h-full bg-emerald-400" style={{ width: `${rngPct}%` }} />
                                    </div>
                                    <span className="w-7 text-right font-mono text-slate-300">{w.range}</span>
                                  </div>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {lobbyTab === 'rooms' && (
                <div className="space-y-4">
                  {/* Quick Mode / Map Launchers */}
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                    {[
                      { label: 'Killhouse Zombies', mapId: 'killhouse' as MapId, matchMode: 'zombies' as MatchMode, teamSize: 5 as const, roomId: 'zombies-cqb' },
                      { label: 'Pacific Outbreak', mapId: 'island' as MapId, matchMode: 'zombies' as MatchMode, teamSize: 10 as const, roomId: 'zombies-isle' },
                      { label: '5v5 Killhouse TDM', mapId: 'killhouse' as MapId, matchMode: 'tdm' as MatchMode, teamSize: 5 as const, roomId: 'cqb-5v5' },
                      { label: '5v5 Metro FFA', mapId: 'metro' as MapId, matchMode: 'ffa' as MatchMode, teamSize: 5 as const, roomId: 'metro-ffa' },
                      { label: 'Rooftop Gun Game', mapId: 'rooftop' as MapId, matchMode: 'gun_game' as MatchMode, teamSize: 5 as const, roomId: 'gungame-1' },
                      { label: 'Pacific Combined', mapId: 'island' as MapId, matchMode: 'tdm' as MatchMode, teamSize: 10 as const, roomId: 'pacific-hq' },
                    ].map((preset) => (
                      <button
                        key={preset.roomId}
                        type="button"
                        onClick={() =>
                          onUpdateConfig({
                            mode: 'multiplayer',
                            mapId: preset.mapId,
                            matchMode: preset.matchMode,
                            playerTeam: preset.matchMode === 'zombies' ? 'blue' : config.playerTeam,
                            teamSize: preset.teamSize,
                            roomId: preset.roomId,
                            botFill: true,
                          })
                        }
                        className={`text-left p-2.5 rounded-lg border transition-colors cursor-pointer ${
                          config.mode === 'multiplayer' && config.roomId === preset.roomId
                            ? preset.matchMode === 'zombies'
                              ? 'bg-lime-500/15 border-lime-400 text-white'
                              : 'bg-sky-500/15 border-sky-400 text-white'
                            : 'bg-white/[0.03] border-white/10 hover:bg-white/[0.07] text-slate-200'
                        }`}
                      >
                        <div className="text-xs font-display font-bold truncate">{preset.label}</div>
                        <div className="text-[11px] font-mono text-slate-400 mt-0.5 truncate">
                          {preset.matchMode === 'zombies' ? 'Co-op Horde' : MAPS[preset.mapId].sizeLabel} · {preset.roomId}
                        </div>
                      </button>
                    ))}
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                    {/* Room Config */}
                    <div className="lg:col-span-5 rounded-xl bg-white/[0.03] border border-white/10 p-4 space-y-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <h2 className="font-display text-base font-semibold text-white flex items-center gap-2">
                          <Globe className="w-4 h-4 text-sky-400" />
                          Host or Join Room
                        </h2>
                        <div className="flex items-center gap-2">
                          <span
                            className={`text-xs font-mono tabular-nums ${
                              backendProbe === null
                                ? 'text-slate-400'
                                : backendProbe.backendMode === 'node-ws'
                                ? 'text-emerald-400'
                                : backendProbe.backendMode === 'static-relay'
                                ? 'text-sky-400'
                                : 'text-rose-400'
                            }`}
                          >
                            {backendProbe === null
                              ? 'Connecting...'
                              : backendProbe.backendMode === 'node-ws'
                              ? `Node WS · ${backendProbe.latencyMs ?? 1}ms`
                              : backendProbe.backendMode === 'static-relay'
                              ? `Cloud Relay · ${backendProbe.latencyMs ?? 1}ms`
                              : 'Offline'}
                          </span>
                          <button
                            type="button"
                            onClick={() => setShowServerConfig((v) => !v)}
                            className="px-2 py-0.5 rounded bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] font-mono text-slate-300 cursor-pointer"
                          >
                            Server
                          </button>
                        </div>
                      </div>

                      {(showServerConfig || (backendProbe !== null && backendProbe.backendMode === 'offline')) && (
                        <div className="p-2.5 rounded-lg bg-[#080c14] border border-white/10 space-y-2">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-semibold text-slate-200">Multiplayer Server URL</span>
                            <span className="font-mono text-[11px] text-slate-400 truncate max-w-[170px]">
                              {backendProbe?.endpoint || window.location.origin}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={serverUrlInput}
                              onChange={(e) => setServerUrlInput(e.target.value)}
                              placeholder="Optional Node URL (blank = Auto / Cloud Relay)"
                              className="flex-1 min-w-0 px-2.5 py-1.5 rounded bg-white/[0.04] border border-white/15 focus:border-sky-400 focus:outline-none text-xs font-mono text-white"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                const applied = setMultiplayerServerOverride(serverUrlInput);
                                setServerUrlInput(applied);
                                void refreshRooms();
                              }}
                              className="px-2.5 py-1.5 rounded bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                            >
                              Apply
                            </button>
                            {serverUrlInput && (
                              <button
                                type="button"
                                onClick={() => {
                                  setMultiplayerServerOverride('');
                                  setServerUrlInput('');
                                  void refreshRooms();
                                }}
                                className="px-2 py-1.5 rounded bg-white/10 hover:bg-white/15 text-slate-200 text-xs cursor-pointer"
                              >
                                Auto
                              </button>
                            )}
                          </div>
                          {backendProbe !== null && backendProbe.backendMode === 'offline' && (
                            <p className="text-xs text-amber-300/95 leading-snug">
                              Custom server or cloud relay unreachable. Click <span className="font-semibold text-white">Auto</span> to use built-in Serverless Cloud Relay, or verify your WebSocket URL.
                            </p>
                          )}
                        </div>
                      )}

                      <div className="grid grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-xs text-slate-400 mb-1">Room Code</label>
                          <input
                            type="text"
                            maxLength={20}
                            value={config.roomId}
                            onChange={(e) =>
                              onUpdateConfig({
                                mode: 'multiplayer',
                                roomId: e.target.value.replace(/[^a-zA-Z0-9_-]/g, ''),
                              })
                            }
                            onBlur={() => {
                              if (!config.roomId.trim()) {
                                onUpdateConfig({ roomId: 'alpha-1' });
                              }
                            }}
                            placeholder="alpha-1"
                            className="w-full px-3 py-1.5 rounded-lg bg-[#080c14] border border-white/15 focus:border-sky-400 focus:outline-none text-xs font-mono text-white"
                          />
                        </div>
                        <div>
                          <label className="block text-xs text-slate-400 mb-1">Arena Map</label>
                          <select
                            value={config.mapId}
                            onChange={(e) => {
                              const mid = e.target.value as MapId;
                              onUpdateConfig({
                                mode: 'multiplayer',
                                mapId: mid,
                                teamSize: MAPS[mid]?.infantryOnly ? 5 : config.teamSize,
                              });
                            }}
                            className="w-full px-2.5 py-1.5 rounded-lg bg-[#080c14] border border-white/15 focus:border-sky-400 focus:outline-none text-xs text-white"
                          >
                            {MAP_ORDER.map((mid) => (
                              <option key={mid} value={mid}>
                                {MAPS[mid].name} {MAPS[mid].infantryOnly ? '(5v5 Infantry)' : '(Combined Arms)'}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs text-slate-400 mb-1.5">Game Mode</label>
                        <div className="grid grid-cols-2 gap-1.5">
                          {MODE_CARDS.map((mc) => (
                            <button
                              key={mc.id}
                              type="button"
                              onClick={() =>
                                onUpdateConfig({
                                  matchMode: mc.id,
                                  mode: 'multiplayer',
                                  playerTeam: mc.id === 'zombies' ? 'blue' : config.playerTeam,
                                })
                              }
                              className={`py-2 px-2 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                                config.matchMode === mc.id
                                  ? mc.id === 'zombies'
                                    ? 'bg-lime-500 border-lime-400 text-slate-950'
                                    : 'bg-amber-500 border-amber-400 text-slate-950'
                                  : 'bg-white/[0.03] border-white/10 text-slate-300 hover:bg-white/[0.07]'
                              }`}
                            >
                              {mc.title}
                            </button>
                          ))}
                        </div>
                      </div>

                      {config.matchMode === 'tdm' && (
                        <div>
                          <label className="block text-xs text-slate-400 mb-1.5">Your Faction</label>
                          <div className="grid grid-cols-2 gap-2">
                            {(['blue', 'red'] as TeamId[]).map((tid) => (
                              <button
                                key={tid}
                                type="button"
                                onClick={() => onUpdateConfig({ playerTeam: tid, mode: 'multiplayer' })}
                                className={`py-2 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                                  config.playerTeam === tid
                                    ? tid === 'blue'
                                      ? 'bg-blue-600 border-blue-400 text-white'
                                      : 'bg-red-600 border-red-400 text-white'
                                    : 'bg-white/[0.03] border-white/10 text-slate-300 hover:bg-white/[0.07]'
                                }`}
                              >
                                {tid === 'blue' ? 'Vanguard (Blue)' : 'Syndicate (Red)'}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {config.matchMode !== 'zombies' && (
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => onUpdateConfig({ botFill: true, mode: 'multiplayer' })}
                            className={`py-2 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                              config.botFill
                                ? 'bg-sky-600 border-sky-400 text-white'
                                : 'bg-white/[0.03] border-white/10 text-slate-300'
                            }`}
                          >
                            Bots + Humans ({config.teamSize}v{config.teamSize})
                          </button>
                          <button
                            type="button"
                            onClick={() => onUpdateConfig({ botFill: false, mode: 'multiplayer' })}
                            className={`py-2 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                              !config.botFill
                                ? 'bg-sky-600 border-sky-400 text-white'
                                : 'bg-white/[0.03] border-white/10 text-slate-300'
                            }`}
                          >
                            Humans Only
                          </button>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() =>
                            onStartMatch({
                              mode: 'multiplayer',
                              roomId: (config.roomId || 'alpha-1').trim() || 'alpha-1',
                            })
                          }
                          className={`flex-1 flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg font-bold text-sm transition-colors cursor-pointer ${
                            config.matchMode === 'zombies'
                              ? 'bg-lime-500 hover:bg-lime-400 text-slate-950'
                              : 'bg-amber-500 hover:bg-amber-400 text-slate-950'
                          }`}
                        >
                          <Play className="w-4 h-4 fill-current" />
                          Connect &amp; Join &ldquo;{config.roomId || 'alpha-1'}&rdquo;
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            const rid = (config.roomId || 'alpha-1').trim() || 'alpha-1';
                            const serverOverride = getMultiplayerServerOverride();
                            const params: Record<string, string> = serverOverride
                              ? { room: rid, server: serverOverride }
                              : { room: rid };
                            void pokiService.getShareableUrl(params).then((url) => {
                              void navigator.clipboard?.writeText(url).then(() => {
                                setCopiedInvite(true);
                                window.setTimeout(() => setCopiedInvite(false), 2200);
                              });
                            });
                          }}
                          className="px-3.5 py-2.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/15 text-xs font-semibold text-sky-300 whitespace-nowrap cursor-pointer"
                        >
                          {copiedInvite ? 'Invite Copied!' : 'Copy Invite Link'}
                        </button>
                      </div>
                    </div>

                    {/* Active Rooms List */}
                    <div className="lg:col-span-7 rounded-xl bg-white/[0.03] border border-white/10 p-4 flex flex-col">
                      <div className="flex items-center justify-between mb-3">
                        <h2 className="font-display text-base font-semibold text-white flex items-center gap-2">
                          <Users className="w-4 h-4 text-amber-400" />
                          Active Multiplayer Rooms ({rooms.length})
                        </h2>
                        <button
                          type="button"
                          onClick={() => void refreshRooms()}
                          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-slate-200 cursor-pointer"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${loadingRooms ? 'animate-spin' : ''}`} />
                          Refresh
                        </button>
                      </div>

                      {backendProbe !== null && backendProbe.backendMode === 'offline' ? (
                        <div className="flex-1 flex flex-col items-center justify-center py-8 px-4 text-center border border-dashed border-rose-500/40 bg-rose-950/15 rounded-lg">
                          <Globe className="w-8 h-8 text-rose-400 mb-2" />
                          <div className="text-sm font-semibold text-rose-200">
                            Multiplayer Relay Unreachable
                          </div>
                          <p className="text-xs text-slate-300 mt-1.5 max-w-md leading-relaxed">
                            Could not reach the configured WebSocket endpoint or fallback cloud relay. Check your network connection or click <span className="font-semibold text-white">Auto</span> under <span className="font-semibold text-white">Server</span>.
                          </p>
                        </div>
                      ) : rooms.length === 0 ? (
                        <div className="flex-1 flex flex-col items-center justify-center py-10 text-center border border-dashed border-white/15 rounded-lg">
                          <Globe className="w-8 h-8 text-slate-500 mb-2" />
                          <div className="text-sm font-medium text-slate-200">No active human rooms yet</div>
                          <p className="text-xs text-slate-400 mt-1 max-w-sm">
                            {backendProbe?.backendMode === 'static-relay'
                              ? 'Serverless Cloud Relay is active for static hosting. Pick a preset or enter a Room Code and click Connect — players on any device can join live!'
                              : 'Select a quick preset above (like zombies-cqb or cqb-5v5) and click Connect. Other players see your room live here!'}
                          </p>
                        </div>
                      ) : (
                        <div className="space-y-2 max-h-72 overflow-y-auto">
                          {rooms.map((rm) => (
                            <div
                              key={rm.roomId}
                              className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-lg bg-[#080c14] border border-white/10 hover:border-sky-500/60"
                            >
                              <div>
                                <div className="flex flex-wrap items-center gap-2 text-xs">
                                  <span className="font-mono font-bold text-sm text-white">{rm.roomId}</span>
                                  <span className="text-amber-300 font-medium">
                                    {MAPS[rm.mapId]?.name || rm.mapId}
                                  </span>
                                  <span className="text-slate-500">·</span>
                                  <span className={rm.matchMode === 'zombies' ? 'text-lime-300 font-mono' : 'text-sky-300 font-mono'}>
                                    {formatMatchModeLabel(rm.matchMode)}
                                    {rm.matchMode !== 'zombies' && ` ${rm.teamSize || 5}v${rm.teamSize || 5}`}
                                  </span>
                                  <span className="text-slate-500">·</span>
                                  <span className="font-mono text-slate-400">
                                    {rm.matchMode === 'zombies'
                                      ? 'Co-op Survivors'
                                      : rm.botFill
                                      ? 'Bots + Humans'
                                      : 'Humans Only'}
                                  </span>
                                </div>
                                <div className="text-xs text-slate-400 mt-1 font-mono tabular-nums">
                                  {rm.matchMode === 'zombies'
                                    ? `Wave ${rm.zombieWave || 1} · ${rm.blueScore} Infected Slain`
                                    : rm.matchMode === 'tdm'
                                    ? `Score: ${rm.blueScore} - ${rm.redScore} / ${rm.scoreLimit} · Blue ${rm.blueCount ?? 0} vs Red ${rm.redCount ?? 0}`
                                    : `Target: ${rm.matchMode === 'gun_game' ? '18 Tiers' : `${rm.scoreLimit} Kills`}`}{' '}
                                  · {rm.humanCount}/{rm.maxHumans} Players
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  onStartMatch({
                                    mode: 'multiplayer',
                                    roomId: rm.roomId,
                                    mapId: rm.mapId,
                                    matchMode: rm.matchMode || 'tdm',
                                    playerTeam: rm.matchMode === 'zombies' ? 'blue' : config.playerTeam,
                                    teamSize: ([4, 5, 6, 10].includes(rm.teamSize)
                                      ? rm.teamSize
                                      : 5) as 4 | 5 | 6 | 10,
                                    scoreLimit: rm.scoreLimit,
                                    botFill: rm.botFill,
                                  });
                                }}
                                className="px-4 py-1.5 rounded-md bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold cursor-pointer"
                              >
                                Join Room
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Live Squad Voice & Chat inside Multiplayer Browser */}
                  <LobbyCommsPanel
                    comms={comms}
                    commsChannel={commsChannel}
                    mpMode={config.mode === 'multiplayer'}
                    roomId={config.roomId}
                    onChangeChannelMode={onChangeCommsChannel}
                    onSendChat={onSendChat}
                    onToggleMic={onToggleMic}
                    onSetPttMode={onSetPttMode}
                    onSetPttActive={onSetPttActive}
                    onToggleDeafen={onToggleDeafen}
                    onToggleMutePeer={onToggleMutePeer}
                    onClearUnread={onClearUnread}
                  />
                </div>
              )}

              {lobbyTab === 'about' && (
                <div className="space-y-4">
                  <div className="rounded-xl bg-white/[0.03] border border-white/10 p-5">
                    <div className="flex items-center gap-2 text-amber-400 text-xs font-medium mb-2">
                      <Code2 className="w-4 h-4" />
                      Development Team
                    </div>
                    <h2 className="font-display text-xl font-bold text-white mb-1">
                      Created by VictorTheGreat &amp; Williamson22
                    </h2>
                    <p className="text-sm text-slate-300 leading-relaxed">
                      Vanguard Arena is developed by <span className="text-white font-semibold">VictorTheGreat</span> and{' '}
                      <span className="text-white font-semibold">Williamson22</span> as a browser-based 3D tactical shooter featuring Team Deathmatch, Free-For-All, 18-Tier Gun Game, Zombie Outbreak Survival, 5v5 infantry CQB maps, combined-arms battlefields, 50 firearms, and real-time multiplayer.
                    </p>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-4 pt-4 border-t border-white/10">
                      <div>
                        <div className="font-display text-base font-bold text-white">VictorTheGreat</div>
                        <div className="text-xs text-amber-400 mt-0.5">Developer</div>
                      </div>
                      <div>
                        <div className="font-display text-base font-bold text-white">Williamson22</div>
                        <div className="text-xs text-amber-400 mt-0.5">Developer</div>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="rounded-xl bg-white/[0.03] border border-white/10 p-5">
                      <h3 className="font-display text-sm font-semibold text-white mb-2 flex items-center gap-1.5">
                        <Flame className="w-4 h-4 text-lime-400" />
                        4 Combat Modes &amp; Zombie Horde Survival
                      </h3>
                      <ul className="text-xs text-slate-300 space-y-1.5 leading-relaxed">
                        <li>Zombie Survival: Escalating waves of Walkers, Feral Runners &amp; Armored Brutes with outbreak twilight &amp; co-op MP support</li>
                        <li>Team Deathmatch, Free-For-All, and 18-Tier Gun Game Escalation</li>
                        <li>3 tight 5v5 Infantry Arenas (Cargo Killhouse, Subway Concourse, Skyline Helideck)</li>
                        <li>4 Combined-Arms Arenas (Industrial Yard, Desert Outpost, Cryo Bunker, Pacific Archipelago)</li>
                      </ul>
                    </div>

                    <div className="rounded-xl bg-white/[0.03] border border-white/10 p-5 flex flex-col justify-between gap-4">
                      <div>
                        <h3 className="font-display text-sm font-semibold text-white mb-2">
                          50 Weapons &amp; Interactive 3D Preview
                        </h3>
                        <p className="text-xs text-slate-300 leading-relaxed">
                          Orbit any arena live behind the Command Lobby or click Inspect 3D to fly directly to Zones A, B, C, and the base Arsenal. Customize all 3 slots in Armory or jump directly into Co-op Multiplayer rooms.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-3">
                        <button
                          type="button"
                          onClick={onOpenAndroidApp}
                          className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/45 text-emerald-300 text-xs font-semibold transition-colors cursor-pointer"
                        >
                          <Smartphone className="w-3.5 h-3.5" />
                          Get Android App
                        </button>
                        <button
                          type="button"
                          onClick={() => setLobbyTab('command')}
                          className="px-4 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-slate-200 text-xs font-medium transition-colors cursor-pointer"
                        >
                          Back to Command
                        </button>
                        <button
                          type="button"
                          onClick={() => onStartMatch()}
                          className="flex items-center gap-2 px-5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs transition-colors cursor-pointer"
                        >
                          <Play className="w-3.5 h-3.5 fill-current" />
                          Deploy to Match
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    );
  }

  if (hud.phase === 'paused') {
    return (
      <div className="fixed inset-0 z-20 flex items-start justify-center p-3 sm:p-6 bg-[#070a10]/78 overflow-y-auto touch-pan-y">
        <div className="my-auto w-full max-w-4xl rounded-xl bg-[#0d121c]/95 border border-slate-700/80 p-4 sm:p-6 shadow-2xl">
          <div className="flex flex-wrap items-center justify-between gap-4 pb-4 mb-5 border-b border-slate-800">
            <div>
              <h2 className="font-display text-2xl font-bold text-white">Match Paused</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                {formatMatchModeLabel(hud.matchMode)}
                {hud.matchMode === 'zombies' && hud.zombies ? ` · Wave ${hud.zombies.wave}` : ''} · Adjust sensitivity or resume combat
              </p>
              {hud.mode === 'multiplayer' && hud.mpStatus === 'unavailable' && (
                <div className="mt-2 px-3 py-1.5 rounded-md bg-rose-500/15 border border-rose-500/40 text-[11px] text-rose-200">
                  Multiplayer WebSocket server is unreachable. Return to Lobby to set a custom WS Server URL or switch to Solo.
                </div>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => onUpdateConfig({ muted: !config.muted })}
                className="flex items-center gap-2 px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium transition-colors cursor-pointer"
              >
                {config.muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                {config.muted ? 'Muted' : 'Audio On'}
              </button>
              <button
                type="button"
                onClick={onReturnToLobby}
                className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium transition-colors cursor-pointer"
              >
                Exit to Lobby
              </button>
              <button
                type="button"
                onClick={onResumeMatch}
                className="flex items-center gap-2 px-5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm transition-colors cursor-pointer"
              >
                <Crosshair className="w-4 h-4" />
                Resume Match
              </button>
            </div>
          </div>

          <div className="mb-6 flex flex-wrap items-end gap-6">
            <div className="w-full max-w-xs">
              <div className="flex justify-between text-xs text-slate-400 mb-1">
                <span>Aim Sensitivity</span>
                <span className="font-mono text-slate-200 tabular-nums">
                  {config.sensitivity.toFixed(1)}
                </span>
              </div>
              <input
                type="range"
                min={0.3}
                max={2.4}
                step={0.1}
                value={config.sensitivity}
                onChange={(e) => onUpdateConfig({ sensitivity: parseFloat(e.target.value) })}
                className="w-full accent-amber-500 cursor-pointer"
              />
            </div>

            <div className="w-full max-w-xs">
              <div className="text-xs text-slate-400 mb-1.5">Touch Controls</div>
              <div className="grid grid-cols-3 gap-2">
                {(['auto', 'on', 'off'] as TouchControlsMode[]).map((tm) => (
                  <button
                    key={tm}
                    type="button"
                    onClick={() => onUpdateConfig({ touchControls: tm })}
                    className={`py-1.5 rounded-md text-xs font-medium uppercase border transition-colors cursor-pointer ${
                      config.touchControls === tm
                        ? 'bg-cyan-600 border-cyan-400 text-white'
                        : 'bg-[#121824] border-slate-800 text-slate-300 hover:border-slate-600'
                    }`}
                  >
                    {tm}
                  </button>
                ))}
              </div>
            </div>

            <div className="w-full max-w-md space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Tactical Support Drops (Watch Ad)</span>
                <span className="font-mono tabular-nums text-cyan-300">
                  {Math.max(0, hud.adPerks.inMatchDropsMax - hud.adPerks.inMatchDropsUsed)}/
                  {hud.adPerks.inMatchDropsMax} left
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <button
                  type="button"
                  disabled={adBusy || hud.adPerks.inMatchDropsUsed >= hud.adPerks.inMatchDropsMax}
                  onClick={() => onWatchInMatchReward('airstrike_pack')}
                  className="min-h-[42px] py-2 px-2.5 rounded-md bg-cyan-600/20 hover:bg-cyan-600/35 border border-cyan-400/60 text-cyan-200 text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {adBusy ? 'Loading Ad...' : '+2 Strikes & UAV'}
                </button>
                <button
                  type="button"
                  disabled={adBusy || hud.adPerks.inMatchDropsUsed >= hud.adPerks.inMatchDropsMax}
                  onClick={() => onWatchInMatchReward('medevac_supply')}
                  className="min-h-[42px] py-2 px-2.5 rounded-md bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-400/60 text-emerald-200 text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {hud.matchMode === 'zombies' ? '150 HP & +1 Life' : '150 HP & Ammo'}
                </button>
                <button
                  type="button"
                  disabled={adBusy || hud.adPerks.inMatchDropsUsed >= hud.adPerks.inMatchDropsMax}
                  onClick={() => onWatchInMatchReward('heavy_ordnance')}
                  className="min-h-[42px] py-2 px-2.5 rounded-md bg-amber-600/20 hover:bg-amber-600/35 border border-amber-400/60 text-amber-200 text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  +2 Belts &amp; Frags
                </button>
              </div>
              {hud.matchMode === 'zombies' &&
                hud.zombies &&
                hud.zombies.livesLeft < hud.zombies.maxLives &&
                hud.adPerks.revivesUsed < hud.adPerks.revivesMax && (
                  <button
                    type="button"
                    disabled={adBusy}
                    onClick={() => onWatchInMatchReward('revive_lives')}
                    className="w-full min-h-[42px] py-2 px-3 rounded-md bg-lime-500/20 hover:bg-lime-500/30 border border-lime-400/60 text-lime-200 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {adBusy
                      ? 'Loading Ad...'
                      : `Watch Ad · Medevac +2 Zombie Lives & +1 Strike (${
                          hud.adPerks.revivesMax - hud.adPerks.revivesUsed
                        } left)`}
                  </button>
                )}
              {adStatusMessage && (
                <div className="text-[11px] font-mono text-cyan-300 mt-1">{adStatusMessage}</div>
              )}
            </div>
          </div>

          {hud.matchMode === 'gun_range' ? (
            <div className="rounded-lg bg-[#121824] border border-cyan-500/35 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-display text-sm font-bold text-cyan-300 flex items-center gap-1.5">
                  <Target className="w-4 h-4" />
                  Gun Range Quick Controls
                </div>
                {hud.rangeHud && (
                  <span className="font-mono text-xs text-slate-300 tabular-nums">
                    {hud.rangeHud.hits} Hits · {hud.rangeHud.accuracyPct}% Acc · Best Drill {hud.rangeHud.drillBestScore}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onResumeMatch();
                    onOpenRangeArmory?.();
                  }}
                  className="px-3.5 py-2 rounded-lg bg-cyan-600/25 hover:bg-cyan-600/35 border border-cyan-400/60 text-cyan-200 text-xs font-semibold cursor-pointer"
                >
                  Switch Weapon (50 Guns)
                </button>
                {(['bay', 'killhouse', 'armor', 'sniper'] as const).map((z) => (
                  <button
                    key={z}
                    type="button"
                    onClick={() => onTeleportRangeZone?.(z)}
                    className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-medium cursor-pointer"
                  >
                    {z === 'bay'
                      ? 'Firing Line'
                      : z === 'killhouse'
                      ? 'CQB House'
                      : z === 'armor'
                      ? 'Armor Bay'
                      : '150m Sniper Lane'}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <ScoreboardModal
              entries={hud.scoreboard}
              blueScore={hud.blueScore}
              redScore={hud.redScore}
              scoreLimit={hud.scoreLimit}
              matchMode={hud.matchMode}
              zombieWave={hud.zombies?.wave}
            />
          )}
        </div>
      </div>
    );
  }

  if (hud.phase === 'ended') {
    const isZombies = hud.matchMode === 'zombies';
    const isFfa = hud.matchMode === 'ffa' || hud.matchMode === 'gun_game';
    const blueWon = hud.winner === 'blue';
    const isDraw = !isFfa && !isZombies && hud.winner === 'draw';
    const playerWon = isZombies
      ? hud.winner === 'blue'
      : isFfa
      ? hud.winnerName === hud.playerUsername
      : hud.winner === hud.playerTeam;
    const myRow = hud.scoreboard.find((e) => e.isPlayer);
    const myKd = myRow
      ? (myRow.kills / Math.max(1, myRow.deaths)).toFixed(2)
      : '0.00';
    return (
      <div className="fixed inset-0 z-20 flex items-start justify-center p-3 sm:p-6 bg-[#070a10]/80 overflow-y-auto touch-pan-y">
        <div className="my-auto w-full max-w-4xl space-y-5">
          <div className="rounded-xl bg-[#0d121c]/95 border border-slate-700/80 p-6 shadow-2xl flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <div
                className={`w-12 h-12 rounded-lg flex items-center justify-center ${
                  isZombies
                    ? playerWon
                      ? 'bg-lime-500/20 text-lime-400 border border-lime-500/40'
                      : 'bg-red-600/25 text-red-400 border border-red-500/40'
                    : isFfa
                    ? playerWon
                      ? 'bg-emerald-600/25 text-emerald-400 border border-emerald-500/40'
                      : 'bg-amber-500/20 text-amber-400 border border-amber-500/40'
                    : blueWon
                    ? 'bg-blue-600/25 text-blue-400 border border-blue-500/40'
                    : isDraw
                    ? 'bg-amber-500/20 text-amber-400 border border-amber-500/40'
                    : 'bg-red-600/25 text-red-400 border border-red-500/40'
                }`}
              >
                {isZombies ? <Biohazard className="w-6 h-6" /> : <Shield className="w-6 h-6" />}
              </div>
              <div>
                <h2 className="font-display text-3xl font-bold text-white">
                  {isZombies
                    ? playerWon
                      ? 'Outbreak Repelled'
                      : 'Overrun by the Horde'
                    : isFfa
                    ? `${hud.winnerName || hud.scoreboard[0]?.name || 'Champion'} Victory`
                    : blueWon
                    ? 'Vanguard Victory'
                    : isDraw
                    ? 'Match Draw'
                    : 'Syndicate Victory'}
                </h2>
                <p className="text-sm text-slate-400 mt-0.5 font-mono tabular-nums">
                  {isZombies ? (
                    <>
                      Reached Wave {hud.zombies?.wave ?? 1} · {hud.blueScore} Infected Slain
                    </>
                  ) : isFfa ? (
                    <>
                      {hud.matchMode === 'gun_game'
                        ? 'Gun Game Escalation Champion'
                        : `Free-For-All Top Eliminator (${hud.scoreboard[0]?.kills ?? 0} Kills)`}
                      <span className={`ml-2 ${playerWon ? 'text-emerald-400' : 'text-red-400'}`}>
                        ({playerWon ? '1st Place' : 'Defeat'})
                      </span>
                    </>
                  ) : (
                    <>
                      Final Score: Vanguard {hud.blueScore} — {hud.redScore} Syndicate
                      {!isDraw && (
                        <span className={`ml-2 ${playerWon ? 'text-emerald-400' : 'text-red-400'}`}>
                          ({playerWon ? 'Victory' : 'Defeat'})
                        </span>
                      )}
                    </>
                  )}
                </p>
                {myRow && (
                  <p className="text-xs font-mono text-slate-300 mt-1.5 tabular-nums">
                    Kills <span className="text-white font-semibold">{myRow.kills}</span>
                    {' · '}Deaths <span className="text-white font-semibold">{myRow.deaths}</span>
                    {' · '}K/D <span className="text-amber-300 font-semibold">{myKd}</span>
                    {' · '}Best Streak <span className="text-emerald-300 font-semibold">{hud.killStreak.best}</span>
                  </p>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {isZombies &&
                !playerWon &&
                hud.adPerks.revivesUsed < hud.adPerks.revivesMax && (
                  <button
                    type="button"
                    disabled={adBusy}
                    onClick={() => onWatchInMatchReward('revive_lives')}
                    className="min-h-[44px] flex items-center gap-2 px-4 py-2.5 rounded-lg bg-lime-500 hover:bg-lime-400 text-slate-950 font-bold text-sm transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0"
                  >
                    <Biohazard className="w-4 h-4 shrink-0" />
                    {adBusy
                      ? 'Loading Ad...'
                      : `Watch Ad · Revive Wave ${hud.zombies?.wave ?? 1} (+2 Lives)`}
                  </button>
                )}
              <button
                type="button"
                disabled={adBusy || endStatsDoubled}
                onClick={onDoubleMatchStats}
                className={`min-h-[44px] flex items-center gap-2 px-4 py-2.5 rounded-lg border text-sm font-semibold transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0 ${
                  endStatsDoubled
                    ? 'bg-emerald-500/15 border-emerald-400 text-emerald-300'
                    : 'bg-cyan-600/20 hover:bg-cyan-600/35 border-cyan-400/60 text-cyan-200'
                }`}
              >
                <Award className="w-4 h-4 shrink-0" />
                {endStatsDoubled ? '2× Kills Claimed' : 'Watch Ad · 2× Career Kills'}
              </button>
              <button
                type="button"
                onClick={onReturnToLobby}
                className="min-h-[44px] px-4 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                Return to Lobby
              </button>
              <button
                type="button"
                disabled={adBusy}
                onClick={() => onStartMatch(undefined, true)}
                className="min-h-[44px] flex items-center gap-2 px-5 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-4 h-4 shrink-0" />
                {adBusy ? 'Loading Ad...' : 'Play Again'}
              </button>
            </div>
            {adStatusMessage && (
              <div className="w-full text-xs font-mono text-cyan-300 bg-[#080c14] border border-cyan-500/30 rounded px-3 py-2">
                {adStatusMessage}
              </div>
            )}
          </div>

          <ScoreboardModal
            entries={hud.scoreboard}
            blueScore={hud.blueScore}
            redScore={hud.redScore}
            scoreLimit={hud.scoreLimit}
            matchMode={hud.matchMode}
            zombieWave={hud.zombies?.wave}
          />
        </div>
      </div>
    );
  }

  return null;
};
