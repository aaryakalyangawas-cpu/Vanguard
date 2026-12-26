import { MultiplayerBackendMode, MultiplayerClient, MultiplayerStatus } from '../game/multiplayer';
import {
  ChatChannel,
  ChatMessage,
  CommsPeerInfo,
  MatchConfig,
  RtcSignalMsg,
} from '../game/types';

export interface CommsSnapshot {
  connected: boolean;
  status: MultiplayerStatus;
  backendMode: MultiplayerBackendMode;
  pingMs: number | null;
  roomId: string;
  selfId: string | null;
  peers: CommsPeerInfo[];
  messages: ChatMessage[];
  micEnabled: boolean;
  pttMode: boolean;
  pttActive: boolean;
  transmitting: boolean;
  deafened: boolean;
  mutedPeerIds: string[];
  localLevel: number;
  peerLevels: Record<string, number>;
  voiceError: string | null;
  unreadCount: number;
}

interface PeerVoiceSession {
  peerId: string;
  pc: RTCPeerConnection;
  sender: RTCRtpSender | null;
  makingOffer: boolean;
  ignoreOffer: boolean;
  isSettingRemoteAnswerPending: boolean;
  pendingIce: RTCIceCandidateInit[];
  audioEl: HTMLAudioElement;
  stream: MediaStream | null;
  analyser: AnalyserNode | null;
  sourceNode: MediaStreamAudioSourceNode | null;
  dataArray: Uint8Array<ArrayBuffer> | null;
}

const ICE_SERVERS: RTCIceServer[] = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
];

export class CommsService {
  private mp: MultiplayerClient;
  private unsubMp: (() => void) | null = null;
  private listeners = new Set<(snap: CommsSnapshot) => void>();

  private connected = false;
  private status: MultiplayerStatus = 'idle';
  private backendMode: MultiplayerBackendMode = 'node-ws';
  private pingMs: number | null = null;
  private activeRoomId = 'LOBBY-LOUNGE';

  private peers: CommsPeerInfo[] = [];
  private messages: ChatMessage[] = [];
  private seenMessageIds = new Set<string>();

  private micEnabled = false;
  private pttMode = false;
  private pttActive = false;
  private deafened = false;
  private mutedPeerIds = new Set<string>();
  private voiceError: string | null = null;
  private unreadCount = 0;

  private localStream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private localAnalyser: AnalyserNode | null = null;
  private localSource: MediaStreamAudioSourceNode | null = null;
  private localDataArray: Uint8Array<ArrayBuffer> | null = null;
  private localLevel = 0;
  private peerLevels: Record<string, number> = {};

  private rtcPeers = new Map<string, PeerVoiceSession>();
  private meterTimer: number | null = null;
  private audioContainer: HTMLDivElement | null = null;

  constructor(mpClient: MultiplayerClient) {
    this.mp = mpClient;
    this.bindTransport();
  }

  private bindTransport() {
    this.unsubMp?.();
    this.unsubMp = this.mp.subscribe({
      onConnectionChange: (connected, status, pingMs, mode) => {
        this.connected = connected;
        this.status = status;
        this.pingMs = pingMs;
        if (mode) this.backendMode = mode;
        if (!connected && status === 'idle') {
          this.peers = [];
          this.teardownAllRtc();
        }
        this.emit();
      },
      onJoined: (info) => {
        const roomChanged = this.activeRoomId !== info.roomId;
        this.activeRoomId = info.roomId;
        this.connected = true;
        this.status = 'connected';
        if (roomChanged) {
          this.messages = [];
          this.seenMessageIds.clear();
          this.teardownAllRtc();
        }
        if (Array.isArray(info.chatHistory)) {
          for (const msg of info.chatHistory) {
            this.pushMessage(msg, false);
          }
        }
        this.emit();
      },
      onSnapshot: (snap) => {
        this.activeRoomId = snap.roomId;
        if (Array.isArray(snap.commsPeers)) {
          this.peers = snap.commsPeers;
        } else {
          this.peers = snap.players.map((p) => ({
            id: p.id,
            username: p.username,
            team: p.team,
            inMatch: true,
            micActive: false,
          }));
        }
        this.syncRtcPeers();
        this.emit();
      },
      onRemoteChat: (msg) => {
        this.pushMessage(msg, true);
        this.emit();
      },
      onRtcSignal: (msg) => {
        void this.handleRtcSignal(msg);
      },
    });
  }

