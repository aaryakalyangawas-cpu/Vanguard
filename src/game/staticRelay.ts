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
import type {
  JoinedRoomInfo,
  MultiplayerCallbacks,
  MultiplayerStatus,
  RemoteFireMsg,
  RemoteHumanState,
  RemoteVehicleState,
  RoomSnapshotMsg,
} from './multiplayer';

const MQTT_BROKERS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
];
const TOPIC_PREFIX = 'vanguard_arena/mp1';
const DIR_TOPIC_PREFIX = `${TOPIC_PREFIX}/dir/`;
const ROOM_TOPIC_PREFIX = `${TOPIC_PREFIX}/room/`;
const ROOM_STALE_MS = 25_000;
const PLAYER_STALE_MS = 12_500;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function encodeVarLen(len: number): Uint8Array<ArrayBuffer> {
  const out: number[] = [];
  let n = len;
  do {
    let digit = n % 128;
    n = Math.floor(n / 128);
    if (n > 0) digit |= 0x80;
    out.push(digit);
  } while (n > 0);
  const buf = new ArrayBuffer(out.length);
  const view = new Uint8Array(buf);
  view.set(out);
  return view;
}

function encodeUtf8String(str: string): Uint8Array<ArrayBuffer> {
  const bytes = textEncoder.encode(str);
  const out = new Uint8Array(new ArrayBuffer(2 + bytes.length));
  out[0] = (bytes.length >> 8) & 0xff;
  out[1] = bytes.length & 0xff;
  out.set(bytes, 2);
  return out;
}

function concatBytes(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(new ArrayBuffer(total));
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

function buildConnectPacket(
  clientId: string,
  keepAliveSec: number,
  will?: { topic: string; message: string; retain?: boolean }
): Uint8Array<ArrayBuffer> {
  let flags = 0x02; // Clean session
  const payloads: Uint8Array[] = [encodeUtf8String(clientId)];
  if (will) {
    flags |= 0x04;
    if (will.retain) flags |= 0x20;
    payloads.push(encodeUtf8String(will.topic), encodeUtf8String(will.message));
  }
  const varHeader = concatBytes(
    encodeUtf8String('MQTT'),
    new Uint8Array([4, flags, (keepAliveSec >> 8) & 0xff, keepAliveSec & 0xff])
  );
  const body = concatBytes(varHeader, ...payloads);
  return concatBytes(new Uint8Array([0x10]), encodeVarLen(body.length), body);
}

function buildSubscribePacket(packetId: number, topic: string): Uint8Array<ArrayBuffer> {
  const body = concatBytes(
    new Uint8Array([(packetId >> 8) & 0xff, packetId & 0xff]),
    encodeUtf8String(topic),
    new Uint8Array([0x00])
  );
  return concatBytes(new Uint8Array([0x82]), encodeVarLen(body.length), body);
}

function buildPublishPacket(topic: string, message: string, retain = false): Uint8Array<ArrayBuffer> {
  const payloadBytes = textEncoder.encode(message);
  const body = concatBytes(encodeUtf8String(topic), payloadBytes);
  return concatBytes(
    new Uint8Array([0x30 | (retain ? 0x01 : 0x00)]),
    encodeVarLen(body.length),
    body
  );
}

const PKT_PINGREQ = concatBytes(new Uint8Array([0xc0, 0x00]));
const PKT_DISCONNECT = concatBytes(new Uint8Array([0xe0, 0x00]));

interface MqttClientOptions {
  clientId: string;
  will?: { topic: string; message: string; retain?: boolean };
  onConnected?: () => void;
  onSubAck?: () => void;
  onMessage?: (topic: string, payload: string) => void;
  onPong?: (rttMs: number) => void;
  onClose?: () => void;
}

class MqttWsConnection {
  private ws: WebSocket | null = null;
  private rxBuf: Uint8Array<ArrayBuffer> = new Uint8Array(new ArrayBuffer(0));
  private nextPacketId = 1;
  private pingTimer: number | null = null;
  private lastPingAt = 0;
  private closed = false;
  public connected = false;

  constructor(private opts: MqttClientOptions) {}

  public connect(brokerIndex = 0) {
    if (this.closed) return;
    if (brokerIndex >= MQTT_BROKERS.length) {
      this.opts.onClose?.();
      return;
    }

    const url = MQTT_BROKERS[brokerIndex];
    let ws: WebSocket;
    try {
      ws = new WebSocket(url, 'mqtt');
      ws.binaryType = 'arraybuffer';
    } catch {
      this.connect(brokerIndex + 1);
      return;
    }

    this.ws = ws;
    this.rxBuf = new Uint8Array(new ArrayBuffer(0));
    let settled = false;

    const connectTimeout = window.setTimeout(() => {
      if (!settled && this.ws === ws) {
        settled = true;
        try {
          ws.close();
        } catch {
          // Ignore
        }
        this.ws = null;
        this.connect(brokerIndex + 1);
      }
    }, 3800);

    ws.onopen = () => {
      if (this.ws !== ws || this.closed) return;
      ws.send(buildConnectPacket(this.opts.clientId, 25, this.opts.will));
    };

    ws.onmessage = (ev) => {
      if (this.ws !== ws || this.closed) return;
      let chunk: Uint8Array;
      if (ev.data instanceof ArrayBuffer) {
        chunk = new Uint8Array(ev.data);
      } else if (ArrayBuffer.isView(ev.data)) {
        chunk = new Uint8Array(ev.data.buffer, ev.data.byteOffset, ev.data.byteLength);
      } else {
        return;
      }

      this.rxBuf = concatBytes(this.rxBuf, chunk);

      while (this.rxBuf.length >= 2) {
        const headerByte = this.rxBuf[0];
        let multiplier = 1;
        let remLen = 0;
        let idx = 1;
        let hasFullVarLen = false;

        while (idx < this.rxBuf.length && idx <= 4) {
          const encodedByte = this.rxBuf[idx];
          remLen += (encodedByte & 0x7f) * multiplier;
          multiplier *= 128;
          idx += 1;
          if ((encodedByte & 0x80) === 0) {
            hasFullVarLen = true;
            break;
          }
        }

        if (!hasFullVarLen) break;
        const totalLen = idx + remLen;
        if (this.rxBuf.length < totalLen) break;

        const body = this.rxBuf.subarray(idx, totalLen);
        this.rxBuf = concatBytes(this.rxBuf.subarray(totalLen));

        const pktType = headerByte >> 4;
        if (pktType === 2) {
          // CONNACK
          if (!settled) {
            settled = true;
            window.clearTimeout(connectTimeout);
          }
          if (body.length >= 2 && body[1] === 0) {
            this.connected = true;
            this.opts.onConnected?.();
            this.ping();
            this.pingTimer = window.setInterval(() => this.ping(), 8000);
          } else {
            this.ws = null;
            try {
              ws.close();
            } catch {
              // Ignore
            }
            this.connect(brokerIndex + 1);
            return;
          }
        } else if (pktType === 9) {
          // SUBACK
          this.opts.onSubAck?.();
        } else if (pktType === 3) {
          // PUBLISH
          const qos = (headerByte >> 1) & 0x03;
          if (body.length < 2) continue;
          const topicLen = (body[0] << 8) | body[1];
          let pos = 2 + topicLen;
          if (pos > body.length) continue;
          const topic = textDecoder.decode(body.subarray(2, pos));
          if (qos > 0) pos += 2;
          if (pos > body.length) continue;
          const payload = textDecoder.decode(body.subarray(pos));
          this.opts.onMessage?.(topic, payload);
        } else if (pktType === 13) {
          // PINGRESP
          if (this.lastPingAt > 0) {
            const rtt = Math.max(1, Math.round(performance.now() - this.lastPingAt));
            this.opts.onPong?.(rtt);
          }
        }
      }
    };

    ws.onerror = () => {
      if (this.ws !== ws || this.closed) return;
      if (!settled) {
        settled = true;
        window.clearTimeout(connectTimeout);
        this.ws = null;
        this.connect(brokerIndex + 1);
      }
    };

    ws.onclose = () => {
      window.clearTimeout(connectTimeout);
      if (this.pingTimer !== null) {
        window.clearInterval(this.pingTimer);
        this.pingTimer = null;
      }
      if (this.ws !== ws) return;
      this.ws = null;
      const wasConnected = this.connected;
      this.connected = false;
      if (!settled && !this.closed) {
        settled = true;
        this.connect(brokerIndex + 1);
        return;
      }
      if (!this.closed && wasConnected) {
        this.opts.onClose?.();
      }
    };
  }

  public subscribe(topic: string) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.connected) return;
    const pid = this.nextPacketId;
    this.nextPacketId = (this.nextPacketId % 65530) + 1;
    this.ws.send(buildSubscribePacket(pid, topic));
  }

  public publish(topic: string, message: string, retain = false) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.connected) return;
    this.ws.send(buildPublishPacket(topic, message, retain));
  }

  public ping() {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.connected) return;
    this.lastPingAt = performance.now();
    this.ws.send(PKT_PINGREQ);
  }

  public close(sendDisconnect = true) {
    this.closed = true;
    this.connected = false;
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.ws) {
      const sock = this.ws;
      this.ws = null;
      try {
        if (sendDisconnect && sock.readyState === WebSocket.OPEN) {
          sock.send(PKT_DISCONNECT);
        }
        sock.close();
      } catch {
        // Ignore
      }
    }
  }
}

