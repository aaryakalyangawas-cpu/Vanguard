import {
  ChatChannel,
  ChatMessage,
  CommsPeerInfo,
  MapId,
  MatchMode,
  MultiplayerRoomSummary,
  RtcSignalMsg,
  TeamId,
  WeaponId,
} from './types';
import { probeStaticRelayRooms, StaticRelayTransport } from './staticRelay';

const MP_SERVER_STORAGE_KEY = 'vanguard_mp_server_url_v1';

export type MultiplayerStatus = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'unavailable';
export type MultiplayerBackendMode = 'node-ws' | 'static-relay' | 'offline';

export function normalizeServerBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (/^wss?:\/\//i.test(trimmed)) {
    return trimmed.replace(/^ws/i, 'http');
  }
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  return `https://${trimmed}`;
}

export function getMultiplayerServerOverride(): string {
  try {
    if (typeof window !== 'undefined') {
      const qs = new URLSearchParams(window.location.search).get('server');
      if (qs !== null) {
        const norm = normalizeServerBaseUrl(qs);
        if (norm) {
          localStorage.setItem(MP_SERVER_STORAGE_KEY, norm);
          return norm;
        }
      }
      const saved = localStorage.getItem(MP_SERVER_STORAGE_KEY);
      if (saved) return normalizeServerBaseUrl(saved);
    }
  } catch {
    // Ignore storage/URL errors
  }
  const envUrl =
    typeof import.meta !== 'undefined' && import.meta.env
      ? String(import.meta.env.VITE_MULTIPLAYER_URL || '')
      : '';
  return normalizeServerBaseUrl(envUrl);
}