  public getSnapshot(): CommsSnapshot {
    const transmitting = this.isTransmitting();
    return {
      connected: this.connected,
      status: this.status,
      backendMode: this.backendMode,
      pingMs: this.pingMs,
      roomId: this.activeRoomId,
      selfId: this.mp.playerId,
      peers: this.peers.slice(),
      messages: this.messages.slice(),
      micEnabled: this.micEnabled,
      pttMode: this.pttMode,
      pttActive: this.pttActive,
      transmitting,
      deafened: this.deafened,
      mutedPeerIds: Array.from(this.mutedPeerIds),
      localLevel: this.localLevel,
      peerLevels: { ...this.peerLevels },
      voiceError: this.voiceError,
      unreadCount: this.unreadCount,
    };
  }

  public subscribe(listener: (snap: CommsSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit() {
    const snap = this.getSnapshot();
    for (const cb of this.listeners) {
      cb(snap);
    }
  }

  public isTransmitting(): boolean {
    return this.micEnabled && (!this.pttMode || this.pttActive) && Boolean(this.localStream);
  }

  private pushMessage(msg: ChatMessage, countUnread: boolean) {
    if (!msg || !msg.id || this.seenMessageIds.has(msg.id)) return;
    this.seenMessageIds.add(msg.id);
    this.messages.push(msg);
    if (this.messages.length > 80) {
      const removed = this.messages.shift();
      if (removed) this.seenMessageIds.delete(removed.id);
    }
    if (countUnread && msg.senderId !== this.mp.playerId) {
      this.unreadCount += 1;
    }
  }

  public clearUnread() {
    if (this.unreadCount !== 0) {
      this.unreadCount = 0;
      this.emit();
    }
  }

  public connectLobbyComms(config: MatchConfig, roomOverride?: string) {
    const targetRoom =
      (roomOverride ?? (config.mode === 'multiplayer' ? config.roomId : 'LOBBY-LOUNGE'))
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9_-]/g, '')
        .slice(0, 16) || 'LOBBY-LOUNGE';

    if (
      this.mp.currentRoomId === targetRoom &&
      (this.mp.connected || this.mp.status === 'connecting')
    ) {
      this.mp.sendCommsMeta({
        username: config.username,
        team: config.matchMode === 'zombies' ? 'blue' : config.playerTeam,
        inMatch: false,
        micActive: this.isTransmitting(),
      });
      return;
    }

    this.activeRoomId = targetRoom;
    this.messages = [];
    this.seenMessageIds.clear();
    this.peers = [];
    this.teardownAllRtc();
    this.mp.connectAndJoin({
      roomId: targetRoom,
      username: config.username,
      team: config.matchMode === 'zombies' ? 'blue' : config.playerTeam,
      mapId: config.mapId,
      matchMode: config.matchMode,
      teamSize: config.teamSize,
      scoreLimit: config.scoreLimit,
      botFill: config.botFill,
      weaponId: config.startingWeapon,
      inMatch: false,
      micActive: this.isTransmitting(),
    });
    this.emit();
  }

  public sendChat(text: string, channel: ChatChannel = 'room') {
    const clean = text.trim();
    if (!clean) return;
    this.mp.sendChat(clean, channel);
  }

  public async toggleMic(): Promise<boolean> {
    if (this.micEnabled) {
      this.micEnabled = false;
      this.pttActive = false;
      this.syncLocalTrackEnabled();
      this.mp.sendCommsMeta({ micActive: false });
      this.emit();
      return false;
    }
    return await this.enableMic();
  }