interface StoredDirEntry extends MultiplayerRoomSummary {
  updatedAt: number;
  hostId?: string;
}

let dirCache: { rooms: MultiplayerRoomSummary[]; latencyMs: number; fetchedAt: number } | null = null;
let pendingDirProbe: Promise<{ online: boolean; rooms: MultiplayerRoomSummary[]; latencyMs: number | null }> | null = null;

export async function probeStaticRelayRooms(): Promise<{
  online: boolean;
  rooms: MultiplayerRoomSummary[];
  latencyMs: number | null;
}> {
  if (dirCache && Date.now() - dirCache.fetchedAt < 2500) {
    return { online: true, rooms: dirCache.rooms, latencyMs: dirCache.latencyMs };
  }
  if (pendingDirProbe) return pendingDirProbe;

  pendingDirProbe = new Promise((resolve) => {
    const startAt = performance.now();
    const collected = new Map<string, StoredDirEntry>();
    let rttMs: number | null = null;
    let settled = false;

    const finish = (online: boolean) => {
      if (settled) return;
      settled = true;
      conn.close(true);
      const now = Date.now();
      const rooms: MultiplayerRoomSummary[] = [];
      for (const entry of collected.values()) {
        if (entry.humanCount > 0 && now - entry.updatedAt < ROOM_STALE_MS) {
          rooms.push({
            roomId: entry.roomId,
            mapId: entry.mapId,
            matchMode: entry.matchMode,
            teamSize: entry.teamSize,
            scoreLimit: entry.scoreLimit,
            botFill: entry.botFill,
            humanCount: entry.humanCount,
            blueCount: entry.blueCount,
            redCount: entry.redCount,
            maxHumans: entry.maxHumans,
            blueScore: entry.blueScore,
            redScore: entry.redScore,
            zombieWave: entry.zombieWave,
          });
        }
      }
      rooms.sort((a, b) => b.humanCount - a.humanCount);
      const latency = rttMs ?? Math.max(1, Math.round(performance.now() - startAt));
      if (online) {
        dirCache = { rooms, latencyMs: latency, fetchedAt: Date.now() };
      }
      pendingDirProbe = null;
      resolve({ online, rooms, latencyMs: online ? latency : null });
    };

    const conn = new MqttWsConnection({
      clientId: `va_dir_${Math.random().toString(36).slice(2, 10)}`,
      onConnected: () => {
        conn.subscribe(`${DIR_TOPIC_PREFIX}+`);
        window.setTimeout(() => finish(true), 680);
      },
      onPong: (ms) => {
        rttMs = ms;
      },
      onMessage: (topic, payload) => {
        if (!topic.startsWith(DIR_TOPIC_PREFIX)) return;
        const roomKey = topic.slice(DIR_TOPIC_PREFIX.length);
        if (!payload.trim()) {
          collected.delete(roomKey);
          return;
        }
        try {
          const parsed = JSON.parse(payload) as StoredDirEntry;
          if (parsed && parsed.roomId) {
            collected.set(roomKey, parsed);
          }
        } catch {
          // Ignore malformed directory entry
        }
      },
      onClose: () => {
        finish(false);
      },
    });

    conn.connect(0);
    window.setTimeout(() => finish(conn.connected), 4500);
  });

  return pendingDirProbe;
}

interface RelayPlayerRecord extends RemoteHumanState {
  joinOrderKey: string;
  lastSeenAt: number;
  inMatch?: boolean;
  micActive?: boolean;
}

interface RelayJoinParams {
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
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

export class StaticRelayTransport {
  private conn: MqttWsConnection | null = null;
  private callbacks: MultiplayerCallbacks = {};
  public playerId: string;
  public connected = false;
  public status: MultiplayerStatus = 'idle';
  public pingMs: number | null = null;

  private manualDisconnect = false;
  private joinParams: RelayJoinParams | null = null;
  private joinOrderKey = '';
  private roomId = 'ALPHA-1';
  private mapId: MapId = 'yard';
  private matchMode: MatchMode = 'tdm';
  private teamSize: 4 | 5 | 6 | 10 = 5;
  private scoreLimit: 25 | 50 | 75 = 50;
  private botFill = true;
  private blueScore = 0;
  private redScore = 0;
  private winnerName: string | null = null;
  private zombieWave = 1;
  private timeRemaining = 360;

  private players = new Map<string, RelayPlayerRecord>();
  private vehicles = new Map<string, RemoteVehicleState>();
  private destroyedWalls = new Set<string>();
  private destroyedBarrels = new Set<string>();
  private destroyedMounts = new Set<string>();
  private trenches: Array<{ x: number; y: number; z: number; yaw: number }> = [];
  private chatHistory: ChatMessage[] = [];
  private lastChatAt = 0;

  private joinedEmitted = false;
  private joinWaitTimer: number | null = null;
  private hostTickTimer: number | null = null;
  private snapshotTickTimer: number | null = null;
  private dirTickTimer: number | null = null;
  private reconnectTimer: number | null = null;
  private consecutiveFailures = 0;

  constructor() {
    this.playerId = `p_${Math.random().toString(36).slice(2, 10)}`;
  }

