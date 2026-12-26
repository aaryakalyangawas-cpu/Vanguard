import express from 'express';
import http from 'http';
import fs from 'fs';
import path from 'path';
import { WebSocketServer, WebSocket } from 'ws';

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const DATA_DIR = path.resolve(process.cwd(), '.data');
const ACCOUNTS_FILE = path.join(DATA_DIR, 'accounts.json');

interface StoredAccount {
  id: string;
  email: string;
  username: string;
  kills: number;
  deaths: number;
  matches: number;
  createdAt: number;
}

type MatchMode = 'tdm' | 'ffa' | 'gun_game' | 'zombies';

interface RoomPlayer {
  id: string;
  ws: WebSocket;
  username: string;
  team: 'blue' | 'red';
  weaponId: string;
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
  inMatch: boolean;
  micActive: boolean;
  lastChatAt: number;
}

interface RoomChatMessage {
  id: string;
  roomId: string;
  senderId: string;
  senderName: string;
  senderTeam: 'blue' | 'red';
  channel: 'room' | 'team' | 'lounge';
  text: string;
  timestamp: number;
}

interface RoomVehicleState {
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

interface RoomTrench {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

interface MultiplayerRoom {
  roomId: string;
  mapId: string;
  matchMode: MatchMode;
  teamSize: number;
  scoreLimit: number;
  botFill: boolean;
  blueScore: number;
  redScore: number;
  winnerName: string | null;
  zombieWave: number;
  timeRemaining: number;
  players: Map<string, RoomPlayer>;
  vehicles: Map<string, RoomVehicleState>;
  destroyedWalls: Set<string>;
  destroyedBarrels: Set<string>;
  destroyedMounts: Set<string>;
  trenches: RoomTrench[];
  chatHistory: RoomChatMessage[];
  createdAt: number;
}

function ensureDataDir() {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
  } catch {
    // Ignore filesystem errors in read-only sandboxes
  }
}

function loadAccounts(): StoredAccount[] {
  ensureDataDir();
  try {
    if (!fs.existsSync(ACCOUNTS_FILE)) return [];
    const raw = fs.readFileSync(ACCOUNTS_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveAccounts(accounts: StoredAccount[]) {
  ensureDataDir();
  try {
    fs.writeFileSync(ACCOUNTS_FILE, JSON.stringify(accounts, null, 2), 'utf-8');
  } catch {
    // Ignore write failure
  }
}

function sanitizeUsername(raw: unknown): string {
  const s = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_\-. ]/g, '')
    .slice(0, 18);
  return s.length >= 2 ? s : `Operator-${Math.floor(100 + Math.random() * 899)}`;
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json());

  // Allow cross-origin requests from static hosts (e.g., Wasmer Static / Poki CDN) to standalone WS backend
  app.use('/api', (req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') {
      return res.sendStatus(204);
    }
    return next();
  });

  let accounts = loadAccounts();
  const rooms = new Map<string, MultiplayerRoom>();