  public async enableMic(): Promise<boolean> {
    this.voiceError = null;
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      !navigator.mediaDevices.getUserMedia
    ) {
      this.voiceError = 'Microphone capture is unavailable in this browser context.';
      this.emit();
      return false;
    }

    try {
      if (!this.localStream) {
        this.localStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
          video: false,
        });
        this.setupLocalAnalyser(this.localStream);
      }
      this.micEnabled = true;
      this.syncLocalTrackEnabled();
      await this.attachLocalTrackToAllPeers();
      this.mp.sendCommsMeta({ micActive: this.isTransmitting() });
      this.ensureMeterLoop();
      this.emit();
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Microphone permission denied.';
      this.voiceError = msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('denied')
        ? 'Microphone access denied — allow microphone in browser site settings.'
        : `Microphone error: ${msg}`;
      this.micEnabled = false;
      this.emit();
      return false;
    }
  }

  public setPttMode(enabled: boolean) {
    this.pttMode = enabled;
    if (!enabled) this.pttActive = false;
    this.syncLocalTrackEnabled();
    this.mp.sendCommsMeta({ micActive: this.isTransmitting() });
    this.emit();
  }

  public setPttActive(active: boolean) {
    if (this.pttActive === active) return;
    if (active && !this.micEnabled) {
      this.pttMode = true;
      this.pttActive = true;
      void this.enableMic();
      return;
    }
    this.pttActive = active;
    this.syncLocalTrackEnabled();
    this.mp.sendCommsMeta({ micActive: this.isTransmitting() });
    this.emit();
  }

  public toggleDeafen() {
    this.deafened = !this.deafened;
    for (const session of this.rtcPeers.values()) {
      session.audioEl.muted = this.deafened || this.mutedPeerIds.has(session.peerId);
    }
    this.emit();
  }

  public toggleMutePeer(peerId: string) {
    if (this.mutedPeerIds.has(peerId)) {
      this.mutedPeerIds.delete(peerId);
    } else {
      this.mutedPeerIds.add(peerId);
    }
    const session = this.rtcPeers.get(peerId);
    if (session) {
      session.audioEl.muted = this.deafened || this.mutedPeerIds.has(peerId);
    }
    this.emit();
  }

  private syncLocalTrackEnabled() {
    if (!this.localStream) return;
    const on = this.isTransmitting();
    for (const track of this.localStream.getAudioTracks()) {
      track.enabled = on;
    }
  }

  private ensureAudioContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.audioCtx) {
      const Ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (Ctor) {
        this.audioCtx = new Ctor();
      }
    }
    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume().catch(() => {});
    }
    return this.audioCtx;
  }

  private setupLocalAnalyser(stream: MediaStream) {
    const ctx = this.ensureAudioContext();
    if (!ctx) return;
    try {
      this.localSource?.disconnect();
      this.localSource = ctx.createMediaStreamSource(stream);
      this.localAnalyser = ctx.createAnalyser();
      this.localAnalyser.fftSize = 256;
      this.localSource.connect(this.localAnalyser);
      this.localDataArray = new Uint8Array(new ArrayBuffer(this.localAnalyser.frequencyBinCount));
    } catch {
      // Ignore analyser failure
    }
  }

  private ensureAudioContainer(): HTMLDivElement | null {
    if (typeof document === 'undefined') return null;
    if (!this.audioContainer) {
      const div = document.createElement('div');
      div.setAttribute('data-comms-audio', 'true');
      div.style.display = 'none';
      document.body.appendChild(div);
      this.audioContainer = div;
    }
    return this.audioContainer;
  }

  private async attachLocalTrackToAllPeers() {
    if (!this.localStream) return;
    const track = this.localStream.getAudioTracks()[0];
    if (!track) return;

    for (const session of this.rtcPeers.values()) {
      try {
        if (session.sender) {
          await session.sender.replaceTrack(track);
        } else {
          session.sender = session.pc.addTrack(track, this.localStream);
        }
        for (const trans of session.pc.getTransceivers()) {
          if (trans.sender === session.sender) {
            trans.direction = 'sendrecv';
          }
        }
      } catch {
        // Ignore transient renegotiation errors
      }
    }
  }

  private syncRtcPeers() {
    const myId = this.mp.playerId;
    if (!myId || typeof RTCPeerConnection === 'undefined') return;

    const remoteIds = new Set(
      this.peers.filter((p) => p.id && p.id !== myId).map((p) => p.id)
    );

    for (const [pid, session] of this.rtcPeers.entries()) {
      if (!remoteIds.has(pid)) {
        this.disposePeerSession(session);
        this.rtcPeers.delete(pid);
        delete this.peerLevels[pid];
      }
    }

    for (const pid of remoteIds) {
      if (!this.rtcPeers.has(pid)) {
        this.createPeerSession(pid, myId);
      }
    }
  }

  private createPeerSession(peerId: string, myId: string): PeerVoiceSession {
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    const audioEl = document.createElement('audio');
    audioEl.autoplay = true;
    audioEl.setAttribute('playsinline', 'true');
    audioEl.muted = this.deafened || this.mutedPeerIds.has(peerId);
    this.ensureAudioContainer()?.appendChild(audioEl);

    const session: PeerVoiceSession = {
      peerId,
      pc,
      sender: null,
      makingOffer: false,
      ignoreOffer: false,
      isSettingRemoteAnswerPending: false,
      pendingIce: [],
      audioEl,
      stream: null,
      analyser: null,
      sourceNode: null,
      dataArray: null,
    };
    this.rtcPeers.set(peerId, session);

    const localTrack = this.localStream?.getAudioTracks()[0];
    if (localTrack && this.localStream) {
      session.sender = pc.addTrack(localTrack, this.localStream);
    } else {
      const trans = pc.addTransceiver('audio', { direction: 'recvonly' });
      session.sender = trans.sender;
    }

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        this.mp.sendRtcSignal(peerId, 'ice', ev.candidate.toJSON());
      }
    };

    pc.ontrack = (ev) => {
      const stream = ev.streams[0] || new MediaStream([ev.track]);
      session.stream = stream;
      audioEl.srcObject = stream;
      audioEl.muted = this.deafened || this.mutedPeerIds.has(peerId);
      void audioEl.play().catch(() => {});

      const ctx = this.ensureAudioContext();
      if (ctx) {
        try {
          session.sourceNode?.disconnect();
          session.sourceNode = ctx.createMediaStreamSource(stream);
          session.analyser = ctx.createAnalyser();
          session.analyser.fftSize = 256;
          session.sourceNode.connect(session.analyser);
          session.dataArray = new Uint8Array(new ArrayBuffer(session.analyser.frequencyBinCount));
          this.ensureMeterLoop();
        } catch {
          // Ignore remote analyser failure
        }
      }
    };

    pc.onnegotiationneeded = async () => {
      try {
        session.makingOffer = true;
        await pc.setLocalDescription();
        if (pc.localDescription) {
          this.mp.sendRtcSignal(peerId, 'offer', pc.localDescription.toJSON());
        }
      } catch {
        // Ignore negotiation race
      } finally {
        session.makingOffer = false;
      }
    };

    // Trigger initial offer from deterministic initiator when recvonly transceiver already added
    if (myId < peerId) {
      queueMicrotask(() => {
        if (
          this.rtcPeers.get(peerId) === session &&
          pc.signalingState === 'stable' &&
          !session.makingOffer
        ) {
          void pc.onnegotiationneeded?.(new Event('negotiationneeded'));
        }
      });
    }

    return session;
  }

  private async handleRtcSignal(msg: RtcSignalMsg) {
    const myId = this.mp.playerId;
    if (!myId || msg.fromId === myId) return;

    let session = this.rtcPeers.get(msg.fromId);
    if (!session) {
      session = this.createPeerSession(msg.fromId, myId);
    }
    const { pc } = session;
    const polite = myId > msg.fromId;

    try {
      if (msg.signalType === 'offer' || msg.signalType === 'answer') {
        const description = msg.payload as RTCSessionDescriptionInit;
        if (!description || !description.type) return;

        const readyForOffer =
          !session.makingOffer &&
          (pc.signalingState === 'stable' || session.isSettingRemoteAnswerPending);
        const offerCollision = description.type === 'offer' && !readyForOffer;
        session.ignoreOffer = !polite && offerCollision;
        if (session.ignoreOffer) return;

        session.isSettingRemoteAnswerPending = description.type === 'answer';
        await pc.setRemoteDescription(description);
        session.isSettingRemoteAnswerPending = false;

        while (session.pendingIce.length > 0) {
          const cand = session.pendingIce.shift();
          if (cand) {
            await pc.addIceCandidate(cand).catch(() => {});
          }
        }

        if (description.type === 'offer') {
          await pc.setLocalDescription();
          if (pc.localDescription) {
            this.mp.sendRtcSignal(msg.fromId, 'answer', pc.localDescription.toJSON());
          }
        }
      } else if (msg.signalType === 'ice') {
        if (!msg.payload) return;
        const cand = msg.payload as RTCIceCandidateInit;
        if (!pc.remoteDescription) {
          session.pendingIce.push(cand);
          return;
        }
        try {
          await pc.addIceCandidate(cand);
        } catch {
          if (!session.ignoreOffer) {
            // Ignore late ICE candidates
          }
        }
      }
    } catch {
      session.isSettingRemoteAnswerPending = false;
    }
  }

  private computeLevel(analyser: AnalyserNode | null, buf: Uint8Array<ArrayBuffer> | null): number {
    if (!analyser || !buf) return 0;
    analyser.getByteFrequencyData(buf);
    let sum = 0;
    for (let i = 0; i < buf.length; i++) {
      sum += buf[i];
    }
    const avg = sum / (buf.length * 255);
    return Math.min(1, avg * 3.2);
  }

  private ensureMeterLoop() {
    if (this.meterTimer !== null) return;
    this.meterTimer = window.setInterval(() => {
      if (!this.micEnabled && this.rtcPeers.size === 0) {
        if (this.meterTimer !== null) {
          window.clearInterval(this.meterTimer);
          this.meterTimer = null;
        }
        return;
      }

      let changed = false;
      const nextLocal = this.isTransmitting()
        ? this.computeLevel(this.localAnalyser, this.localDataArray)
        : 0;
      if (Math.abs(nextLocal - this.localLevel) > 0.04 || (nextLocal === 0 && this.localLevel !== 0)) {
        this.localLevel = nextLocal;
        changed = true;
      }

      for (const [pid, session] of this.rtcPeers.entries()) {
        const lv =
          this.deafened || this.mutedPeerIds.has(pid)
            ? 0
            : this.computeLevel(session.analyser, session.dataArray);
        const prev = this.peerLevels[pid] ?? 0;
        if (Math.abs(lv - prev) > 0.04 || (lv === 0 && prev !== 0)) {
          this.peerLevels[pid] = lv;
          changed = true;
        }
      }

      if (changed) {
        this.emit();
      }
    }, 120);
  }

  private disposePeerSession(session: PeerVoiceSession) {
    try {
      session.sourceNode?.disconnect();
    } catch {
      // Ignore
    }
    try {
      session.pc.close();
    } catch {
      // Ignore
    }
    session.audioEl.srcObject = null;
    session.audioEl.remove();
  }

  private teardownAllRtc() {
    for (const session of this.rtcPeers.values()) {
      this.disposePeerSession(session);
    }
    this.rtcPeers.clear();
    this.peerLevels = {};
  }

  public dispose() {
    this.unsubMp?.();
    this.unsubMp = null;
    if (this.meterTimer !== null) {
      window.clearInterval(this.meterTimer);
      this.meterTimer = null;
    }
    this.teardownAllRtc();
    if (this.localStream) {
      for (const t of this.localStream.getTracks()) t.stop();
      this.localStream = null;
    }
    if (this.audioCtx) {
      void this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
    this.audioContainer?.remove();
    this.audioContainer = null;
    this.listeners.clear();
  }
}