  public setCallbacks(cb: MultiplayerCallbacks) {
    this.callbacks = cb;
  }

  private emitStatus(connected: boolean, status: MultiplayerStatus) {
    this.connected = connected;
    this.status = status;
    this.callbacks.onConnectionChange?.(connected, status, this.pingMs);
  }

  private clearTimers() {
    for (const t of [
      this.joinWaitTimer,
      this.hostTickTimer,
      this.snapshotTickTimer,
      this.dirTickTimer,
      this.reconnectTimer,
    ]) {
      if (t !== null) window.clearTimeout(t);
    }
    this.joinWaitTimer = null;
    this.hostTickTimer = null;
    this.snapshotTickTimer = null;
    this.dirTickTimer = null;
    this.reconnectTimer = null;
  }

  private getRoomTopic(): string {
    return `${ROOM_TOPIC_PREFIX}${this.roomId}`;
  }

  private getDirTopic(): string {
    return `${DIR_TOPIC_PREFIX}${this.roomId}`;
  }

  private getHostId(): string | null {
    let best: RelayPlayerRecord | null = null;
    for (const p of this.players.values()) {
      if (!best || p.joinOrderKey < best.joinOrderKey) {
        best = p;
      }
    }
    return best ? best.id : null;
  }

  private isHost(): boolean {
    return this.getHostId() === this.playerId;
  }

  public connectAndJoin(params: RelayJoinParams) {
    const normalizedRoom =
      params.roomId
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9_-]/g, '')
        .slice(0, 16) || 'ALPHA-1';

    if (this.conn?.connected && this.joinedEmitted && this.roomId === normalizedRoom) {
      this.joinParams = params;
      this.mapId = params.mapId;
      this.matchMode = params.matchMode;
      this.teamSize = params.teamSize;
      this.scoreLimit = ([25, 50, 75].includes(params.scoreLimit) ? params.scoreLimit : 50) as 25 | 50 | 75;
      this.botFill = params.botFill;
      const self = this.players.get(this.playerId);
      if (self) {
        self.username = params.username.trim().slice(0, 18) || 'Vanguard';
        self.team = params.matchMode === 'zombies' ? 'blue' : params.team;
        self.weaponId = params.weaponId || 'm4a1';
        self.inMatch = params.inMatch !== false;
        if (params.micActive !== undefined) self.micActive = params.micActive;
      }
      this.sendCommsMeta({
        username: params.username.trim().slice(0, 18) || 'Vanguard',
        team: params.matchMode === 'zombies' ? 'blue' : params.team,
        inMatch: params.inMatch !== false,
        micActive: params.micActive,
      });
      this.finalizeJoin(true);
      return;
    }