  // API: Health Check
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      mode: 'stateful-ws',
      wsPath: '/ws',
      uptimeSec: Math.round(process.uptime()),
      rooms: rooms.size,
      accounts: accounts.length,
    });
  });

  // API: Optional Email + Username Account Creation / Sign-In
  app.post('/api/auth/account', (req, res) => {
    const emailRaw = String(req.body?.email || '').trim().toLowerCase();
    const username = sanitizeUsername(req.body?.username);

    if (!emailRaw) {
      return res.json({
        account: {
          id: `guest-${Date.now().toString(36)}`,
          username,
          isGuest: true,
          kills: 0,
          deaths: 0,
          matches: 0,
        },
      });
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailRaw)) {
      return res.status(400).json({ error: 'Please enter a valid email address or leave email blank for Guest.' });
    }

    let existing = accounts.find((a) => a.email === emailRaw);
    if (existing) {
      if (req.body?.username && String(req.body.username).trim().length >= 2) {
        existing.username = username;
        saveAccounts(accounts);
      }
      return res.json({
        account: {
          id: existing.id,
          username: existing.username,
          email: existing.email,
          isGuest: false,
          kills: existing.kills,
          deaths: existing.deaths,
          matches: existing.matches,
        },
      });
    }

    const created: StoredAccount = {
      id: `acc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      email: emailRaw,
      username,
      kills: 0,
      deaths: 0,
      matches: 0,
      createdAt: Date.now(),
    };
    accounts.push(created);
    saveAccounts(accounts);

    return res.json({
      account: {
        id: created.id,
        username: created.username,
        email: created.email,
        isGuest: false,
        kills: created.kills,
        deaths: created.deaths,
        matches: created.matches,
      },
    });
  });

  // API: Update Career Stats
  app.post('/api/auth/stats', (req, res) => {
    const { email, killsDelta, deathsDelta, kills, deaths, skipMatchIncrement } = req.body || {};
    if (!email) return res.json({ ok: true });
    const acc = accounts.find((a) => a.email === String(email).trim().toLowerCase());
    if (!acc) return res.json({ ok: false });
    const kAdd = killsDelta !== undefined ? Number(killsDelta) : Number(kills);
    const dAdd = deathsDelta !== undefined ? Number(deathsDelta) : Number(deaths);
    acc.kills += Math.max(0, Number.isFinite(kAdd) ? kAdd : 0);
    acc.deaths += Math.max(0, Number.isFinite(dAdd) ? dAdd : 0);
    if (!skipMatchIncrement) {
      acc.matches += 1;
    }
    saveAccounts(accounts);
    return res.json({
      ok: true,
      account: {
        id: acc.id,
        username: acc.username,
        email: acc.email,
        isGuest: false,
        kills: acc.kills,
        deaths: acc.deaths,
        matches: acc.matches,
      },
    });
  });

  // API: Active Multiplayer Rooms
  app.get('/api/rooms', (_req, res) => {
    const list = Array.from(rooms.values())
      .filter((r) => r.roomId !== 'LOBBY-LOUNGE' && !r.roomId.startsWith('LOUNGE-'))
      .map((r) => {
        let blueCount = 0;
        let redCount = 0;
        let activeCombatants = 0;
        for (const pl of r.players.values()) {
          if (pl.inMatch) {
            activeCombatants += 1;
            if (pl.team === 'red') redCount += 1;
            else blueCount += 1;
          }
        }
        return {
          roomId: r.roomId,
          mapId: r.mapId,
          matchMode: r.matchMode,
          teamSize: r.teamSize,
          scoreLimit: r.scoreLimit,
          botFill: r.botFill,
          humanCount: activeCombatants > 0 ? activeCombatants : r.players.size,
          blueCount,
          redCount,
          maxHumans: 20,
          blueScore: r.blueScore,
          redScore: r.redScore,
          zombieWave: r.zombieWave,
        };
      });
    res.json({ rooms: list });
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  const broadcastRoom = (room: MultiplayerRoom, payload: unknown, excludeId?: string) => {
    const raw = JSON.stringify(payload);
    for (const [pid, pl] of room.players) {
      if (excludeId && pid === excludeId) continue;
      if (pl.ws.readyState === WebSocket.OPEN) {
        pl.ws.send(raw);
      }
    }
  };

  const removePlayerFromVehicleSeats = (room: MultiplayerRoom, playerId: string) => {
    for (const veh of room.vehicles.values()) {
      for (const [seatKey, occupant] of Object.entries(veh.seats)) {
        if (occupant === playerId) {
          delete veh.seats[Number(seatKey)];
        }
      }
    }
  };

  const broadcastSnapshot = (room: MultiplayerRoom) => {
    const allPlayers = Array.from(room.players.values());
    const players = allPlayers
      .filter((p) => p.inMatch)
      .map((p) => ({
        id: p.id,
        username: p.username,
        team: p.team,
        weaponId: p.weaponId,
        gunGameTier: p.gunGameTier,
        x: p.x,
        y: p.y,
        z: p.z,
        yaw: p.yaw,
        pitch: p.pitch,
        vx: p.vx,
        vz: p.vz,
        health: p.health,
        alive: p.alive,
        kills: p.kills,
        deaths: p.deaths,
        vehicleId: p.vehicleId,
        vehicleSeat: p.vehicleSeat,
        turretId: p.turretId,
      }));
    const commsPeers = allPlayers.map((p) => ({
      id: p.id,
      username: p.username,
      team: p.team,
      inMatch: p.inMatch,
      micActive: p.micActive,
    }));
    const vehicles = Array.from(room.vehicles.values());
    broadcastRoom(room, {
      type: 'room_snapshot',
      roomId: room.roomId,
      mapId: room.mapId,
      matchMode: room.matchMode,
      teamSize: room.teamSize,
      scoreLimit: room.scoreLimit,
      botFill: room.botFill,
      blueScore: room.blueScore,
      redScore: room.redScore,
      winnerName: room.winnerName,
      zombieWave: room.zombieWave,
      timeRemaining: room.timeRemaining,
      players,
      commsPeers,
      vehicles,
    });
  };

  const aliveSockets = new WeakMap<WebSocket, boolean>();

  // Periodic room timer & state sync (20 Hz)
  setInterval(() => {
    for (const [roomId, room] of rooms) {
      if (room.players.size === 0) {
        rooms.delete(roomId);
        continue;
      }
      if (room.matchMode !== 'zombies') {
        room.timeRemaining = Math.max(0, room.timeRemaining - 0.05);
      }
      broadcastSnapshot(room);
    }
  }, 50);

  // Protocol-level WebSocket heartbeat so edge proxies (Wasmer / Cloudflare / Nginx) keep sockets healthy and drop dead peers
  setInterval(() => {
    for (const client of wss.clients) {
      if (aliveSockets.get(client) === false) {
        try {
          client.terminate();
        } catch {
          // Ignore
        }
        continue;
      }
      aliveSockets.set(client, false);
      try {
        client.ping();
      } catch {
        // Ignore
      }
    }
  }, 20000);

  wss.on('connection', (ws) => {
    const clientId = `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    let currentRoom: MultiplayerRoom | null = null;
    aliveSockets.set(ws, true);
    ws.on('pong', () => {
      aliveSockets.set(ws, true);
    });

    ws.send(JSON.stringify({ type: 'welcome', playerId: clientId }));

    ws.on('message', (data) => {
      let msg: Record<string, any>;
      try {
        msg = JSON.parse(data.toString());
      } catch {
        return;
      }

      if (msg.type === 'ping') {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'pong' }));
        }
        return;
      }

      if (msg.type === 'join') {
        const roomId =
          String(msg.roomId || 'ALPHA-1')
            .trim()
            .toUpperCase()
            .replace(/[^A-Z0-9\-_]/g, '')
            .slice(0, 16) || 'ALPHA-1';
        const joiningInMatch = msg.inMatch !== false;
        const joiningMicActive = Boolean(msg.micActive);
        const sameRoomReuse = currentRoom && currentRoom.roomId === roomId ? currentRoom.players.get(clientId) : null;

        if (currentRoom && !sameRoomReuse) {
          removePlayerFromVehicleSeats(currentRoom, clientId);
          currentRoom.players.delete(clientId);
          broadcastSnapshot(currentRoom);
          if (currentRoom.players.size === 0) {
            rooms.delete(currentRoom.roomId);
          }
        }

        let room = rooms.get(roomId);
        if (
          room &&
          joiningInMatch &&
          (room.winnerName ||
            room.timeRemaining <= 0 ||
            (msg.resetIfEnded && (room.blueScore >= room.scoreLimit || room.redScore >= room.scoreLimit)))
        ) {
          room.blueScore = 0;
          room.redScore = 0;
          room.winnerName = null;
          room.zombieWave = 1;
          room.timeRemaining = 360;
          room.vehicles.clear();
          room.destroyedWalls.clear();
          room.destroyedBarrels.clear();
          room.destroyedMounts.clear();
          room.trenches = [];
          for (const existingPlayer of room.players.values()) {
            existingPlayer.kills = 0;
            existingPlayer.deaths = 0;
            existingPlayer.gunGameTier = 0;
            existingPlayer.health = 100;
            existingPlayer.alive = true;
            existingPlayer.vehicleId = null;
            existingPlayer.vehicleSeat = null;
          }
        }
        if (!room) {
          const rawMode = String(msg.matchMode || 'tdm');
          const matchMode: MatchMode =
            rawMode === 'ffa' || rawMode === 'gun_game' || rawMode === 'zombies' ? rawMode : 'tdm';
          const rawTeamSize = Number(msg.teamSize);
          const teamSize =
            rawTeamSize === 4 || rawTeamSize === 5 || rawTeamSize === 6 || rawTeamSize === 10
              ? rawTeamSize
              : 5;
          const rawLimit = Number(msg.scoreLimit);
          const scoreLimit = rawLimit === 25 || rawLimit === 50 || rawLimit === 75 ? rawLimit : 50;

          room = {
            roomId,
            mapId: String(msg.mapId || 'yard'),
            matchMode,
            teamSize,
            scoreLimit,
            botFill: msg.botFill !== false,
            blueScore: 0,
            redScore: 0,
            winnerName: null,
            zombieWave: 1,
            timeRemaining: 360,
            players: new Map(),
            vehicles: new Map(),
            destroyedWalls: new Set(),
            destroyedBarrels: new Set(),
            destroyedMounts: new Set(),
            trenches: [],
            chatHistory: [],
            createdAt: Date.now(),
          };
          rooms.set(roomId, room);
        }

        const team: 'blue' | 'red' =
          room.matchMode === 'zombies' ? 'blue' : msg.team === 'red' ? 'red' : 'blue';
        const isSmallInfantryMap =
          room.mapId === 'killhouse' || room.mapId === 'metro' || room.mapId === 'rooftop';
        const spawnZ =
          room.mapId === 'island' ? 420 : isSmallInfantryMap ? 48 : 140;
        const player: RoomPlayer = sameRoomReuse
          ? Object.assign(sameRoomReuse, {
              username: sanitizeUsername(msg.username),
              team,
              weaponId: String(msg.weaponId || sameRoomReuse.weaponId || 'm4a1'),
              inMatch: joiningInMatch,
              micActive: msg.micActive !== undefined ? joiningMicActive : sameRoomReuse.micActive,
              health: joiningInMatch ? 100 : sameRoomReuse.health,
              alive: true,
              vehicleId: null,
              vehicleSeat: null,
            })
          : {
              id: clientId,
              ws,
              username: sanitizeUsername(msg.username),
              team,
              weaponId: String(msg.weaponId || 'm4a1'),
              gunGameTier: 0,
              x: 0,
              y: 0,
              z: team === 'blue' ? spawnZ : -spawnZ,
              yaw: team === 'blue' ? 0 : Math.PI,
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
              inMatch: joiningInMatch,
              micActive: joiningMicActive,
              lastChatAt: 0,
            };

        room.players.set(clientId, player);
        currentRoom = room;

        const visibleHistory = room.chatHistory.filter(
          (m) => m.channel !== 'team' || m.senderTeam === team
        );

        ws.send(
          JSON.stringify({
            type: 'joined',
            playerId: clientId,
            team,
            roomId: room.roomId,
            mapId: room.mapId,
            matchMode: room.matchMode,
            teamSize: room.teamSize,
            scoreLimit: room.scoreLimit,
            botFill: room.botFill,
            destroyedWalls: Array.from(room.destroyedWalls),
            destroyedBarrels: Array.from(room.destroyedBarrels),
            destroyedMounts: Array.from(room.destroyedMounts),
            trenches: room.trenches,
            chatHistory: visibleHistory,
          })
        );
        broadcastSnapshot(room);
        return;
      }

      if (!currentRoom) return;
      const self = currentRoom.players.get(clientId);
      if (!self) return;

      if (msg.type === 'comms_meta') {
        if (msg.username !== undefined) {
          self.username = sanitizeUsername(msg.username);
        }
        if (msg.team === 'blue' || msg.team === 'red') {
          self.team = currentRoom.matchMode === 'zombies' ? 'blue' : msg.team;
        }
        if (msg.inMatch !== undefined) {
          self.inMatch = Boolean(msg.inMatch);
          if (!self.inMatch) {
            removePlayerFromVehicleSeats(currentRoom, clientId);
            self.vehicleId = null;
            self.vehicleSeat = null;
            self.turretId = null;
          }
        }
        if (msg.micActive !== undefined) {
          self.micActive = Boolean(msg.micActive);
        }
        broadcastSnapshot(currentRoom);
        return;
      }

      if (msg.type === 'chat') {
        const now = Date.now();
        if (now - self.lastChatAt < 320) return;
        const cleanText = String(msg.text || '')
          .replace(/[\u0000-\u001F\u007F]/g, ' ')
          .trim()
          .slice(0, 240);
        if (!cleanText) return;
        self.lastChatAt = now;
        const channel: 'room' | 'team' | 'lounge' =
          msg.channel === 'team' ? 'team' : currentRoom.roomId === 'LOBBY-LOUNGE' ? 'lounge' : 'room';
        const chatMsg: RoomChatMessage = {
          id: `c-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          roomId: currentRoom.roomId,
          senderId: clientId,
          senderName: self.username,
          senderTeam: self.team,
          channel,
          text: cleanText,
          timestamp: now,
        };
        currentRoom.chatHistory.push(chatMsg);
        if (currentRoom.chatHistory.length > 50) {
          currentRoom.chatHistory.shift();
        }
        const packet = JSON.stringify({ type: 'remote_chat', ...chatMsg });
        for (const pl of currentRoom.players.values()) {
          if (channel === 'team' && pl.team !== self.team) continue;
          if (pl.ws.readyState === WebSocket.OPEN) {
            pl.ws.send(packet);
          }
        }
        return;
      }

      if (msg.type === 'rtc_signal') {
        const targetId = String(msg.targetId || '');
        const signalType = msg.signalType;
        if (
          !targetId ||
          (signalType !== 'offer' && signalType !== 'answer' && signalType !== 'ice')
        ) {
          return;
        }
        const target = currentRoom.players.get(targetId);
        if (target && target.ws.readyState === WebSocket.OPEN) {
          target.ws.send(
            JSON.stringify({
              type: 'rtc_signal',
              fromId: clientId,
              targetId,
              signalType,
              payload: msg.payload ?? null,
            })
          );
        }
        return;
      }

      if (msg.type === 'state') {
        self.x = Number(msg.x) || 0;
        self.y = Number(msg.y) || 0;
        self.z = Number(msg.z) || 0;
        self.yaw = Number(msg.yaw) || 0;
        self.pitch = Number(msg.pitch) || 0;
        self.vx = Number(msg.vx) || 0;
        self.vz = Number(msg.vz) || 0;
        self.weaponId = String(msg.weaponId || self.weaponId);
        if (msg.gunGameTier !== undefined) {
          self.gunGameTier = Math.max(0, Number(msg.gunGameTier) || 0);
        }
        if (currentRoom.matchMode === 'zombies' && msg.zombieWave !== undefined) {
          currentRoom.zombieWave = Math.max(currentRoom.zombieWave, Number(msg.zombieWave) || 1);
        }
        self.health = Number(msg.health ?? self.health);
        self.alive = msg.alive !== false;
        const nextVehId = msg.vehicleId && self.alive ? String(msg.vehicleId) : null;
        const nextSeat =
          nextVehId && msg.vehicleSeat !== null && msg.vehicleSeat !== undefined
            ? Math.max(0, Math.min(3, Number(msg.vehicleSeat) || 0))
            : null;

        if (nextVehId !== self.vehicleId || nextSeat !== self.vehicleSeat) {
          removePlayerFromVehicleSeats(currentRoom, clientId);
        }

        if (nextVehId && nextSeat !== null) {
          let veh = currentRoom.vehicles.get(nextVehId);
          if (!veh) {
            veh = {
              id: nextVehId,
              x: self.x,
              y: self.y,
              z: self.z,
              yaw: self.yaw,
              speed: 0,
              turretYaw: 0,
              turretPitch: 0,
              health: 400,
              destroyed: false,
              seats: {},
            };
            currentRoom.vehicles.set(nextVehId, veh);
          }
          const holder = veh.seats[nextSeat];
          if (!holder || holder === clientId || !currentRoom.players.has(holder)) {
            veh.seats[nextSeat] = clientId;
            self.vehicleId = nextVehId;
            self.vehicleSeat = nextSeat;
          } else {
            // Seat already taken by another player; keep player in next open seat or clear
            self.vehicleId = nextVehId;
            let assigned: number | null = null;
            for (let s = 0; s < 4; s++) {
              const h = veh.seats[s];
              if (!h || !currentRoom.players.has(h)) {
                veh.seats[s] = clientId;
                assigned = s;
                break;
              }
            }
            if (assigned === null) {
              self.vehicleId = null;
              self.vehicleSeat = null;
            } else {
              self.vehicleSeat = assigned;
            }
          }
        } else {
          self.vehicleId = null;
          self.vehicleSeat = null;
        }

        if (self.vehicleId && msg.vehicleTransform && typeof msg.vehicleTransform === 'object') {
          const veh = currentRoom.vehicles.get(self.vehicleId);
          const vt = msg.vehicleTransform as Record<string, unknown>;
          if (veh) {
            if (self.vehicleSeat === 0) {
              veh.x = Number(vt.x) || 0;
              veh.y = Number(vt.y) || 0;
              veh.z = Number(vt.z) || 0;
              veh.yaw = Number(vt.yaw) || 0;
              veh.speed = Number(vt.speed) || 0;
              veh.health = Number(vt.health ?? veh.health);
              veh.destroyed = Boolean(vt.destroyed);
            }
            if (self.vehicleSeat === 1 || (self.vehicleSeat === 0 && vt.turretYaw !== undefined)) {
              veh.turretYaw = Number(vt.turretYaw) || 0;
              veh.turretPitch = Number(vt.turretPitch) || 0;
            }
          }
        }

        self.turretId = msg.turretId ? String(msg.turretId) : null;
        return;
      }

      if (msg.type === 'fire') {
        broadcastRoom(
          currentRoom,
          {
            type: 'remote_fire',
            playerId: clientId,
            weaponId: String(msg.weaponId || self.weaponId),
            ox: Number(msg.ox) || 0,
            oy: Number(msg.oy) || 0,
            oz: Number(msg.oz) || 0,
            dx: Number(msg.dx) || 0,
            dy: Number(msg.dy) || 0,
            dz: Number(msg.dz) || -1,
            kind: String(msg.kind || 'bullet'),
          },
          clientId
        );
        return;
      }

      if (msg.type === 'hit') {
        if (currentRoom.matchMode === 'zombies') return;
        const targetId = String(msg.targetId || '');
        const dmg = Math.max(1, Math.min(300, Number(msg.damage) || 20));
        const target = currentRoom.players.get(targetId);
        if (target && target.alive) {
          target.health = Math.max(0, target.health - dmg);
          const killed = target.health <= 0;
          if (killed) {
            target.alive = false;
            target.deaths += 1;
            self.kills += 1;
            if (currentRoom.matchMode === 'tdm') {
              if (self.team === 'blue') currentRoom.blueScore += 1;
              else currentRoom.redScore += 1;
            } else if (currentRoom.matchMode === 'ffa') {
              if (self.kills >= currentRoom.scoreLimit && !currentRoom.winnerName) {
                currentRoom.winnerName = self.username;
              }
            } else if (currentRoom.matchMode === 'gun_game') {
              self.gunGameTier += 1;
              if (self.gunGameTier >= 18 && !currentRoom.winnerName) {
                currentRoom.winnerName = self.username;
              }
            }
          }
          broadcastRoom(currentRoom, {
            type: 'remote_damage',
            attackerId: clientId,
            attackerName: self.username,
            attackerTeam: self.team,
            targetId,
            damage: dmg,
            killed,
            isHeadshot: Boolean(msg.isHeadshot),
            weaponShort: String(msg.weaponShort || 'Rifle'),
          });
        }
        return;
      }

      if (msg.type === 'bot_kill') {
        if (currentRoom.matchMode === 'tdm') {
          if (msg.team === 'blue') currentRoom.blueScore += 1;
          else if (msg.team === 'red') currentRoom.redScore += 1;
        } else if (currentRoom.matchMode === 'zombies') {
          self.kills += 1;
          currentRoom.blueScore += 1;
          if (msg.zombieWave !== undefined) {
            currentRoom.zombieWave = Math.max(currentRoom.zombieWave, Number(msg.zombieWave) || 1);
          }
        } else {
          self.kills += 1;
          if (msg.gunGameTier !== undefined) {
            self.gunGameTier = Math.max(self.gunGameTier, Number(msg.gunGameTier) || 0);
          }
          if (currentRoom.matchMode === 'gun_game' && self.gunGameTier >= 18 && !currentRoom.winnerName) {
            currentRoom.winnerName = self.username;
          } else if (currentRoom.matchMode === 'ffa' && self.kills >= currentRoom.scoreLimit && !currentRoom.winnerName) {
            currentRoom.winnerName = self.username;
          }
        }
        return;
      }

      if (msg.type === 'airstrike') {
        broadcastRoom(
          currentRoom,
          {
            type: 'remote_airstrike',
            playerId: clientId,
            team: self.team,
            tx: Number(msg.tx) || 0,
            ty: Number(msg.ty) || 0,
            tz: Number(msg.tz) || 0,
            yaw: Number(msg.yaw) || 0,
          },
          clientId
        );
        return;
      }

      if (msg.type === 'grenade') {
        broadcastRoom(
          currentRoom,
          {
            type: 'remote_grenade',
            playerId: clientId,
            team: self.team,
            x: Number(msg.x) || 0,
            y: Number(msg.y) || 0,
            z: Number(msg.z) || 0,
            vx: Number(msg.vx) || 0,
            vy: Number(msg.vy) || 0,
            vz: Number(msg.vz) || 0,
            fuse: Number(msg.fuse) || 2.0,
          },
          clientId
        );
        return;
      }

      if (msg.type === 'wall_hit') {
        const wallId = String(msg.wallId || '');
        const wallDamage = Math.max(0, Math.min(800, Number(msg.damage) || 0));
        if (wallId && wallDamage >= 350) {
          currentRoom.destroyedWalls.add(wallId);
        }
        broadcastRoom(
          currentRoom,
          {
            type: 'remote_wall_damage',
            playerId: clientId,
            wallId,
            damage: wallDamage,
          },
          clientId
        );
        return;
      }

      if (msg.type === 'barrel_hit') {
        const barrelId = String(msg.barrelId || '');
        const barrelDmg = Math.max(0, Math.min(500, Number(msg.damage) || 0));
        if (barrelId && barrelDmg >= 45) {
          currentRoom.destroyedBarrels.add(barrelId);
        }
        broadcastRoom(
          currentRoom,
          {
            type: 'remote_barrel_damage',
            playerId: clientId,
            barrelId,
            damage: barrelDmg,
          },
          clientId
        );
        return;
      }

      if (msg.type === 'mount_destroy') {
        const mountId = String(msg.mountId || '');
        if (mountId) currentRoom.destroyedMounts.add(mountId);
        broadcastRoom(
          currentRoom,
          {
            type: 'remote_mount_destroy',
            playerId: clientId,
            mountId,
          },
          clientId
        );
        return;
      }

      if (msg.type === 'mount_repair') {
        const mountId = String(msg.mountId || '');
        if (mountId) currentRoom.destroyedMounts.delete(mountId);
        broadcastRoom(
          currentRoom,
          {
            type: 'remote_mount_repair',
            playerId: clientId,
            mountId,
          },
          clientId
        );
        return;
      }

      if (msg.type === 'belt_pickup') {
        broadcastRoom(
          currentRoom,
          {
            type: 'remote_belt_pickup',
            playerId: clientId,
            beltId: String(msg.beltId || ''),
          },
          clientId
        );
        return;
      }

      if (msg.type === 'trench_dig') {
        const trench: RoomTrench = {
          x: Number(msg.x) || 0,
          y: Number(msg.y) || 0,
          z: Number(msg.z) || 0,
          yaw: Number(msg.yaw) || 0,
        };
        currentRoom.trenches.push(trench);
        if (currentRoom.trenches.length > 16) currentRoom.trenches.shift();
        broadcastRoom(
          currentRoom,
          {
            type: 'remote_trench_dig',
            playerId: clientId,
            ...trench,
          },
          clientId
        );
        return;
      }
    });

    ws.on('close', () => {
      if (currentRoom) {
        removePlayerFromVehicleSeats(currentRoom, clientId);
        currentRoom.players.delete(clientId);
        broadcastSnapshot(currentRoom);
        if (currentRoom.players.size === 0) {
          rooms.delete(currentRoom.roomId);
        }
      }
    });
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path === '/ws') {
        return next();
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  server.listen(PORT, HOST, () => {
    console.log(`Vanguard Arena server running on http://${HOST}:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Vanguard Arena server:', err);
  process.exit(1);
});