export function setMultiplayerServerOverride(raw: string): string {
  const norm = normalizeServerBaseUrl(raw);
  try {
    if (typeof window !== 'undefined') {
      if (norm) localStorage.setItem(MP_SERVER_STORAGE_KEY, norm);
      else localStorage.removeItem(MP_SERVER_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
  return norm;
}

export function getApiBaseUrl(): string {
  const override = getMultiplayerServerOverride();
  if (override) return override;
  return '';
}

export function getWsUrl(): string {
  const override = getMultiplayerServerOverride();
  if (override) {
    const wsOrigin = override.replace(/^http/i, 'ws');
    return `${wsOrigin}/ws`;
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws`;
}

export interface RemoteHumanState {
  id: string;
  username: string;
  team: TeamId;
  weaponId: WeaponId;
  gunGameTier: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  vx: number;
  vz: number;
  health: number;
  alive: boolean;
  kills: number;
  deaths: number;
  vehicleId: string | null;
  vehicleSeat: number | null;
  turretId: string | null;
}

export interface RemoteVehicleState {
  id: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  speed: number;
  turretYaw: number;
  turretPitch: number;
  health: number;
  destroyed: boolean;
  seats: Record<number, string>;
}

export interface RoomSnapshotMsg {
  type: 'room_snapshot';
  roomId: string;
  mapId: MapId;
  matchMode: MatchMode;
  teamSize: number;
  scoreLimit: number;
  botFill: boolean;
  blueScore: number;
  redScore: number;
  winnerName: string | null;
  zombieWave?: number;
  timeRemaining: number;
  players: RemoteHumanState[];
  commsPeers?: CommsPeerInfo[];
  vehicles?: RemoteVehicleState[];
}

export interface JoinedRoomInfo {
  playerId: string;
  team?: TeamId;
  roomId: string;
  mapId: MapId;
  matchMode: MatchMode;
  teamSize: 4 | 5 | 6 | 10;
  scoreLimit: 25 | 50 | 75;
  botFill: boolean;
  destroyedWalls?: string[];
  destroyedBarrels?: string[];
  destroyedMounts?: string[];
  trenches?: Array<{ x: number; y: number; z: number; yaw: number }>;
  chatHistory?: ChatMessage[];
}

export interface RemoteFireMsg {
  type: 'remote_fire';
  playerId: string;
  weaponId: WeaponId;
  ox: number;
  oy: number;
  oz: number;
  dx: number;
  dy: number;
  dz: number;
  kind: 'bullet' | 'rocket' | 'shell';
}

export interface RemoteDamageMsg {
  type: 'remote_damage';
  attackerId: string;
  attackerName: string;
  attackerTeam: TeamId;
  targetId: string;
  damage: number;
  killed: boolean;
  isHeadshot: boolean;
  weaponShort: string;
}

export interface RemoteAirstrikeMsg {
  type: 'remote_airstrike';
  playerId: string;
  team: TeamId;
  tx: number;
  ty: number;
  tz: number;
  yaw: number;
}

export interface RemoteGrenadeMsg {
  type: 'remote_grenade';
  playerId: string;
  team: TeamId;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  fuse: number;
}

export interface RemoteWallDamageMsg {
  type: 'remote_wall_damage';
  playerId: string;
  wallId: string;
  damage: number;
}

export interface RemoteBarrelDamageMsg {
  type: 'remote_barrel_damage';
  playerId: string;
  barrelId: string;
  damage: number;
}

export interface RemoteMountDestroyMsg {
  type: 'remote_mount_destroy';
  playerId: string;
  mountId: string;
}

export interface RemoteMountRepairMsg {
  type: 'remote_mount_repair';
  playerId: string;
  mountId: string;
}

export interface RemoteBeltPickupMsg {
  type: 'remote_belt_pickup';
  playerId: string;
  beltId: string;
}

export interface RemoteTrenchDigMsg {
  type: 'remote_trench_dig';
  playerId: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export interface MultiplayerCallbacks {
  onJoined?: (info: JoinedRoomInfo) => void;
  onSnapshot?: (snapshot: RoomSnapshotMsg) => void;
  onRemoteFire?: (msg: RemoteFireMsg) => void;
  onRemoteDamage?: (msg: RemoteDamageMsg) => void;
  onRemoteAirstrike?: (msg: RemoteAirstrikeMsg) => void;
  onRemoteGrenade?: (msg: RemoteGrenadeMsg) => void;
  onRemoteWallDamage?: (msg: RemoteWallDamageMsg) => void;
  onRemoteBarrelDamage?: (msg: RemoteBarrelDamageMsg) => void;
  onRemoteMountDestroy?: (msg: RemoteMountDestroyMsg) => void;
  onRemoteMountRepair?: (msg: RemoteMountRepairMsg) => void;
  onRemoteBeltPickup?: (msg: RemoteBeltPickupMsg) => void;
  onRemoteTrenchDig?: (msg: RemoteTrenchDigMsg) => void;
  onRemoteChat?: (msg: ChatMessage) => void;
  onRtcSignal?: (msg: RtcSignalMsg) => void;
  onConnectionChange?: (
    connected: boolean,
    status: MultiplayerStatus,
    pingMs: number | null,
    backendMode?: 'node-ws' | 'static-relay'
  ) => void;
}

let cachedOriginBackend: { mode: 'node-ws' | 'static-relay'; checkedAt: number } | null = null;

async function fetchWithTimeout(url: string, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { cache: 'no-store', signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
  }
}

async function detectSameOriginStatefulWs(): Promise<boolean> {
  if (cachedOriginBackend && Date.now() - cachedOriginBackend.checkedAt < 15_000) {
    return cachedOriginBackend.mode === 'node-ws';
  }
  try {
    const res = await fetchWithTimeout('/api/health', 1600);
    const ct = res.headers.get('content-type') || '';
    if (res.ok && ct.includes('application/json')) {
      const json = await res.json().catch(() => null);
      if (json?.ok && json?.mode === 'stateful-ws') {
        cachedOriginBackend = { mode: 'node-ws', checkedAt: Date.now() };
        return true;
      }
    }
  } catch {
    // Static host or network error -> fall through
  }
  cachedOriginBackend = { mode: 'static-relay', checkedAt: Date.now() };
  return false;
}

export class MultiplayerClient {
  private ws: WebSocket | null = null;
  private relay: StaticRelayTransport | null = null;
  private _wsPlayerId: string | null = null;
  public connected = false;
  public status: MultiplayerStatus = 'idle';
  public pingMs: number | null = null;
  public backendMode: 'node-ws' | 'static-relay' = 'node-ws';
  private callbacks: MultiplayerCallbacks = {};
  private subscribers = new Set<MultiplayerCallbacks>();
  private pendingJoin: {
    type: 'join';
    roomId: string;
    username: string;
    team: TeamId;
    mapId: MapId;
    matchMode: MatchMode;
    teamSize: 4 | 5 | 6 | 10;
    scoreLimit: number;
    botFill: boolean;
    weaponId: WeaponId;
    resetIfEnded?: boolean;
    inMatch?: boolean;
    micActive?: boolean;
  } | null = null;
  private manualDisconnect = false;
  private reconnectTimer: number | null = null;
  private pingTimer: number | null = null;
  private lastPingSentAt = 0;
  private consecutiveFailures = 0;
  private joinSeq = 0;

  public get playerId(): string | null {
    return this.relay ? this.relay.playerId : this._wsPlayerId;
  }

  public get currentRoomId(): string | null {
    return this.pendingJoin?.roomId ?? null;
  }

  public setCallbacks(cb: MultiplayerCallbacks) {
    this.callbacks = cb;
  }

  public subscribe(listener: MultiplayerCallbacks): () => void {
    this.subscribers.add(listener);
    return () => {
      this.subscribers.delete(listener);
    };
  }

  private dispatch<K extends keyof MultiplayerCallbacks>(
    key: K,
    ...args: Parameters<NonNullable<MultiplayerCallbacks[K]>>
  ) {
    const primary = this.callbacks[key] as ((...a: any[]) => void) | undefined;
    primary?.(...args);
    for (const sub of this.subscribers) {
      const fn = sub[key] as ((...a: any[]) => void) | undefined;
      fn?.(...args);
    }
  }

  private clearTimers() {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private emitStatus(connected: boolean, status: MultiplayerStatus) {
    this.connected = connected;
    this.status = status;
    this.dispatch('onConnectionChange', connected, status, this.pingMs, this.backendMode);
  }

  public connectAndJoin(params: {
    roomId: string;
    username: string;
    team: TeamId;
    mapId: MapId;
    matchMode: MatchMode;
    teamSize: 4 | 5 | 6 | 10;
    scoreLimit: number;
    botFill: boolean;
    weaponId: WeaponId;
    resetIfEnded?: boolean;
    inMatch?: boolean;
    micActive?: boolean;
  }) {
    this.manualDisconnect = false;
    this.consecutiveFailures = 0;
    this.pendingJoin = { type: 'join', ...params };
    this.joinSeq += 1;
    const seq = this.joinSeq;

    const override = getMultiplayerServerOverride();
    if (override) {
      if (this.relay) {
        this.relay.disconnect(false);
        this.relay = null;
      }
      this.backendMode = 'node-ws';
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify(this.pendingJoin));
      } else if (!this.ws || this.ws.readyState !== WebSocket.CONNECTING) {
        this.openSocket(false);
      }
      return;
    }

    if (this.relay) {
      this.startStaticRelay(params);
      return;
    }

    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(this.pendingJoin));
      return;
    }

    if (this.ws && this.ws.readyState === WebSocket.CONNECTING) {
      return;
    }

    this.emitStatus(false, 'connecting');
    void detectSameOriginStatefulWs().then((hasNodeWs) => {
      if (this.manualDisconnect || seq !== this.joinSeq || !this.pendingJoin) return;
      if (hasNodeWs) {
        this.backendMode = 'node-ws';
        this.openSocket(true);
      } else {
        this.startStaticRelay(params);
      }
    });
  }

  private startStaticRelay(params: {
    roomId: string;
    username: string;
    team: TeamId;
    mapId: MapId;
    matchMode: MatchMode;
    teamSize: 4 | 5 | 6 | 10;
    scoreLimit: number;
    botFill: boolean;
    weaponId: WeaponId;
    resetIfEnded?: boolean;
    inMatch?: boolean;
    micActive?: boolean;
  }) {
    this.clearTimers();
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // Ignore
      }
      this.ws = null;
    }
    this.backendMode = 'static-relay';
    cachedOriginBackend = { mode: 'static-relay', checkedAt: Date.now() };
    if (!this.relay) {
      this.relay = new StaticRelayTransport();
    }
    this.relay.setCallbacks({
      onJoined: (info) => this.dispatch('onJoined', info),
      onSnapshot: (snap) => this.dispatch('onSnapshot', snap),
      onRemoteFire: (m) => this.dispatch('onRemoteFire', m),
      onRemoteDamage: (m) => this.dispatch('onRemoteDamage', m),
      onRemoteAirstrike: (m) => this.dispatch('onRemoteAirstrike', m),
      onRemoteGrenade: (m) => this.dispatch('onRemoteGrenade', m),
      onRemoteWallDamage: (m) => this.dispatch('onRemoteWallDamage', m),
      onRemoteBarrelDamage: (m) => this.dispatch('onRemoteBarrelDamage', m),
      onRemoteMountDestroy: (m) => this.dispatch('onRemoteMountDestroy', m),
      onRemoteMountRepair: (m) => this.dispatch('onRemoteMountRepair', m),
      onRemoteBeltPickup: (m) => this.dispatch('onRemoteBeltPickup', m),
      onRemoteTrenchDig: (m) => this.dispatch('onRemoteTrenchDig', m),
      onRemoteChat: (m) => this.dispatch('onRemoteChat', m),
      onRtcSignal: (m) => this.dispatch('onRtcSignal', m),
      onConnectionChange: (connected, status, pingMs) => {
        this.connected = connected;
        this.status = status;
        this.pingMs = pingMs;
        this.backendMode = 'static-relay';
        this.dispatch('onConnectionChange', connected, status, pingMs, 'static-relay');
      },
    });
    this.relay.connectAndJoin(params);
  }

  private sendPing(ws: WebSocket) {
    if (this.ws === ws && ws.readyState === WebSocket.OPEN) {
      this.lastPingSentAt = performance.now();
      ws.send(JSON.stringify({ type: 'ping' }));
    }
  }

  private openSocket(allowStaticFallback: boolean) {
    this.clearTimers();
    this.emitStatus(false, this.consecutiveFailures > 0 ? 'reconnecting' : 'connecting');

    let ws: WebSocket;
    try {
      ws = new WebSocket(getWsUrl());
    } catch {
      if (allowStaticFallback && this.pendingJoin) {
        this.startStaticRelay(this.pendingJoin);
        return;
      }
      this.consecutiveFailures += 1;
      this.emitStatus(false, 'unavailable');
      return;
    }
    this.ws = ws;
    let openedOnce = false;

    ws.onopen = () => {
      if (this.ws !== ws) return;
      openedOnce = true;
      this.consecutiveFailures = 0;
      this.emitStatus(true, 'connected');
      if (this.pendingJoin) {
        ws.send(JSON.stringify(this.pendingJoin));
      }
      this.sendPing(ws);
      this.pingTimer = window.setInterval(() => {
        this.sendPing(ws);
      }, 8000);
    };

    ws.onmessage = (ev) => {
      if (this.ws !== ws) return;
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'pong') {
          if (this.lastPingSentAt > 0) {
            this.pingMs = Math.max(1, Math.round(performance.now() - this.lastPingSentAt));
            this.dispatch('onConnectionChange', true, 'connected', this.pingMs, 'node-ws');
          }
          return;
        }
        if (msg.type === 'welcome') {
          this._wsPlayerId = msg.playerId;
        } else if (msg.type === 'joined') {
          this._wsPlayerId = msg.playerId;
          this.dispatch('onJoined', msg as JoinedRoomInfo);
        } else if (msg.type === 'room_snapshot') {
          this.dispatch('onSnapshot', msg as RoomSnapshotMsg);
        } else if (msg.type === 'remote_fire') {
          this.dispatch('onRemoteFire', msg as RemoteFireMsg);
        } else if (msg.type === 'remote_damage') {
          this.dispatch('onRemoteDamage', msg as RemoteDamageMsg);
        } else if (msg.type === 'remote_airstrike') {
          this.dispatch('onRemoteAirstrike', msg as RemoteAirstrikeMsg);
        } else if (msg.type === 'remote_grenade') {
          this.dispatch('onRemoteGrenade', msg as RemoteGrenadeMsg);
        } else if (msg.type === 'remote_wall_damage') {
          this.dispatch('onRemoteWallDamage', msg as RemoteWallDamageMsg);
        } else if (msg.type === 'remote_barrel_damage') {
          this.dispatch('onRemoteBarrelDamage', msg as RemoteBarrelDamageMsg);
        } else if (msg.type === 'remote_mount_destroy') {
          this.dispatch('onRemoteMountDestroy', msg as RemoteMountDestroyMsg);
        } else if (msg.type === 'remote_mount_repair') {
          this.dispatch('onRemoteMountRepair', msg as RemoteMountRepairMsg);
        } else if (msg.type === 'remote_belt_pickup') {
          this.dispatch('onRemoteBeltPickup', msg as RemoteBeltPickupMsg);
        } else if (msg.type === 'remote_trench_dig') {
          this.dispatch('onRemoteTrenchDig', msg as RemoteTrenchDigMsg);
        } else if (msg.type === 'remote_chat') {
          this.dispatch('onRemoteChat', msg as ChatMessage);
        } else if (msg.type === 'rtc_signal') {
          this.dispatch('onRtcSignal', msg as RtcSignalMsg);
        }
      } catch {
        // Ignore malformed packets
      }
    };

    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.clearTimers();
      this.ws = null;
      this.pingMs = null;

      if (!this.manualDisconnect && allowStaticFallback && !openedOnce && this.pendingJoin) {
        this.startStaticRelay(this.pendingJoin);
        return;
      }

      this.consecutiveFailures += 1;

      if (!this.manualDisconnect && this.pendingJoin) {
        const nextStatus: MultiplayerStatus =
          this.consecutiveFailures >= 3 ? 'unavailable' : 'reconnecting';
        this.emitStatus(false, nextStatus);
        const delayMs = Math.min(8000, 1200 * Math.pow(1.6, Math.min(4, this.consecutiveFailures - 1)));
        this.reconnectTimer = window.setTimeout(() => {
          if (!this.manualDisconnect && this.pendingJoin) {
            this.openSocket(false);
          }
        }, delayMs);
      } else {
        this.emitStatus(false, 'idle');
      }
    };

    ws.onerror = () => {
      if (this.ws !== ws) return;
      this.pingMs = null;
      if (!openedOnce && allowStaticFallback) {
        return;
      }
      const nextStatus: MultiplayerStatus =
        this.consecutiveFailures >= 2 ? 'unavailable' : 'reconnecting';
      this.emitStatus(false, nextStatus);
    };
  }

  public sendState(payload: {
    x: number;
    y: number;
    z: number;
    yaw: number;
    pitch: number;
    vx: number;
    vz: number;
    weaponId: WeaponId;
    gunGameTier?: number;
    zombieWave?: number;
    health: number;
    alive: boolean;
    vehicleId: string | null;
    vehicleSeat: number | null;
    turretId: string | null;
    vehicleTransform?: {
      x: number;
      y: number;
      z: number;
      yaw: number;
      speed: number;
      turretYaw: number;
      turretPitch: number;
      health: number;
      destroyed: boolean;
    };
  }) {
    if (this.relay) {
      this.relay.sendState(payload);
      return;
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'state', ...payload }));
    }
  }

  public sendFire(payload: Omit<RemoteFireMsg, 'type' | 'playerId'>) {
    if (this.relay) {
      this.relay.sendFire(payload);
      return;
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'fire', ...payload }));
    }
  }

  public sendHit(payload: {
    targetId: string;
    damage: number;
    isHeadshot: boolean;
    weaponShort: string;
  }) {
    if (this.relay) {
      this.relay.sendHit(payload);
      return;
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'hit', ...payload }));
    }
  }

  public sendBotKill(team: TeamId, gunGameTier?: number, zombieWave?: number) {
    if (this.relay) {
      this.relay.sendBotKill(team, gunGameTier, zombieWave);
      return;
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'bot_kill', team, gunGameTier, zombieWave }));
    }
  }

  public sendAirstrike(tx: number, ty: number, tz: number, yaw: number) {
    if (this.relay) {
      this.relay.sendAirstrike(tx, ty, tz, yaw);
      return;
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'airstrike', tx, ty, tz, yaw }));
    }
  }

  public sendGrenade(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    fuse: number
  ) {
    if (this.relay) {
      this.relay.sendGrenade(x, y, z, vx, vy, vz, fuse);
      return;
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'grenade', x, y, z, vx, vy, vz, fuse }));
    }
  }

  public sendWallDamage(wallId: string, damage: number) {
    if (this.relay) {
      this.relay.sendWallDamage(wallId, damage);
      return;
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'wall_hit', wallId, damage }));
    }
  }

  public sendBarrelDamage(barrelId: string, damage: number) {
    if (this.relay) {
      this.relay.sendBarrelDamage(barrelId, damage);
      return;
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'barrel_hit', barrelId, damage }));
    }
  }

  public sendMountDestroy(mountId: string) {
    if (this.relay) {
      this.relay.sendMountDestroy(mountId);
      return;
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'mount_destroy', mountId }));
    }
  }

  public sendMountRepair(mountId: string) {
    if (this.relay) {
      this.relay.sendMountRepair(mountId);
      return;
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'mount_repair', mountId }));
    }
  }

  public sendBeltPickup(beltId: string) {
    if (this.relay) {
      this.relay.sendBeltPickup(beltId);
      return;
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'belt_pickup', beltId }));
    }
  }

  public sendTrenchDig(x: number, y: number, z: number, yaw: number) {
    if (this.relay) {
      this.relay.sendTrenchDig(x, y, z, yaw);
      return;
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'trench_dig', x, y, z, yaw }));
    }
  }

  public sendCommsMeta(meta: {
    username?: string;
    team?: TeamId;
    inMatch?: boolean;
    micActive?: boolean;
  }) {
    if (this.pendingJoin) {
      if (meta.username !== undefined) this.pendingJoin.username = meta.username;
      if (meta.team !== undefined) this.pendingJoin.team = meta.team;
      if (meta.inMatch !== undefined) this.pendingJoin.inMatch = meta.inMatch;
      if (meta.micActive !== undefined) this.pendingJoin.micActive = meta.micActive;
    }
    if (this.relay) {
      this.relay.sendCommsMeta(meta);
      return;
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'comms_meta', ...meta }));
    }
  }

  public sendChat(text: string, channel: ChatChannel = 'room') {
    if (this.relay) {
      this.relay.sendChat(text, channel);
      return;
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'chat', text, channel }));
    }
  }

  public sendRtcSignal(targetId: string, signalType: 'offer' | 'answer' | 'ice', payload: unknown) {
    if (this.relay) {
      this.relay.sendRtcSignal(targetId, signalType, payload);
      return;
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'rtc_signal', targetId, signalType, payload }));
    }
  }

  public disconnect() {
    this.manualDisconnect = true;
    this.joinSeq += 1;
    this.pendingJoin = null;
    this.pingMs = null;
    this.consecutiveFailures = 0;
    this.clearTimers();
    if (this.relay) {
      this.relay.disconnect(false);
      this.relay = null;
    }
    if (this.ws) {
      const oldWs = this.ws;
      this.ws = null;
      try {
        oldWs.close();
      } catch {
        // Ignore
      }
    }
    this.emitStatus(false, 'idle');
  }
}

export interface BackendProbeResult {
  online: boolean;
  statefulWs: boolean;
  backendMode: MultiplayerBackendMode;
  latencyMs: number | null;
  rooms: MultiplayerRoomSummary[];
  endpoint: string;
}

export async function probeMultiplayerBackend(): Promise<BackendProbeResult> {
  const override = getMultiplayerServerOverride();
  const base = override || '';
  const endpoint = base || window.location.origin;
  const started = performance.now();

  try {
    const [healthRes, roomsRes] = await Promise.all([
      fetchWithTimeout(`${base}/api/health`, 2000),
      fetchWithTimeout(`${base}/api/rooms`, 2000),
    ]);
    const latencyMs = Math.max(1, Math.round(performance.now() - started));
    const healthCt = healthRes.headers.get('content-type') || '';
    const roomsCt = roomsRes.headers.get('content-type') || '';
    if (
      healthRes.ok &&
      roomsRes.ok &&
      healthCt.includes('application/json') &&
      roomsCt.includes('application/json')
    ) {
      const healthJson = await healthRes.json().catch(() => null);
      const roomsJson = await roomsRes.json().catch(() => null);
      if (healthJson?.ok && healthJson?.mode === 'stateful-ws') {
        if (!override) {
          cachedOriginBackend = { mode: 'node-ws', checkedAt: Date.now() };
        }
        const rooms = Array.isArray(roomsJson?.rooms) ? roomsJson.rooms : [];
        return {
          online: true,
          statefulWs: true,
          backendMode: 'node-ws',
          latencyMs,
          rooms,
          endpoint,
        };
      }
    }
  } catch {
    // Same-origin is static or unreachable -> fall through to serverless relay when in Auto mode
  }

  if (!override) {
    cachedOriginBackend = { mode: 'static-relay', checkedAt: Date.now() };
    const relay = await probeStaticRelayRooms();
    return {
      online: relay.online,
      statefulWs: false,
      backendMode: relay.online ? 'static-relay' : 'offline',
      latencyMs: relay.latencyMs,
      rooms: relay.rooms,
      endpoint: 'Serverless Cloud Relay (WSS)',
    };
  }

  return {
    online: false,
    statefulWs: false,
    backendMode: 'offline',
    latencyMs: null,
    rooms: [],
    endpoint,
  };
}

export async function fetchActiveRooms(): Promise<MultiplayerRoomSummary[]> {
  const probe = await probeMultiplayerBackend();
  return probe.rooms;
}