    this.disconnect(false);
    this.manualDisconnect = false;
    this.consecutiveFailures = 0;
    this.joinParams = params;
    this.roomId = normalizedRoom;
    this.joinOrderKey = `${String(Date.now()).padStart(14, '0')}:${this.playerId}`;
    this.openConnection();
  }

  private openConnection() {
    if (!this.joinParams) return;
    this.clearTimers();
    this.joinedEmitted = false;
    this.players.clear();
    this.vehicles.clear();
    this.destroyedWalls.clear();
    this.destroyedBarrels.clear();
    this.destroyedMounts.clear();
    this.trenches = [];
    this.chatHistory = [];

    this.emitStatus(false, this.consecutiveFailures > 0 ? 'reconnecting' : 'connecting');

    const conn = new MqttWsConnection({
      clientId: `va_${this.playerId}`,
      will: {
        topic: this.getRoomTopic(),
        message: JSON.stringify({ type: 'leave', playerId: this.playerId }),
        retain: false,
      },
      onConnected: () => {
        if (this.conn !== conn || this.manualDisconnect || !this.joinParams) return;
        this.consecutiveFailures = 0;
        this.emitStatus(true, 'connected');
        conn.subscribe(this.getRoomTopic());
      },
      onSubAck: () => {
        if (this.conn !== conn || this.manualDisconnect || !this.joinParams || this.joinedEmitted) return;
        const p = this.joinParams;
        const cleanName = p.username.trim().slice(0, 18) || 'Vanguard';
        const initialRecord: RelayPlayerRecord = {
          id: this.playerId,
          joinOrderKey: this.joinOrderKey,
          lastSeenAt: Date.now(),
          username: cleanName,
          team: p.matchMode === 'zombies' ? 'blue' : p.team,
          weaponId: p.weaponId || 'm4a1',
          gunGameTier: 0,
          x: 0,
          y: 1.7,
          z: 0,
          yaw: 0,
          pitch: 0,
          vx: 0,
          vz: 0,
          health: 100,
          alive: true,
          kills: 0,
          deaths: 0,
          vehicleId: null,
          vehicleSeat: null,
          turretId: null,
          inMatch: p.inMatch !== false,
          micActive: Boolean(p.micActive),
        };
        this.players.set(this.playerId, initialRecord);

        this.mapId = p.mapId;
        this.matchMode = p.matchMode;
        this.teamSize = p.teamSize;
        this.scoreLimit = ([25, 50, 75].includes(p.scoreLimit) ? p.scoreLimit : 50) as 25 | 50 | 75;
        this.botFill = p.botFill;
        this.blueScore = 0;
        this.redScore = 0;
        this.winnerName = null;
        this.zombieWave = 1;
        this.timeRemaining = 360;

        // Announce presence AFTER SUBACK so host_sync is guaranteed to arrive
        conn.publish(
          this.getRoomTopic(),
          JSON.stringify({
            type: 'join_req',
            playerId: this.playerId,
            joinOrderKey: this.joinOrderKey,
            username: cleanName,
            team: initialRecord.team,
            weaponId: initialRecord.weaponId,
            mapId: p.mapId,
            matchMode: p.matchMode,
            teamSize: p.teamSize,
            scoreLimit: this.scoreLimit,
            botFill: p.botFill,
            inMatch: initialRecord.inMatch,
            micActive: initialRecord.micActive,
          })
        );

        // Wait for an existing host to sync us (handles up to ~550ms RTT); otherwise become initial host
        this.joinWaitTimer = window.setTimeout(() => {
          if (!this.joinedEmitted) {
            this.finalizeJoin();
          }
        }, 1200);

        this.hostTickTimer = window.setInterval(() => this.onHostSecondTick(), 1000);
        this.snapshotTickTimer = window.setInterval(() => {
          if (this.isHost()) this.publishSnapshot();
        }, 120);
        this.dirTickTimer = window.setInterval(() => {
          if (this.isHost()) this.publishDirectoryEntry();
        }, 5000);
      },
      onPong: (ms) => {
        this.pingMs = ms;
        if (this.connected) {
          this.callbacks.onConnectionChange?.(true, 'connected', ms);
        }
      },
      onMessage: (_topic, payload) => {
        this.handleMessage(payload);
      },
      onClose: () => {
        if (this.conn !== conn) return;
        this.conn = null;
        this.clearTimers();
        this.pingMs = null;
        this.consecutiveFailures += 1;
        if (!this.manualDisconnect && this.joinParams) {
          const nextStatus: MultiplayerStatus =
            this.consecutiveFailures >= 3 ? 'unavailable' : 'reconnecting';
          this.emitStatus(false, nextStatus);
          const delay = Math.min(8000, 1200 * Math.pow(1.6, Math.min(4, this.consecutiveFailures - 1)));
          this.reconnectTimer = window.setTimeout(() => {
            if (!this.manualDisconnect && this.joinParams) {
              this.openConnection();
            }
          }, delay);
        } else {
          this.emitStatus(false, 'idle');
        }
      },
    });

    this.conn = conn;
    conn.connect(0);
  }

  private finalizeJoin(force = false) {
    if (this.joinedEmitted && !force) return;
    this.joinedEmitted = true;
    const self = this.players.get(this.playerId);
    const visibleHistory = this.chatHistory.filter(
      (m) => m.channel !== 'team' || m.senderTeam === (self?.team || 'blue')
    );
    const info: JoinedRoomInfo = {
      playerId: this.playerId,
      team: self?.team || 'blue',
      roomId: this.roomId,
      mapId: this.mapId,
      matchMode: this.matchMode,
      teamSize: this.teamSize,
      scoreLimit: this.scoreLimit,
      botFill: this.botFill,
      destroyedWalls: Array.from(this.destroyedWalls),
      destroyedBarrels: Array.from(this.destroyedBarrels),
      destroyedMounts: Array.from(this.destroyedMounts),
      trenches: this.trenches.slice(),
      chatHistory: visibleHistory,
    };
    this.callbacks.onJoined?.(info);
    this.emitLocalSnapshot();
    if (this.isHost()) {
      this.publishDirectoryEntry();
    }
  }

  private getCommsPeers(): CommsPeerInfo[] {
    return Array.from(this.players.values()).map((p) => ({
      id: p.id,
      username: p.username,
      team: p.team,
      inMatch: p.inMatch !== false,
      micActive: Boolean(p.micActive),
    }));
  }

  private emitLocalSnapshot() {
    const all = Array.from(this.players.values());
    const snapshot: RoomSnapshotMsg = {
      type: 'room_snapshot',
      roomId: this.roomId,
      mapId: this.mapId,
      matchMode: this.matchMode,
      teamSize: this.teamSize,
      scoreLimit: this.scoreLimit,
      botFill: this.botFill,
      blueScore: this.blueScore,
      redScore: this.redScore,
      winnerName: this.winnerName,
      zombieWave: this.zombieWave,
      timeRemaining: this.timeRemaining,
      players: all.filter((p) => p.inMatch !== false),
      commsPeers: this.getCommsPeers(),
      vehicles: Array.from(this.vehicles.values()),
    };
    this.callbacks.onSnapshot?.(snapshot);
  }

  private publishSnapshot() {
    if (!this.conn?.connected) return;
    const all = Array.from(this.players.values());
    this.conn.publish(
      this.getRoomTopic(),
      JSON.stringify({
        type: 'room_snapshot',
        hostId: this.playerId,
        roomId: this.roomId,
        mapId: this.mapId,
        matchMode: this.matchMode,
        teamSize: this.teamSize,
        scoreLimit: this.scoreLimit,
        botFill: this.botFill,
        blueScore: this.blueScore,
        redScore: this.redScore,
        winnerName: this.winnerName,
        zombieWave: this.zombieWave,
        timeRemaining: this.timeRemaining,
        players: all.filter((p) => p.inMatch !== false),
        commsPeers: this.getCommsPeers(),
        vehicles: Array.from(this.vehicles.values()),
      })
    );
  }

  private publishDirectoryEntry(clear = false) {
    if (!this.conn?.connected) return;
    if (this.roomId === 'LOBBY-LOUNGE' || this.roomId.startsWith('LOUNGE-')) return;
    if (clear) {
      this.conn.publish(this.getDirTopic(), '', true);
      return;
    }
    let blueCount = 0;
    let redCount = 0;
    let combatCount = 0;
    for (const p of this.players.values()) {
      if (p.inMatch !== false) {
        combatCount++;
        if (p.team === 'blue') blueCount++;
        else redCount++;
      }
    }
    const maxHumans = this.matchMode === 'zombies' ? Math.max(4, this.teamSize) : this.teamSize * 2;
    const summary: StoredDirEntry = {
      roomId: this.roomId,
      mapId: this.mapId,
      matchMode: this.matchMode,
      teamSize: this.teamSize,
      scoreLimit: this.scoreLimit,
      botFill: this.botFill,
      humanCount: combatCount > 0 ? combatCount : this.players.size,
      blueCount,
      redCount,
      maxHumans,
      blueScore: this.blueScore,
      redScore: this.redScore,
      zombieWave: this.zombieWave,
      hostId: this.playerId,
      updatedAt: Date.now(),
    };
    this.conn.publish(this.getDirTopic(), JSON.stringify(summary), true);
    dirCache = null;
  }

  private onHostSecondTick() {
    const now = Date.now();
    const self = this.players.get(this.playerId);
    if (self) self.lastSeenAt = now;

    // Prune timed-out remote peers
    let pruned = false;
    for (const [pid, rec] of this.players.entries()) {
      if (pid !== this.playerId && now - rec.lastSeenAt > PLAYER_STALE_MS) {
        this.removePlayerFromVehicleSeats(pid);
        this.players.delete(pid);
        pruned = true;
      }
    }

    if (this.isHost()) {
      if (!this.winnerName && this.matchMode !== 'zombies') {
        this.timeRemaining = Math.max(0, this.timeRemaining - 1);
        if (this.timeRemaining === 0) {
          if (this.matchMode === 'tdm') {
            this.winnerName =
              this.blueScore > this.redScore
                ? 'Vanguard'
                : this.redScore > this.blueScore
                ? 'Syndicate'
                : 'Draw';
          } else {
            const top = Array.from(this.players.values()).sort((a, b) => b.kills - a.kills)[0];
            this.winnerName = top ? top.username : 'Draw';
          }
          this.publishSnapshot();
        }
      }
      if (pruned) {
        this.publishSnapshot();
        this.publishDirectoryEntry();
      }
    } else if (pruned) {
      this.emitLocalSnapshot();
    }
  }

  private removePlayerFromVehicleSeats(pid: string) {
    for (const v of this.vehicles.values()) {
      for (const [seatKey, occupantId] of Object.entries(v.seats)) {
        if (occupantId === pid) {
          delete v.seats[Number(seatKey)];
        }
      }
    }
  }

  private assignBalancedTeam(requested: TeamId): TeamId {
    if (this.matchMode === 'zombies') return 'blue';
    if (this.matchMode === 'tdm') {
      let blues = 0;
      let reds = 0;
      for (const p of this.players.values()) {
        if (p.team === 'blue') blues++;
        else reds++;
      }
      if (requested === 'blue' && blues > reds + 1) return 'red';
      if (requested === 'red' && reds > blues + 1) return 'blue';
    }
    return requested;
  }

  private handleMessage(raw: string) {
    let msg: Record<string, any>;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (!msg || typeof msg.type !== 'string') return;

    const senderId = String(msg.playerId || '');
    const now = Date.now();
    if (senderId && this.players.has(senderId)) {
      this.players.get(senderId)!.lastSeenAt = now;
    }

    if (msg.type === 'join_req') {
      if (!senderId || senderId === this.playerId) return;
      const existing = this.players.get(senderId);
      const assignedTeam = existing ? existing.team : this.assignBalancedTeam(msg.team === 'red' ? 'red' : 'blue');
      const rec: RelayPlayerRecord = existing || {
        id: senderId,
        joinOrderKey: String(msg.joinOrderKey || `9:${senderId}`),
        lastSeenAt: now,
        username: String(msg.username || 'Vanguard').slice(0, 18),
        team: assignedTeam,
        weaponId: (msg.weaponId || 'm4a1') as WeaponId,
        gunGameTier: 0,
        x: 0,
        y: 1.7,
        z: 0,
        yaw: 0,
        pitch: 0,
        vx: 0,
        vz: 0,
        health: 100,
        alive: true,
        kills: 0,
        deaths: 0,
        vehicleId: null,
        vehicleSeat: null,
        turretId: null,
        inMatch: msg.inMatch !== false,
        micActive: Boolean(msg.micActive),
      };
      rec.inMatch = msg.inMatch !== false;
      if (msg.micActive !== undefined) rec.micActive = Boolean(msg.micActive);
      rec.lastSeenAt = now;
      this.players.set(senderId, rec);

      if (this.isHost()) {
        this.conn?.publish(
          this.getRoomTopic(),
          JSON.stringify({
            type: 'host_sync',
            targetId: senderId,
            assignedTeam: rec.team,
            mapId: this.mapId,
            matchMode: this.matchMode,
            teamSize: this.teamSize,
            scoreLimit: this.scoreLimit,
            botFill: this.botFill,
            blueScore: this.blueScore,
            redScore: this.redScore,
            winnerName: this.winnerName,
            zombieWave: this.zombieWave,
            timeRemaining: this.timeRemaining,
            players: Array.from(this.players.values()),
            vehicles: Array.from(this.vehicles.values()),
            destroyedWalls: Array.from(this.destroyedWalls),
            destroyedBarrels: Array.from(this.destroyedBarrels),
            destroyedMounts: Array.from(this.destroyedMounts),
            trenches: this.trenches,
            chatHistory: this.chatHistory.filter((m) => m.channel !== 'team' || m.senderTeam === rec.team),
          })
        );
        this.publishSnapshot();
        this.publishDirectoryEntry();
      }
      return;
    }

    if (msg.type === 'host_sync') {
      if (msg.targetId !== this.playerId) return;
      this.mapId = msg.mapId || this.mapId;
      this.matchMode = msg.matchMode || this.matchMode;
      this.teamSize = msg.teamSize || this.teamSize;
      this.scoreLimit = msg.scoreLimit || this.scoreLimit;
      this.botFill = msg.botFill !== false;
      this.blueScore = Number(msg.blueScore) || 0;
      this.redScore = Number(msg.redScore) || 0;
      this.winnerName = msg.winnerName ?? null;
      this.zombieWave = Number(msg.zombieWave) || 1;
      this.timeRemaining = Number(msg.timeRemaining) || 360;

      if (Array.isArray(msg.players)) {
        for (const p of msg.players as RelayPlayerRecord[]) {
          if (p && p.id) {
            if (p.id === this.playerId) {
              const self = this.players.get(this.playerId);
              if (self && msg.assignedTeam) self.team = msg.assignedTeam;
            } else {
              this.players.set(p.id, { ...p, lastSeenAt: now });
            }
          }
        }
      }
      if (Array.isArray(msg.vehicles)) {
        for (const v of msg.vehicles as RemoteVehicleState[]) {
          if (v && v.id) this.vehicles.set(v.id, v);
        }
      }
      if (Array.isArray(msg.destroyedWalls)) {
        msg.destroyedWalls.forEach((id: string) => this.destroyedWalls.add(id));
      }
      if (Array.isArray(msg.destroyedBarrels)) {
        msg.destroyedBarrels.forEach((id: string) => this.destroyedBarrels.add(id));
      }
      if (Array.isArray(msg.destroyedMounts)) {
        msg.destroyedMounts.forEach((id: string) => this.destroyedMounts.add(id));
      }
      if (Array.isArray(msg.trenches)) {
        this.trenches = msg.trenches;
      }
      if (Array.isArray(msg.chatHistory)) {
        this.chatHistory = msg.chatHistory;
      }

      if (this.joinWaitTimer !== null) {
        window.clearTimeout(this.joinWaitTimer);
        this.joinWaitTimer = null;
      }
      this.finalizeJoin();
      return;
    }

    if (msg.type === 'leave') {
      if (!senderId || senderId === this.playerId) return;
      this.removePlayerFromVehicleSeats(senderId);
      this.players.delete(senderId);
      if (this.isHost()) {
        this.publishSnapshot();
        this.publishDirectoryEntry();
      } else {
        this.emitLocalSnapshot();
      }
      return;
    }

    if (msg.type === 'room_snapshot') {
      if (msg.hostId === this.playerId) return;
      this.blueScore = Number(msg.blueScore) || 0;
      this.redScore = Number(msg.redScore) || 0;
      this.winnerName = msg.winnerName ?? null;
      this.zombieWave = Number(msg.zombieWave) || 1;
      this.timeRemaining = Number(msg.timeRemaining) || 0;
      if (Array.isArray(msg.commsPeers)) {
        for (const cp of msg.commsPeers as CommsPeerInfo[]) {
          if (!cp?.id || cp.id === this.playerId) continue;
          const prev = this.players.get(cp.id);
          if (prev) {
            prev.username = cp.username;
            prev.team = cp.team;
            prev.inMatch = cp.inMatch;
            prev.micActive = cp.micActive;
            prev.lastSeenAt = now;
          }
        }
      }
      if (Array.isArray(msg.players)) {
        for (const p of msg.players as RelayPlayerRecord[]) {
          if (!p?.id) continue;
          if (p.id !== this.playerId) {
            const prev = this.players.get(p.id);
            this.players.set(p.id, {
              ...p,
              inMatch: p.inMatch !== false,
              micActive: prev?.micActive ?? p.micActive ?? false,
              joinOrderKey: p.joinOrderKey || prev?.joinOrderKey || `5:${p.id}`,
              lastSeenAt: now,
            });
          } else {
            const self = this.players.get(this.playerId);
            if (self) {
              self.kills = p.kills;
              self.deaths = p.deaths;
              self.gunGameTier = p.gunGameTier;
            }
          }
        }
      }
      if (Array.isArray(msg.vehicles)) {
        for (const v of msg.vehicles as RemoteVehicleState[]) {
          if (v?.id) this.vehicles.set(v.id, v);
        }
      }
      this.callbacks.onSnapshot?.(msg as RoomSnapshotMsg);
      return;
    }

    if (msg.type === 'comms_meta') {
      if (!senderId || senderId === this.playerId) return;
      const p = this.players.get(senderId);
      if (p) {
        if (msg.username !== undefined) p.username = String(msg.username).slice(0, 18);
        if (msg.team === 'blue' || msg.team === 'red') p.team = msg.team;
        if (msg.inMatch !== undefined) p.inMatch = Boolean(msg.inMatch);
        if (msg.micActive !== undefined) p.micActive = Boolean(msg.micActive);
        p.lastSeenAt = now;
        this.emitLocalSnapshot();
      }
      return;
    }

    if (msg.type === 'remote_chat') {
      const self = this.players.get(this.playerId);
      const chatMsg = msg as unknown as ChatMessage;
      if (chatMsg.channel === 'team' && self && chatMsg.senderTeam !== self.team) {
        return;
      }
      if (!this.chatHistory.some((m) => m.id === chatMsg.id)) {
        this.chatHistory.push(chatMsg);
        if (this.chatHistory.length > 50) this.chatHistory.shift();
      }
      this.callbacks.onRemoteChat?.(chatMsg);
      return;
    }

    if (msg.type === 'rtc_signal') {
      if (msg.targetId !== this.playerId || msg.fromId === this.playerId) return;
      this.callbacks.onRtcSignal?.(msg as unknown as RtcSignalMsg);
      return;
    }

    if (msg.type === 'state') {
      if (!senderId || senderId === this.playerId) return;
      const p = this.players.get(senderId);
      if (p) {
        p.x = Number(msg.x) || 0;
        p.y = Number(msg.y) || 0;
        p.z = Number(msg.z) || 0;
        p.yaw = Number(msg.yaw) || 0;
        p.pitch = Number(msg.pitch) || 0;
        p.vx = Number(msg.vx) || 0;
        p.vz = Number(msg.vz) || 0;
        if (msg.weaponId) p.weaponId = msg.weaponId;
        if (typeof msg.gunGameTier === 'number') p.gunGameTier = msg.gunGameTier;
        if (!p.alive && msg.alive === true) p.health = 100;
        p.alive = Boolean(msg.alive);
        p.vehicleId = msg.vehicleId ?? null;
        p.vehicleSeat = typeof msg.vehicleSeat === 'number' ? msg.vehicleSeat : null;
        p.turretId = msg.turretId ?? null;
        if (p.vehicleId && msg.vt) {
          let v = this.vehicles.get(p.vehicleId);
          if (!v) {
            v = {
              id: p.vehicleId,
              x: Number(msg.vt.x) || 0,
              y: Number(msg.vt.y) || 0,
              z: Number(msg.vt.z) || 0,
              yaw: Number(msg.vt.yaw) || 0,
              speed: Number(msg.vt.speed) || 0,
              turretYaw: Number(msg.vt.turretYaw) || 0,
              turretPitch: Number(msg.vt.turretPitch) || 0,
              health: Number(msg.vt.health) || 100,
              destroyed: Boolean(msg.vt.destroyed),
              seats: {},
            };
            this.vehicles.set(p.vehicleId, v);
          } else {
            v.x = Number(msg.vt.x) || 0;
            v.y = Number(msg.vt.y) || 0;
            v.z = Number(msg.vt.z) || 0;
            v.yaw = Number(msg.vt.yaw) || 0;
            v.speed = Number(msg.vt.speed) || 0;
            if (msg.vt.turretYaw !== undefined) v.turretYaw = Number(msg.vt.turretYaw) || 0;
            if (msg.vt.turretPitch !== undefined) v.turretPitch = Number(msg.vt.turretPitch) || 0;
            v.health = Number(msg.vt.health) || 0;
            v.destroyed = Boolean(msg.vt.destroyed);
          }
          if (p.vehicleSeat !== null) v.seats[p.vehicleSeat] = senderId;
        }
        if (typeof msg.zombieWave === 'number' && msg.zombieWave > this.zombieWave) {
          this.zombieWave = msg.zombieWave;
        }
        if (!this.isHost()) {
          this.emitLocalSnapshot();
        }
      }
      return;
    }

    if (msg.type === 'fire') {
      if (senderId === this.playerId) return;
      this.callbacks.onRemoteFire?.({
        type: 'remote_fire',
        playerId: senderId,
        weaponId: msg.weaponId,
        ox: Number(msg.ox) || 0,
        oy: Number(msg.oy) || 0,
        oz: Number(msg.oz) || 0,
        dx: Number(msg.dx) || 0,
        dy: Number(msg.dy) || 0,
        dz: Number(msg.dz) || 0,
        kind: msg.kind || 'bullet',
      } as RemoteFireMsg);
      return;
    }

    if (msg.type === 'hit') {
      if (!this.isHost() || this.winnerName) return;
      const attacker = this.players.get(senderId);
      const target = this.players.get(String(msg.targetId || ''));
      if (!attacker || !target || !target.alive) return;
      if (this.matchMode === 'tdm' && attacker.team === target.team) return;
      if (this.matchMode === 'zombies') return;

      const dmg = Math.max(1, Math.min(400, Number(msg.damage) || 0));
      target.health = Math.max(0, target.health - dmg);
      const killed = target.health <= 0;
      if (killed) {
        target.alive = false;
        target.deaths += 1;
        attacker.kills += 1;
        if (this.matchMode === 'tdm') {
          if (attacker.team === 'blue') this.blueScore += 1;
          else this.redScore += 1;
          if (this.blueScore >= this.scoreLimit) this.winnerName = 'Vanguard';
          else if (this.redScore >= this.scoreLimit) this.winnerName = 'Syndicate';
        } else if (this.matchMode === 'ffa') {
          if (attacker.kills >= this.scoreLimit) this.winnerName = attacker.username;
        } else if (this.matchMode === 'gun_game') {
          attacker.gunGameTier = Math.min(18, attacker.gunGameTier + 1);
          if (attacker.gunGameTier >= 18) this.winnerName = attacker.username;
        }
      }

      const dmgMsg = {
        type: 'remote_damage' as const,
        attackerId: attacker.id,
        attackerName: attacker.username,
        attackerTeam: attacker.team,
        targetId: target.id,
        damage: dmg,
        killed,
        isHeadshot: Boolean(msg.isHeadshot),
        weaponShort: String(msg.weaponShort || 'WEP'),
      };
      this.conn?.publish(this.getRoomTopic(), JSON.stringify(dmgMsg));
      this.callbacks.onRemoteDamage?.(dmgMsg);
      this.publishSnapshot();
      return;
    }

    if (msg.type === 'remote_damage') {
      if (this.isHost()) return;
      this.callbacks.onRemoteDamage?.(msg as any);
      return;
    }

    if (msg.type === 'bot_kill') {
      if (!this.isHost() || this.winnerName) return;
      const killer = this.players.get(senderId);
      if (this.matchMode === 'zombies') {
        this.blueScore += 1;
        if (typeof msg.zombieWave === 'number' && msg.zombieWave > this.zombieWave) {
          this.zombieWave = msg.zombieWave;
        }
      } else if (this.matchMode === 'tdm') {
        if (msg.team === 'blue') this.blueScore += 1;
        else if (msg.team === 'red') this.redScore += 1;
        if (this.blueScore >= this.scoreLimit) this.winnerName = 'Vanguard';
        else if (this.redScore >= this.scoreLimit) this.winnerName = 'Syndicate';
      } else if (this.matchMode === 'ffa' && killer) {
        killer.kills += 1;
        if (killer.kills >= this.scoreLimit) this.winnerName = killer.username;
      } else if (this.matchMode === 'gun_game' && killer) {
        killer.kills += 1;
        if (typeof msg.gunGameTier === 'number') {
          killer.gunGameTier = Math.min(18, msg.gunGameTier);
        }
        if (killer.gunGameTier >= 18) this.winnerName = killer.username;
      }
      this.publishSnapshot();
      return;
    }

    if (msg.type === 'vehicle_interact') {
      const vid = String(msg.vehicleId || '');
      let v = this.vehicles.get(vid);
      if (!v) {
        v = {
          id: vid,
          x: 0,
          y: 0,
          z: 0,
          yaw: 0,
          speed: 0,
          turretYaw: 0,
          turretPitch: 0,
          health: 100,
          destroyed: false,
          seats: {},
        };
        this.vehicles.set(vid, v);
      }
      if (msg.action === 'enter') {
        const seat = Number(msg.seat) || 0;
        if (!v.seats[seat]) {
          this.removePlayerFromVehicleSeats(senderId);
          v.seats[seat] = senderId;
          const p = this.players.get(senderId);
          if (p) {
            p.vehicleId = vid;
            p.vehicleSeat = seat;
          }
        }
      } else {
        this.removePlayerFromVehicleSeats(senderId);
        const p = this.players.get(senderId);
        if (p) {
          p.vehicleId = null;
          p.vehicleSeat = null;
        }
      }
      if (this.isHost()) this.publishSnapshot();
      return;
    }

    if (msg.type === 'airstrike' && senderId !== this.playerId) {
      const p = this.players.get(senderId);
      this.callbacks.onRemoteAirstrike?.({
        type: 'remote_airstrike',
        playerId: senderId,
        team: p?.team || 'blue',
        tx: Number(msg.tx) || 0,
        ty: Number(msg.ty) || 0,
        tz: Number(msg.tz) || 0,
        yaw: Number(msg.yaw) || 0,
      });
      return;
    }

    if (msg.type === 'grenade' && senderId !== this.playerId) {
      const p = this.players.get(senderId);
      this.callbacks.onRemoteGrenade?.({
        type: 'remote_grenade',
        playerId: senderId,
        team: p?.team || 'blue',
        x: Number(msg.x) || 0,
        y: Number(msg.y) || 0,
        z: Number(msg.z) || 0,
        vx: Number(msg.vx) || 0,
        vy: Number(msg.vy) || 0,
        vz: Number(msg.vz) || 0,
        fuse: Number(msg.fuse) || 1.6,
      });
      return;
    }

    if (msg.type === 'wall_hit') {
      const wallId = String(msg.wallId || '');
      if ((Number(msg.damage) || 0) >= 999) this.destroyedWalls.add(wallId);
      if (senderId !== this.playerId) {
        this.callbacks.onRemoteWallDamage?.({
          type: 'remote_wall_damage',
          playerId: senderId,
          wallId,
          damage: Number(msg.damage) || 0,
        });
      }
      return;
    }

    if (msg.type === 'barrel_hit') {
      const barrelId = String(msg.barrelId || '');
      if ((Number(msg.damage) || 0) >= 999) this.destroyedBarrels.add(barrelId);
      if (senderId !== this.playerId) {
        this.callbacks.onRemoteBarrelDamage?.({
          type: 'remote_barrel_damage',
          playerId: senderId,
          barrelId,
          damage: Number(msg.damage) || 0,
        });
      }
      return;
    }

    if (msg.type === 'mount_destroy') {
      const mountId = String(msg.mountId || '');
      this.destroyedMounts.add(mountId);
      if (senderId !== this.playerId) {
        this.callbacks.onRemoteMountDestroy?.({
          type: 'remote_mount_destroy',
          playerId: senderId,
          mountId,
        });
      }
      return;
    }

    if (msg.type === 'mount_repair') {
      const mountId = String(msg.mountId || '');
      this.destroyedMounts.delete(mountId);
      if (senderId !== this.playerId) {
        this.callbacks.onRemoteMountRepair?.({
          type: 'remote_mount_repair',
          playerId: senderId,
          mountId,
        });
      }
      return;
    }

    if (msg.type === 'belt_pickup' && senderId !== this.playerId) {
      this.callbacks.onRemoteBeltPickup?.({
        type: 'remote_belt_pickup',
        playerId: senderId,
        beltId: String(msg.beltId || ''),
      });
      return;
    }

    if (msg.type === 'trench_dig') {
      if (senderId === this.playerId) return;
      const trench = {
        x: Number(msg.x) || 0,
        y: Number(msg.y) || 0,
        z: Number(msg.z) || 0,
        yaw: Number(msg.yaw) || 0,
      };
      this.trenches.push(trench);
      if (this.trenches.length > 16) this.trenches.shift();
      this.callbacks.onRemoteTrenchDig?.({
        type: 'remote_trench_dig',
        playerId: senderId,
        ...trench,
      });
    }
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
    const self = this.players.get(this.playerId);
    if (self) {
      self.x = payload.x;
      self.y = payload.y;
      self.z = payload.z;
      self.yaw = payload.yaw;
      self.pitch = payload.pitch;
      self.vx = payload.vx;
      self.vz = payload.vz;
      self.weaponId = payload.weaponId;
      if (typeof payload.gunGameTier === 'number') self.gunGameTier = payload.gunGameTier;
      if (!self.alive && payload.alive) self.health = 100;
      self.alive = payload.alive;
      self.vehicleId = payload.vehicleId;
      self.vehicleSeat = payload.vehicleSeat;
      self.turretId = payload.turretId;
      self.lastSeenAt = Date.now();
      if (payload.vehicleId && payload.vehicleTransform) {
        const vt = payload.vehicleTransform;
        let v = this.vehicles.get(payload.vehicleId);
        if (!v) {
          v = {
            id: payload.vehicleId,
            x: vt.x,
            y: vt.y,
            z: vt.z,
            yaw: vt.yaw,
            speed: vt.speed,
            turretYaw: vt.turretYaw,
            turretPitch: vt.turretPitch,
            health: vt.health,
            destroyed: vt.destroyed,
            seats: {},
          };
          this.vehicles.set(payload.vehicleId, v);
        } else {
          v.x = vt.x;
          v.y = vt.y;
          v.z = vt.z;
          v.yaw = vt.yaw;
          v.speed = vt.speed;
          v.turretYaw = vt.turretYaw;
          v.turretPitch = vt.turretPitch;
          v.health = vt.health;
          v.destroyed = vt.destroyed;
        }
        if (payload.vehicleSeat !== null) v.seats[payload.vehicleSeat] = this.playerId;
      }
    }

    if (!this.conn?.connected) return;
    const compact: Record<string, unknown> = {
      type: 'state',
      playerId: this.playerId,
      x: r2(payload.x),
      y: r2(payload.y),
      z: r2(payload.z),
      yaw: r3(payload.yaw),
      pitch: r3(payload.pitch),
      vx: r2(payload.vx),
      vz: r2(payload.vz),
      weaponId: payload.weaponId,
      gunGameTier: payload.gunGameTier,
      zombieWave: payload.zombieWave,
      alive: payload.alive,
      vehicleId: payload.vehicleId,
      vehicleSeat: payload.vehicleSeat,
      turretId: payload.turretId,
    };
    if (payload.vehicleTransform) {
      const vt = payload.vehicleTransform;
      compact.vt = {
        x: r2(vt.x),
        y: r2(vt.y),
        z: r2(vt.z),
        yaw: r3(vt.yaw),
        speed: r2(vt.speed),
        turretYaw: r3(vt.turretYaw),
        turretPitch: r3(vt.turretPitch),
        health: Math.round(vt.health),
        destroyed: vt.destroyed,
      };
    }
    this.conn.publish(this.getRoomTopic(), JSON.stringify(compact));
  }

  public sendFire(payload: Omit<RemoteFireMsg, 'type' | 'playerId'>) {
    if (!this.conn?.connected) return;
    this.conn.publish(
      this.getRoomTopic(),
      JSON.stringify({
        type: 'fire',
        playerId: this.playerId,
        weaponId: payload.weaponId,
        ox: r2(payload.ox),
        oy: r2(payload.oy),
        oz: r2(payload.oz),
        dx: r3(payload.dx),
        dy: r3(payload.dy),
        dz: r3(payload.dz),
        kind: payload.kind,
      })
    );
  }

  public sendHit(payload: { targetId: string; damage: number; isHeadshot: boolean; weaponShort: string }) {
    if (!this.conn?.connected) return;
    const evt = { type: 'hit', playerId: this.playerId, ...payload };
    if (this.isHost()) {
      this.handleMessage(JSON.stringify(evt));
    } else {
      this.conn.publish(this.getRoomTopic(), JSON.stringify(evt));
    }
  }

  public sendBotKill(team: TeamId, gunGameTier?: number, zombieWave?: number) {
    if (!this.conn?.connected) return;
    const evt = { type: 'bot_kill', playerId: this.playerId, team, gunGameTier, zombieWave };
    if (this.isHost()) {
      this.handleMessage(JSON.stringify(evt));
    } else {
      this.conn.publish(this.getRoomTopic(), JSON.stringify(evt));
    }
  }

  public sendVehicleInteract(action: 'enter' | 'exit', vehicleId: string, seat?: number) {
    if (!this.conn?.connected) return;
    const evt = { type: 'vehicle_interact', playerId: this.playerId, action, vehicleId, seat };
    this.handleMessage(JSON.stringify(evt));
    this.conn.publish(this.getRoomTopic(), JSON.stringify(evt));
  }

  public sendAirstrike(tx: number, ty: number, tz: number, yaw: number) {
    this.conn?.publish(
      this.getRoomTopic(),
      JSON.stringify({ type: 'airstrike', playerId: this.playerId, tx: r2(tx), ty: r2(ty), tz: r2(tz), yaw: r3(yaw) })
    );
  }

  public sendGrenade(x: number, y: number, z: number, vx: number, vy: number, vz: number, fuse: number) {
    this.conn?.publish(
      this.getRoomTopic(),
      JSON.stringify({
        type: 'grenade',
        playerId: this.playerId,
        x: r2(x),
        y: r2(y),
        z: r2(z),
        vx: r2(vx),
        vy: r2(vy),
        vz: r2(vz),
        fuse,
      })
    );
  }

  public sendWallDamage(wallId: string, damage: number) {
    if (damage >= 999) this.destroyedWalls.add(wallId);
    this.conn?.publish(
      this.getRoomTopic(),
      JSON.stringify({ type: 'wall_hit', playerId: this.playerId, wallId, damage })
    );
  }

  public sendBarrelDamage(barrelId: string, damage: number) {
    if (damage >= 999) this.destroyedBarrels.add(barrelId);
    this.conn?.publish(
      this.getRoomTopic(),
      JSON.stringify({ type: 'barrel_hit', playerId: this.playerId, barrelId, damage })
    );
  }

  public sendMountDestroy(mountId: string) {
    this.destroyedMounts.add(mountId);
    this.conn?.publish(
      this.getRoomTopic(),
      JSON.stringify({ type: 'mount_destroy', playerId: this.playerId, mountId })
    );
  }

  public sendMountRepair(mountId: string) {
    this.destroyedMounts.delete(mountId);
    this.conn?.publish(
      this.getRoomTopic(),
      JSON.stringify({ type: 'mount_repair', playerId: this.playerId, mountId })
    );
  }

  public sendBeltPickup(beltId: string) {
    this.conn?.publish(
      this.getRoomTopic(),
      JSON.stringify({ type: 'belt_pickup', playerId: this.playerId, beltId })
    );
  }

  public sendTrenchDig(x: number, y: number, z: number, yaw: number) {
    const t = { x: r2(x), y: r2(y), z: r2(z), yaw: r3(yaw) };
    this.trenches.push(t);
    if (this.trenches.length > 16) this.trenches.shift();
    this.conn?.publish(
      this.getRoomTopic(),
      JSON.stringify({ type: 'trench_dig', playerId: this.playerId, ...t })
    );
  }

  public sendCommsMeta(meta: {
    username?: string;
    team?: TeamId;
    inMatch?: boolean;
    micActive?: boolean;
  }) {
    const self = this.players.get(this.playerId);
    if (self) {
      if (meta.username !== undefined) self.username = meta.username.slice(0, 18);
      if (meta.team !== undefined) self.team = meta.team;
      if (meta.inMatch !== undefined) self.inMatch = meta.inMatch;
      if (meta.micActive !== undefined) self.micActive = meta.micActive;
    }
    this.emitLocalSnapshot();
    this.conn?.publish(
      this.getRoomTopic(),
      JSON.stringify({ type: 'comms_meta', playerId: this.playerId, ...meta })
    );
  }

  public sendChat(text: string, channel: ChatChannel = 'room') {
    const now = Date.now();
    if (now - this.lastChatAt < 300) return;
    const cleanText = String(text || '')
      .replace(/[\u0000-\u001F\u007F]/g, ' ')
      .trim()
      .slice(0, 240);
    if (!cleanText) return;
    this.lastChatAt = now;
    const self = this.players.get(this.playerId);
    const ch: ChatChannel =
      channel === 'team' ? 'team' : this.roomId === 'LOBBY-LOUNGE' ? 'lounge' : 'room';
    const chatMsg: ChatMessage = {
      id: `c-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      roomId: this.roomId,
      senderId: this.playerId,
      senderName: self?.username || this.joinParams?.username || 'Vanguard',
      senderTeam: self?.team || this.joinParams?.team || 'blue',
      channel: ch,
      text: cleanText,
      timestamp: now,
    };
    this.chatHistory.push(chatMsg);
    if (this.chatHistory.length > 50) this.chatHistory.shift();
    this.callbacks.onRemoteChat?.(chatMsg);
    this.conn?.publish(this.getRoomTopic(), JSON.stringify({ type: 'remote_chat', ...chatMsg }));
  }

  public sendRtcSignal(targetId: string, signalType: 'offer' | 'answer' | 'ice', payload: unknown) {
    if (!this.conn?.connected || !targetId) return;
    this.conn.publish(
      this.getRoomTopic(),
      JSON.stringify({
        type: 'rtc_signal',
        fromId: this.playerId,
        targetId,
        signalType,
        payload,
      })
    );
  }

  public disconnect(emitIdle = true) {
    this.manualDisconnect = true;
    this.clearTimers();
    if (this.conn?.connected) {
      this.conn.publish(this.getRoomTopic(), JSON.stringify({ type: 'leave', playerId: this.playerId }));
      if (this.players.size <= 1) {
        this.publishDirectoryEntry(true);
      }
    }
    if (this.conn) {
      this.conn.close(true);
      this.conn = null;
    }
    this.players.clear();
    this.pingMs = null;
    if (emitIdle) {
      this.joinParams = null;
      this.emitStatus(false, 'idle');
    }
  }
}
