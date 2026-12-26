/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { AccountModal } from './components/AccountModal';
import { AndroidInstallModal, OfflineIndicator } from './components/AndroidInstallModal';
import { ArsenalModal } from './components/ArsenalModal';
import { GameMenus } from './components/GameMenus';
import { MobileControls } from './components/MobileControls';
import { TacticalHud } from './components/TacticalHud';
import { FpsEngine } from './game/FpsEngine';
import { MAPS } from './game/arena';
import { getApiBaseUrl, getMultiplayerServerOverride, MultiplayerClient } from './game/multiplayer';
import {
  ChatChannel,
  HudSnapshot,
  LobbyAdPerks,
  MatchConfig,
  PlayerAccount,
  PokiRewardKind,
  WeaponId,
} from './game/types';
import { WEAPONS } from './game/weapons';
import { useOnlineStatus, usePWAInstall } from './hooks/usePWAInstall';
import { CommsService, CommsSnapshot } from './services/commsService';
import { pokiService } from './services/pokiSdk';

const CONFIG_STORAGE_KEY = 'vanguard_arena_config_v3';
const ACCOUNT_STORAGE_KEY = 'vanguard_arena_account_v1';

const DEFAULT_CONFIG: MatchConfig = {
  mapId: 'yard',
  matchMode: 'tdm',
  teamSize: 10,
  scoreLimit: 50,
  difficulty: 'tactical',
  startingWeapon: 'm4a1',
  startingSecondary: 'deagle50',
  startingHeavy: 'fgm148_javelin',
  sensitivity: 1.0,
  muted: false,
  username: 'Vanguard-1',
  playerTeam: 'blue',
  mode: 'solo',
  roomId: 'alpha-1',
  botFill: true,
  touchControls: 'auto',
};

function loadInitialConfig(): MatchConfig {
  try {
    const raw =
      localStorage.getItem(CONFIG_STORAGE_KEY) ||
      localStorage.getItem('vanguard_arena_config_v2');
    if (!raw) return DEFAULT_CONFIG;
    const parsed = JSON.parse(raw) as Partial<MatchConfig>;
    const merged: MatchConfig = { ...DEFAULT_CONFIG, ...parsed };
    if (!WEAPONS[merged.startingWeapon]) merged.startingWeapon = 'm4a1';
    if (!WEAPONS[merged.startingSecondary]) merged.startingSecondary = 'deagle50';
    if (!WEAPONS[merged.startingHeavy]) merged.startingHeavy = 'fgm148_javelin';
    if (!MAPS[merged.mapId]) merged.mapId = 'yard';
    if (
      merged.matchMode !== 'tdm' &&
      merged.matchMode !== 'ffa' &&
      merged.matchMode !== 'gun_game' &&
      merged.matchMode !== 'zombies' &&
      merged.matchMode !== 'gun_range'
    ) {
      merged.matchMode = 'tdm';
    }
    if (
      merged.teamSize !== 4 &&
      merged.teamSize !== 5 &&
      merged.teamSize !== 6 &&
      merged.teamSize !== 10
    ) {
      merged.teamSize = 10;
    }
    if (merged.scoreLimit !== 25 && merged.scoreLimit !== 50 && merged.scoreLimit !== 75) {
      merged.scoreLimit = 50;
    }
    if (merged.playerTeam !== 'blue' && merged.playerTeam !== 'red') {
      merged.playerTeam = 'blue';
    }
    if (merged.mode !== 'solo' && merged.mode !== 'multiplayer') {
      merged.mode = 'solo';
    }
    if (!merged.roomId || typeof merged.roomId !== 'string') {
      merged.roomId = 'alpha-1';
    }
    if (!merged.username || typeof merged.username !== 'string') {
      merged.username = 'Vanguard-1';
    }
    if (merged.touchControls !== 'auto' && merged.touchControls !== 'on' && merged.touchControls !== 'off') {
      merged.touchControls = 'auto';
    }
    getMultiplayerServerOverride();
    const urlRoom = pokiService.getRoomParam();
    if (urlRoom && urlRoom.trim()) {
      merged.mode = 'multiplayer';
      merged.roomId = urlRoom.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16) || 'alpha-1';
    }
    return merged;
  } catch {
    return DEFAULT_CONFIG;
  }
}

function loadInitialAccount(): PlayerAccount | null {
  try {
    const raw = localStorage.getItem(ACCOUNT_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as PlayerAccount;
  } catch {
    return null;
  }
}

export default function App() {
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<FpsEngine | null>(null);
  const mpClientRef = useRef<MultiplayerClient | null>(null);
  const commsServiceRef = useRef<CommsService | null>(null);

  if (!mpClientRef.current) {
    mpClientRef.current = new MultiplayerClient();
  }
  if (!commsServiceRef.current) {
    commsServiceRef.current = new CommsService(mpClientRef.current);
  }

  const [config, setConfig] = useState<MatchConfig>(loadInitialConfig);
  const configRef = useRef<MatchConfig>(config);
  configRef.current = config;

  const [commsSnapshot, setCommsSnapshot] = useState<CommsSnapshot>(() =>
    commsServiceRef.current!.getSnapshot()
  );
  const [commsChannelMode, setCommsChannelMode] = useState<'auto' | 'lounge'>('auto');

  const [account, setAccount] = useState<PlayerAccount | null>(() => {
    const existing = loadInitialAccount();
    if (existing) return existing;
    const guest: PlayerAccount = {
      id: 'guest-local',
      username: loadInitialConfig().username,
      isGuest: true,
      kills: 0,
      deaths: 0,
      matches: 0,
    };
    try {
      localStorage.setItem(ACCOUNT_STORAGE_KEY, JSON.stringify(guest));
    } catch {
      // Ignore storage quota errors
    }
    return guest;
  });
  const [showAccountModal, setShowAccountModal] = useState<boolean>(false);
  const [showAndroidModal, setShowAndroidModal] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(() =>
    typeof document !== 'undefined' ? Boolean(document.fullscreenElement) : false
  );

  const { isInstallable, isInstalled, promptInstall } = usePWAInstall();
  const isOnline = useOnlineStatus();

  const [hud, setHud] = useState<HudSnapshot | null>(null);
  const [showScoreboard, setShowScoreboard] = useState(false);
  const [inspecting3D, setInspecting3D] = useState(false);
  const [initError, setInitError] = useState<string | null>(null);
  const [lobbyAdPerks, setLobbyAdPerks] = useState<LobbyAdPerks>({
    airstrikePack: false,
    juggernaut: false,
    heavyOrdnance: false,
  });
  const [endStatsDoubled, setEndStatsDoubled] = useState(false);
  const [adBusy, setAdBusy] = useState(false);
  const [adStatusMessage, setAdStatusMessage] = useState<string | null>(null);
  const statsSubmittedForMatchRef = useRef(false);

  // Initialize Poki SDK and mount Three.js WebGL Engine once in isolated ref container
  useEffect(() => {
    const container = canvasMountRef.current;
    if (!container) return;

    void pokiService.init();
    const unsubAd = pokiService.onAdPlayingChange((playing) => {
      engineRef.current?.setAdMute(playing);
      engineRef.current?.setAdPaused(playing);
    });
    const unsubComms = commsServiceRef.current?.subscribe((snap) => {
      setCommsSnapshot(snap);
    });

    let engine: FpsEngine | null = null;
    try {
      engine = new FpsEngine(
        container,
        configRef.current,
        (snapshot) => {
          setHud(snapshot);
        },
        mpClientRef.current || undefined
      );
      engineRef.current = engine;
      pokiService.gameLoadingFinished();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to initialize 3D WebGL renderer.';
      setInitError(msg);
    }

    return () => {
      unsubAd();
      unsubComms?.();
      pokiService.setGameplayActive(false);
      engine?.dispose();
      engineRef.current = null;
      commsServiceRef.current?.dispose();
      mpClientRef.current?.disconnect();
    };
  }, []);

  // Sync Poki gameplayStart / gameplayStop with active match phase
  useEffect(() => {
    pokiService.setGameplayActive(hud?.phase === 'playing' && !adBusy);
  }, [hud?.phase, adBusy]);

  // Track Fullscreen state cleanly
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const handleToggleFullscreen = useCallback(() => {
    try {
      if (!document.fullscreenElement) {
        const req = document.documentElement.requestFullscreen?.();
        if (req && typeof req.catch === 'function') {
          req.catch(() => {});
        }
      } else {
        const ex = document.exitFullscreen?.();
        if (ex && typeof ex.catch === 'function') {
          ex.catch(() => {});
        }
      }
    } catch {
      // Ignore iframe fullscreen restrictions
    }
  }, []);

  // Track Tab scoreboard and KeyB Push-to-Talk globally
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Tab') {
        e.preventDefault();
        setShowScoreboard(true);
        return;
      }
      if (e.code === 'KeyB' && !e.repeat) {
        const el = e.target as HTMLElement | null;
        if (
          el &&
          (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT')
        ) {
          return;
        }
        commsServiceRef.current?.setPttActive(true);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Tab') {
        e.preventDefault();
        setShowScoreboard(false);
        return;
      }
      if (e.code === 'KeyB') {
        commsServiceRef.current?.setPttActive(false);
      }
    };
    const onBlur = () => {
      setShowScoreboard(false);
      commsServiceRef.current?.setPttActive(false);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  // Keep Lobby text & voice comms synced with selected room or Global Lounge
  useEffect(() => {
    if (!hud || hud.phase !== 'lobby') return;
    const targetRoom =
      commsChannelMode === 'lounge' || config.mode !== 'multiplayer'
        ? 'LOBBY-LOUNGE'
        : config.roomId.trim() || 'alpha-1';
    const timer = window.setTimeout(() => {
      commsServiceRef.current?.connectLobbyComms(configRef.current, targetRoom);
    }, 280);
    return () => window.clearTimeout(timer);
  }, [
    hud?.phase,
    commsChannelMode,
    config.mode,
    config.roomId,
    config.username,
    config.playerTeam,
    config.matchMode,
  ]);

  const handleUpdateConfig = useCallback((next: Partial<MatchConfig>) => {
    const updated: MatchConfig = { ...configRef.current, ...next };
    configRef.current = updated;
    setConfig(updated);
    try {
      localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(updated));
    } catch {
      // Ignore storage quota errors
    }
    engineRef.current?.updateConfig(updated);
    if (next.startingWeapon) {
      engineRef.current?.selectWeaponFromUi(next.startingWeapon);
    }
  }, []);

  const handleAccountComplete = useCallback(
    (saved: PlayerAccount) => {
      setAccount(saved);
      try {
        localStorage.setItem(ACCOUNT_STORAGE_KEY, JSON.stringify(saved));
      } catch {
        // Ignore storage errors
      }
      setShowAccountModal(false);
      handleUpdateConfig({ username: saved.username });
    },
    [handleUpdateConfig]
  );

  // Sync career stats to server when a match concludes for registered email accounts
  useEffect(() => {
    if (!hud) return;
    if (hud.phase === 'playing') {
      statsSubmittedForMatchRef.current = false;
      setEndStatsDoubled(false);
      return;
    }
    if (hud.phase === 'ended' && !statsSubmittedForMatchRef.current && account && !account.isGuest && account.email) {
      statsSubmittedForMatchRef.current = true;
      const selfEntry = hud.scoreboard.find((e) => e.isPlayer);
      if (!selfEntry) return;
      const applyLocalStatsFallback = () => {
        setAccount((prev) => {
          if (!prev) return prev;
          const updated: PlayerAccount = {
            ...prev,
            kills: prev.kills + selfEntry.kills,
            deaths: prev.deaths + selfEntry.deaths,
            matches: prev.matches + 1,
          };
          try {
            localStorage.setItem(ACCOUNT_STORAGE_KEY, JSON.stringify(updated));
          } catch {
            // ignore
          }
          return updated;
        });
      };
      void fetch(`${getApiBaseUrl()}/api/auth/stats`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: account.email,
          killsDelta: selfEntry.kills,
          deathsDelta: selfEntry.deaths,
        }),
      })
        .then((r) => {
          const ct = r.headers.get('content-type') || '';
          return r.ok && ct.includes('application/json') ? r.json() : null;
        })
        .then((data) => {
          if (data?.account) {
            setAccount(data.account as PlayerAccount);
            try {
              localStorage.setItem(ACCOUNT_STORAGE_KEY, JSON.stringify(data.account));
            } catch {
              // ignore
            }
          } else {
            applyLocalStatsFallback();
          }
        })
        .catch(() => {
          applyLocalStatsFallback();
        });
    }
  }, [hud, account]);

  const handleStartMatch = useCallback(
    async (override?: Partial<MatchConfig>, showCommercialBreak = false) => {
      if (override && typeof override === 'object' && !('nativeEvent' in override)) {
        handleUpdateConfig(override);
      }
      setShowScoreboard(false);
      setShowAccountModal(false);
      setShowAndroidModal(false);
      setInspecting3D(false);
      setAdStatusMessage(null);

      if (showCommercialBreak) {
        setAdBusy(true);
        await pokiService.showCommercialBreak({
          onStart: () => {
            engineRef.current?.setAdMute(true);
            engineRef.current?.setAdPaused(true);
          },
          onEnd: () => {
            engineRef.current?.setAdMute(false);
            engineRef.current?.setAdPaused(false);
          },
        });
        setAdBusy(false);
      }

      const perks = lobbyAdPerks;
      setLobbyAdPerks({ airstrikePack: false, juggernaut: false, heavyOrdnance: false });
      setEndStatsDoubled(false);
      engineRef.current?.startNewMatch(configRef.current, perks);
    },
    [handleUpdateConfig, lobbyAdPerks]
  );

  const handleClaimLobbyPerk = useCallback(
    async (perkKey: keyof LobbyAdPerks) => {
      if (adBusy) return;
      if (lobbyAdPerks[perkKey]) return;
      const armedCount =
        (lobbyAdPerks.airstrikePack ? 1 : 0) +
        (lobbyAdPerks.juggernaut ? 1 : 0) +
        (lobbyAdPerks.heavyOrdnance ? 1 : 0);
      if (armedCount >= 2) {
        setAdStatusMessage('Max 2 pre-match ad perks can be stacked per deployment.');
        return;
      }

      setAdBusy(true);
      setAdStatusMessage(null);
      const result = await pokiService.showRewardedBreak({
        onStart: () => {
          engineRef.current?.setAdMute(true);
          engineRef.current?.setAdPaused(true);
        },
        onEnd: () => {
          engineRef.current?.setAdMute(false);
          engineRef.current?.setAdPaused(false);
        },
      });
      setAdBusy(false);

      if (result.rewarded) {
        setLobbyAdPerks((prev) => ({ ...prev, [perkKey]: true }));
        if (perkKey === 'airstrikePack') {
          setAdStatusMessage('Armed: +2 Bonus Air Strikes & 30s Opening UAV Recon!');
        } else if (perkKey === 'juggernaut') {
          setAdStatusMessage('Armed: 150 Over-Armor & +2 Bonus Zombie Lives!');
        } else {
          setAdStatusMessage('Armed: Heavy Ordnance (+2 Belts, +2 Frags & +50% Ammo)!');
        }
      } else if (result.blocked) {
        setAdStatusMessage('Poki Ads require poki.com or an adblock-free browser.');
      } else {
        setAdStatusMessage('Ad closed early — finish the ad to arm that perk.');
      }
    },
    [adBusy, lobbyAdPerks]
  );

  const handleWatchInMatchReward = useCallback(
    async (kind: PokiRewardKind) => {
      if (adBusy) return;
      if (kind !== 'revive_lives' && hud && hud.adPerks.inMatchDropsUsed >= hud.adPerks.inMatchDropsMax) {
        setAdStatusMessage('Match supply drop limit reached (3/3).');
        return;
      }
      if (kind === 'revive_lives' && hud && hud.adPerks.revivesUsed >= hud.adPerks.revivesMax) {
        setAdStatusMessage('Match emergency revive limit reached (2/2).');
        return;
      }

      setAdBusy(true);
      setAdStatusMessage(null);
      const result = await pokiService.showRewardedBreak({
        onStart: () => {
          engineRef.current?.setAdMute(true);
          engineRef.current?.setAdPaused(true);
        },
        onEnd: () => {
          engineRef.current?.setAdMute(false);
          engineRef.current?.setAdPaused(false);
        },
      });
      setAdBusy(false);

      if (result.rewarded) {
        const applied = engineRef.current?.grantRewardedPerk(kind);
        if (!applied) {
          setAdStatusMessage('Reward limit reached for this match.');
        } else if (kind === 'airstrike_pack') {
          setAdStatusMessage('Air Support Ready: +2 Air Strikes & 30s UAV!');
        } else if (kind === 'heavy_ordnance') {
          setAdStatusMessage('Heavy Ordnance Delivered: +2 Belts, +2 Frags & +50% Ammo!');
        } else if (kind === 'revive_lives') {
          setAdStatusMessage('Medevac Revive Complete: +2 Lives & +1 Air Strike!');
        } else {
          setAdStatusMessage('Medevac Drop Delivered: 150 HP Over-Armor & Full Ammo!');
        }
      } else if (result.blocked) {
        setAdStatusMessage('Poki Ads require poki.com or an adblock-free browser.');
      } else {
        setAdStatusMessage('Ad closed early — finish the ad to unlock the drop.');
      }
    },
    [adBusy, hud]
  );

  const handleCancelLastStand = useCallback(() => {
    engineRef.current?.cancelZombieLastStand();
  }, []);

  const handleDoubleMatchStats = useCallback(async () => {
    if (adBusy || endStatsDoubled || !hud || hud.phase !== 'ended') return;
    setAdBusy(true);
    setAdStatusMessage(null);
    const result = await pokiService.showRewardedBreak({
      onStart: () => {
        engineRef.current?.setAdMute(true);
        engineRef.current?.setAdPaused(true);
      },
      onEnd: () => {
        engineRef.current?.setAdMute(false);
        engineRef.current?.setAdPaused(false);
      },
    });
    setAdBusy(false);

    if (result.rewarded) {
      setEndStatsDoubled(true);
      const selfEntry = hud.scoreboard.find((e) => e.isPlayer);
      const bonusKills = selfEntry?.kills ?? 0;
      if (account && !account.isGuest && account.email && bonusKills > 0) {
        void fetch(`${getApiBaseUrl()}/api/auth/stats`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: account.email,
            killsDelta: bonusKills,
            deathsDelta: 0,
            skipMatchIncrement: true,
          }),
        })
          .then((r) => (r.ok ? r.json() : null))
          .then((data) => {
            if (data?.account) {
              setAccount(data.account as PlayerAccount);
              try {
                localStorage.setItem(ACCOUNT_STORAGE_KEY, JSON.stringify(data.account));
              } catch {
                // ignore
              }
            }
          })
          .catch(() => {
            // ignore
          });
      }
      setAdStatusMessage(`2× Career Boost Applied (+${bonusKills} Bonus Kills)!`);
    } else if (result.blocked) {
      setAdStatusMessage('Poki Ads require poki.com or an adblock-free browser.');
    } else {
      setAdStatusMessage('Ad closed early — finish the ad to claim 2× Career Kills.');
    }
  }, [adBusy, endStatsDoubled, hud, account]);

  const handleResumeMatch = useCallback(() => {
    engineRef.current?.resumeMatch();
  }, []);

  const handlePauseMatch = useCallback(() => {
    engineRef.current?.pauseMatch();
  }, []);

  const handleReturnToLobby = useCallback(() => {
    setShowScoreboard(false);
    setInspecting3D(false);
    engineRef.current?.returnToLobby();
  }, []);

  const handleRequestLock = useCallback(() => {
    engineRef.current?.requestPointerLock();
  }, []);

  const handleEquipArsenal = useCallback((slotIndex: 0 | 1 | 2, weaponId: WeaponId) => {
    engineRef.current?.equipArsenalWeapon(slotIndex, weaponId);
  }, []);

  const handleCloseArsenal = useCallback(() => {
    engineRef.current?.closeArsenal();
  }, []);

  const handleToggleScoreboard = useCallback(() => {
    setShowScoreboard((prev) => !prev);
  }, []);

  const handleToggleMute = useCallback(() => {
    handleUpdateConfig({ muted: !configRef.current.muted });
  }, [handleUpdateConfig]);

  const handleSelectSlot = useCallback((slotIndex: 0 | 1 | 2) => {
    engineRef.current?.selectWeaponSlot(slotIndex);
  }, []);

  const handleTouchMove = useCallback((x: number, y: number, sprint: boolean) => {
    engineRef.current?.setTouchMove(x, y, sprint);
  }, []);

  const handleTouchLook = useCallback((dx: number, dy: number) => {
    engineRef.current?.addTouchLook(dx, dy);
  }, []);

  const handleTouchFire = useCallback((active: boolean) => {
    engineRef.current?.setTouchFire(active);
  }, []);

  const handleTouchAds = useCallback(() => {
    engineRef.current?.toggleTouchAds();
  }, []);

  const handleTouchCycleZoom = useCallback(() => {
    engineRef.current?.triggerTouchCycleZoom();
  }, []);

  const handleTouchJump = useCallback(() => {
    engineRef.current?.triggerTouchJump();
  }, []);

  const handleTouchBrake = useCallback((active: boolean) => {
    engineRef.current?.setTouchBrake(active);
  }, []);

  const handleTouchReload = useCallback(() => {
    engineRef.current?.triggerTouchReload();
  }, []);

  const handleTouchInteract = useCallback(() => {
    engineRef.current?.triggerTouchInteract();
  }, []);

  const handleTouchGrenadeStart = useCallback(() => {
    engineRef.current?.triggerTouchGrenadeStart();
  }, []);

  const handleTouchGrenadeRelease = useCallback(() => {
    engineRef.current?.triggerTouchGrenadeRelease();
  }, []);

  const handleTouchAirstrike = useCallback(() => {
    engineRef.current?.triggerTouchAirstrike();
  }, []);

  const handleTouchSwitchSeat = useCallback(() => {
    engineRef.current?.switchVehicleSeat();
  }, []);

  const handleTouchDigTrench = useCallback(() => {
    engineRef.current?.triggerTouchDigTrench();
  }, []);

  const handleTouchHeliClimb = useCallback((ascend: boolean, descend: boolean) => {
    engineRef.current?.setTouchHeliClimb(ascend, descend);
  }, []);

  const handleRefillBelts = useCallback(() => {
    engineRef.current?.refillBeltsAtArsenal();
  }, []);

  const handleOpenRangeArmory = useCallback(() => {
    engineRef.current?.openRangeArmory();
  }, []);

  const handleResetRangeTargets = useCallback(() => {
    engineRef.current?.resetRangeTargets();
  }, []);

  const handleToggleRangeMoving = useCallback(() => {
    engineRef.current?.toggleRangeMovingTargets();
  }, []);

  const handleToggleRangeAmmo = useCallback(() => {
    engineRef.current?.toggleRangeUnlimitedAmmo();
  }, []);

  const handleToggleRangeDrill = useCallback(() => {
    engineRef.current?.toggleRangeDrill();
  }, []);

  const handleTeleportRangeZone = useCallback(
    (zone: 'bay' | 'killhouse' | 'armor' | 'sniper') => {
      engineRef.current?.teleportToRangeZone(zone);
      engineRef.current?.resumeMatch();
    },
    []
  );

  const handleSendChat = useCallback((text: string, channel?: ChatChannel) => {
    commsServiceRef.current?.sendChat(text, channel);
  }, []);

  const handleToggleMic = useCallback(() => {
    void commsServiceRef.current?.toggleMic();
  }, []);

  const handleSetPttMode = useCallback((enabled: boolean) => {
    commsServiceRef.current?.setPttMode(enabled);
  }, []);

  const handleSetPttActive = useCallback((active: boolean) => {
    commsServiceRef.current?.setPttActive(active);
  }, []);

  const handleToggleDeafen = useCallback(() => {
    commsServiceRef.current?.toggleDeafen();
  }, []);

  const handleToggleMutePeer = useCallback((peerId: string) => {
    commsServiceRef.current?.toggleMutePeer(peerId);
  }, []);

  const handleClearUnread = useCallback(() => {
    commsServiceRef.current?.clearUnread();
  }, []);

  const handleSetChatOpen = useCallback((open: boolean) => {
    engineRef.current?.setChatOpen(open);
    if (open) {
      commsServiceRef.current?.clearUnread();
    }
  }, []);

  return (
    <div className="relative w-screen h-[100dvh] overflow-hidden bg-[#0a0d12]">
      {/* Dedicated isolated WebGL canvas mount */}
      <div ref={canvasMountRef} className="absolute inset-0 w-full h-full" />

      {initError && (
        <div className="fixed inset-0 z-30 flex items-center justify-center p-6 bg-[#070a10]/90">
          <div className="max-w-md rounded-xl bg-[#0d121c] border border-red-500/40 p-6 text-slate-200 shadow-2xl">
            <h2 className="font-display text-lg font-bold text-white mb-2">
              3D Renderer Initialization Failed
            </h2>
            <p className="text-xs text-slate-400 leading-relaxed">{initError}</p>
          </div>
        </div>
      )}

      {hud &&
        hud.phase === 'playing' &&
        hud.isAlive &&
        !hud.arsenal.isOpen &&
        !showScoreboard &&
        hud.touchControlsActive && (
          <MobileControls
            hud={hud}
            onMove={handleTouchMove}
            onLook={handleTouchLook}
            onFire={handleTouchFire}
            onToggleAds={handleTouchAds}
            onCycleZoom={handleTouchCycleZoom}
            onJump={handleTouchJump}
            onBrake={handleTouchBrake}
            onReload={handleTouchReload}
            onInteract={handleTouchInteract}
            onGrenadeStart={handleTouchGrenadeStart}
            onGrenadeRelease={handleTouchGrenadeRelease}
            onAirstrike={handleTouchAirstrike}
            onSwitchSeat={handleTouchSwitchSeat}
            onDigTrench={handleTouchDigTrench}
            onHeliClimb={handleTouchHeliClimb}
          />
        )}

      {hud && hud.phase === 'playing' && (
        <TacticalHud
          hud={hud}
          comms={commsSnapshot}
          showScoreboard={showScoreboard}
          muted={config.muted}
          isFullscreen={isFullscreen}
          adBusy={adBusy}
          adStatusMessage={adStatusMessage}
          onRequestLock={handleRequestLock}
          onPause={handlePauseMatch}
          onToggleScoreboard={handleToggleScoreboard}
          onToggleMute={handleToggleMute}
          onToggleFullscreen={handleToggleFullscreen}
          onSelectSlot={handleSelectSlot}
          onReviveZombie={() => void handleWatchInMatchReward('revive_lives')}
          onGiveUpLastStand={handleCancelLastStand}
          onSetChatOpen={handleSetChatOpen}
          onSendChat={handleSendChat}
          onToggleMic={handleToggleMic}
          onSetPttMode={handleSetPttMode}
          onToggleDeafen={handleToggleDeafen}
          onToggleMutePeer={handleToggleMutePeer}
          onOpenRangeArmory={handleOpenRangeArmory}
          onResetRangeTargets={handleResetRangeTargets}
          onToggleRangeMoving={handleToggleRangeMoving}
          onToggleRangeAmmo={handleToggleRangeAmmo}
          onToggleRangeDrill={handleToggleRangeDrill}
          onTeleportRangeZone={handleTeleportRangeZone}
        />
      )}

      {hud && hud.phase === 'playing' && hud.arsenal.isOpen && (
        <ArsenalModal
          arsenalName={hud.arsenal.arsenalName || 'Base Arsenal'}
          loadout={hud.loadout}
          activeSlot={hud.activeSlot}
          carriedBelts={hud.carriedBelts}
          maxCarriedBelts={hud.maxCarriedBelts}
          dropsUsed={hud.adPerks.inMatchDropsUsed}
          dropsMax={hud.adPerks.inMatchDropsMax}
          adBusy={adBusy}
          isGunRange={hud.matchMode === 'gun_range'}
          onEquipSlot={handleEquipArsenal}
          onRefillBelts={handleRefillBelts}
          onAdOrdnanceDrop={() => void handleWatchInMatchReward('heavy_ordnance')}
          onClose={handleCloseArsenal}
        />
      )}

      {hud && hud.phase !== 'playing' && (
        <GameMenus
          hud={hud}
          config={config}
          account={account}
          comms={commsSnapshot}
          commsChannel={commsChannelMode}
          onChangeCommsChannel={setCommsChannelMode}
          onSendChat={handleSendChat}
          onToggleMic={handleToggleMic}
          onSetPttMode={handleSetPttMode}
          onSetPttActive={handleSetPttActive}
          onToggleDeafen={handleToggleDeafen}
          onToggleMutePeer={handleToggleMutePeer}
          onClearUnread={handleClearUnread}
          inspecting3D={inspecting3D}
          onToggleInspect3D={() => {
            setInspecting3D((prev) => {
              const next = !prev;
              engineRef.current?.setLobbyInspecting(next);
              return next;
            });
          }}
          onLobbyDrag={(dx, dy) => engineRef.current?.setLobbyCameraDrag(dx, dy)}
          onLobbyZoom={(delta) => engineRef.current?.setLobbyCameraZoom(delta)}
          onLobbyPreset={(preset) => engineRef.current?.setLobbyCameraPreset(preset)}
          onOpenAccount={() => setShowAccountModal(true)}
          onOpenAndroidApp={() => setShowAndroidModal(true)}
          isAppInstalled={isInstalled}
          isFullscreen={isFullscreen}
          onToggleFullscreen={handleToggleFullscreen}
          lobbyAdPerks={lobbyAdPerks}
          onClaimLobbyPerk={(perkKey) => void handleClaimLobbyPerk(perkKey)}
          onWatchInMatchReward={(kind) => void handleWatchInMatchReward(kind)}
          onDoubleMatchStats={() => void handleDoubleMatchStats()}
          endStatsDoubled={endStatsDoubled}
          adBusy={adBusy}
          adStatusMessage={adStatusMessage}
          onUpdateConfig={handleUpdateConfig}
          onStartMatch={(override, showCommercialBreak) =>
            void handleStartMatch(override, showCommercialBreak)
          }
          onResumeMatch={handleResumeMatch}
          onReturnToLobby={handleReturnToLobby}
          onOpenRangeArmory={handleOpenRangeArmory}
          onTeleportRangeZone={handleTeleportRangeZone}
        />
      )}

      {showAccountModal && (!hud || hud.phase === 'lobby') && (
        <AccountModal
          currentAccount={account}
          currentUsername={config.username}
          onComplete={handleAccountComplete}
          onClose={() => setShowAccountModal(false)}
        />
      )}

      {showAndroidModal && (!hud || hud.phase === 'lobby') && (
        <AndroidInstallModal
          isInstallable={isInstallable}
          isInstalled={isInstalled}
          onPromptInstall={promptInstall}
          onClose={() => setShowAndroidModal(false)}
        />
      )}

      <OfflineIndicator isOnline={isOnline} />
    </div>
  );
}
