import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  HeadphoneOff,
  Headphones,
  MessageSquare,
  Mic,
  MicOff,
  Radio,
  Send,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { ChatChannel } from '../game/types';
import { CommsSnapshot } from '../services/commsService';

interface LobbyCommsPanelProps {
  comms: CommsSnapshot;
  commsChannel: 'auto' | 'lounge';
  mpMode: boolean;
  roomId: string;
  compact?: boolean;
  onChangeChannelMode: (mode: 'auto' | 'lounge') => void;
  onSendChat: (text: string, channel?: ChatChannel) => void;
  onToggleMic: () => void;
  onSetPttMode: (enabled: boolean) => void;
  onSetPttActive: (active: boolean) => void;
  onToggleDeafen: () => void;
  onToggleMutePeer: (peerId: string) => void;
  onClearUnread?: () => void;
}

const QUICK_CALLOUTS = [
  'Ready to deploy',
  'Squad up',
  'Push Zone B',
  'Good game',
];

function formatMsgTime(ts: number): string {
  const d = new Date(ts);
  const hh = d.getHours().toString().padStart(2, '0');
  const mm = d.getMinutes().toString().padStart(2, '0');
  return `${hh}:${mm}`;
}

export const LobbyCommsPanel: React.FC<LobbyCommsPanelProps> = ({
  comms,
  commsChannel,
  mpMode,
  roomId,
  compact = false,
  onChangeChannelMode,
  onSendChat,
  onToggleMic,
  onSetPttMode,
  onSetPttActive,
  onToggleDeafen,
  onToggleMutePeer,
  onClearUnread,
}) => {
  const [expanded, setExpanded] = useState(!compact);
  const [draft, setDraft] = useState('');
  const feedRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (expanded) {
      onClearUnread?.();
      if (feedRef.current) {
        feedRef.current.scrollTop = feedRef.current.scrollHeight;
      }
    }
  }, [expanded, comms.messages.length, onClearUnread]);

  const activeSpeakers = useMemo(() => {
    const names: string[] = [];
    if (comms.transmitting && comms.localLevel > 0.06) {
      names.push('You');
    }
    for (const p of comms.peers) {
      if (p.id === comms.selfId) continue;
      if ((comms.peerLevels[p.id] ?? 0) > 0.06 || p.micActive) {
        names.push(p.username);
      }
    }
    return names;
  }, [comms]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = draft.trim();
    if (!clean) return;
    const ch: ChatChannel = commsChannel === 'lounge' || !mpMode ? 'lounge' : 'room';
    onSendChat(clean, ch);
    setDraft('');
  };

  const channelLabel =
    commsChannel === 'lounge' || !mpMode
      ? 'Global Lounge'
      : `Room: ${roomId || 'alpha-1'}`;

  const lastMessage = comms.messages[comms.messages.length - 1];

  return (
    <div
      data-lobby-interactive="true"
      className="w-full rounded-xl bg-[#080c14]/88 backdrop-blur-md border border-white/12 shadow-2xl overflow-hidden text-slate-200 pointer-events-auto"
    >
      {/* Header / Voice Control Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-white/10 bg-white/[0.02]">
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-display font-bold text-white shrink-0">
            <Radio
              className={`w-3.5 h-3.5 ${
                comms.connected ? 'text-emerald-400' : 'text-amber-400'
              }`}
            />
            <span>Squad Comms</span>
          </div>

          <span className="text-[11px] font-mono text-slate-400 truncate tabular-nums">
            {comms.connected
              ? `${channelLabel} · ${comms.peers.length} online${
                  comms.pingMs !== null ? ` · ${comms.pingMs}ms` : ''
                }`
              : comms.status === 'unavailable'
              ? 'Comms offline'
              : 'Connecting comms...'}
          </span>
        </div>

        {/* Voice Controls */}
        <div className="flex items-center gap-1.5 shrink-0">
          {mpMode && (
            <div className="flex items-center rounded-md bg-white/[0.04] border border-white/10 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => onChangeChannelMode('auto')}
                className={`px-2 py-0.5 rounded transition-colors cursor-pointer whitespace-nowrap ${
                  commsChannel === 'auto'
                    ? 'bg-sky-500 text-slate-950 font-semibold'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Squad Room
              </button>
              <button
                type="button"
                onClick={() => onChangeChannelMode('lounge')}
                className={`px-2 py-0.5 rounded transition-colors cursor-pointer whitespace-nowrap ${
                  commsChannel === 'lounge'
                    ? 'bg-amber-500 text-slate-950 font-semibold'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Lounge
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={onToggleMic}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              comms.micEnabled
                ? comms.transmitting
                  ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                  : 'bg-cyan-500/15 border-cyan-400/60 text-cyan-200'
                : 'bg-white/[0.04] border-white/10 text-slate-300 hover:bg-white/[0.08]'
            }`}
            title={comms.micEnabled ? 'Mute Microphone' : 'Enable Voice Chat Microphone'}
          >
            {comms.micEnabled ? (
              <Mic className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            ) : (
              <MicOff className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            )}
            <span>
              {comms.micEnabled
                ? comms.pttMode
                  ? comms.pttActive
                    ? 'Live'
                    : 'PTT [B]'
                  : 'Mic On'
                : 'Mic Off'}
            </span>
            {comms.micEnabled && (
              <span className="w-6 h-1.5 rounded-sm bg-slate-900 overflow-hidden inline-block">
                <span
                  className="block h-full bg-emerald-400 transition-all duration-75"
                  style={{ width: `${Math.min(100, Math.round(comms.localLevel * 100))}%` }}
                />
              </span>
            )}
          </button>

          {comms.micEnabled && (
            <button
              type="button"
              onClick={() => onSetPttMode(!comms.pttMode)}
              className={`px-2 py-1 rounded-md border text-[11px] font-mono transition-colors cursor-pointer whitespace-nowrap ${
                comms.pttMode
                  ? 'bg-amber-500/20 border-amber-400/60 text-amber-200'
                  : 'bg-white/[0.04] border-white/10 text-slate-300 hover:text-white'
              }`}
              title="Toggle Open Mic vs Push-to-Talk [Hold B]"
            >
              {comms.pttMode ? 'PTT' : 'Open'}
            </button>
          )}

          {comms.pttMode && (
            <button
              type="button"
              onPointerDown={() => onSetPttActive(true)}
              onPointerUp={() => onSetPttActive(false)}
              onPointerLeave={() => onSetPttActive(false)}
              onPointerCancel={() => onSetPttActive(false)}
              className={`px-2 py-1 rounded-md border text-[11px] font-semibold cursor-pointer whitespace-nowrap ${
                comms.pttActive
                  ? 'bg-emerald-500 border-emerald-300 text-slate-950'
                  : 'bg-white/5 border-white/15 text-slate-200 hover:bg-white/10'
              }`}
            >
              Hold Talk
            </button>
          )}

          <button
            type="button"
            onClick={onToggleDeafen}
            className={`p-1.5 rounded-md border transition-colors cursor-pointer ${
              comms.deafened
                ? 'bg-rose-500/20 border-rose-400/60 text-rose-300'
                : 'bg-white/[0.04] border-white/10 text-slate-300 hover:bg-white/[0.08]'
            }`}
            aria-label={comms.deafened ? 'Undeafen Voice Chat' : 'Deafen Voice Chat'}
            title={comms.deafened ? 'Voice Deafened (Click to Hear)' : 'Voice Audio Active'}
          >
            {comms.deafened ? (
              <HeadphoneOff className="w-3.5 h-3.5" />
            ) : (
              <Headphones className="w-3.5 h-3.5" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="flex items-center gap-1 px-2 py-1 rounded-md bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-[11px] text-slate-200 cursor-pointer whitespace-nowrap"
            aria-label={expanded ? 'Collapse Squad Comms' : 'Expand Squad Comms'}
          >
            <MessageSquare className="w-3.5 h-3.5 text-amber-400" />
            {!expanded && comms.unreadCount > 0 && (
              <span className="font-mono text-amber-300 font-bold tabular-nums">
                {comms.unreadCount}
              </span>
            )}
            {expanded ? (
              <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
            ) : (
              <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
            )}
          </button>
        </div>
      </div>

      {/* Collapsed Preview Strip */}
      {!expanded ? (
        <div
          onClick={() => setExpanded(true)}
          className="px-3 py-1.5 flex items-center justify-between gap-3 text-xs cursor-pointer hover:bg-white/[0.03]"
        >
          <div className="truncate text-slate-300">
            {activeSpeakers.length > 0 ? (
              <span className="text-emerald-300 font-medium">
                Speaking: {activeSpeakers.join(', ')}
              </span>
            ) : lastMessage ? (
              <>
                <span className="font-semibold text-amber-300">{lastMessage.senderName}: </span>
                <span>{lastMessage.text}</span>
              </>
            ) : (
              <span className="text-slate-400">
                Click to open squad text &amp; WebRTC voice chat (Hold [B] for Push-to-Talk)
              </span>
            )}
          </div>
          <span className="text-[11px] font-mono text-cyan-300 shrink-0">Open Chat</span>
        </div>
      ) : (
        <div className="p-2.5 space-y-2">
          {comms.voiceError && (
            <div className="px-2.5 py-1.5 rounded-md bg-rose-500/15 border border-rose-500/40 text-[11px] text-rose-200">
              {comms.voiceError}
            </div>
          )}

          {/* Connected Peer Roster + Speaking Meters */}
          <div className="flex flex-wrap items-center gap-1.5">
            {comms.peers.length === 0 ? (
              <span className="text-[11px] text-slate-400 px-1">
                {comms.connected
                  ? 'Channel open — share room code or join Global Lounge to talk with operators'
                  : 'Syncing channel roster...'}
              </span>
            ) : (
              comms.peers.map((peer) => {
                const isSelf = peer.id === comms.selfId;
                const level = isSelf ? comms.localLevel : comms.peerLevels[peer.id] ?? 0;
                const speaking = isSelf
                  ? comms.transmitting && level > 0.05
                  : level > 0.05 || peer.micActive;
                const isMutedPeer = comms.mutedPeerIds.includes(peer.id);
                return (
                  <div
                    key={peer.id}
                    className={`flex items-center gap-1.5 px-2 py-1 rounded-md border text-[11px] transition-colors ${
                      speaking
                        ? 'bg-emerald-500/15 border-emerald-400/70 text-white'
                        : 'bg-white/[0.03] border-white/10 text-slate-300'
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        peer.team === 'red' ? 'bg-red-400' : 'bg-sky-400'
                      }`}
                    />
                    <span className="font-medium max-w-[96px] truncate">
                      {peer.username}
                      {isSelf ? ' (You)' : ''}
                    </span>
                    <span className="text-[10px] font-mono text-slate-400">
                      {peer.inMatch ? 'In Match' : 'Lobby'}
                    </span>
                    {speaking && (
                      <span className="flex items-end gap-[2px] h-2.5 ml-0.5">
                        <span
                          className="w-[2px] bg-emerald-400 rounded-xs"
                          style={{ height: `${Math.max(25, Math.min(100, level * 110))}%` }}
                        />
                        <span
                          className="w-[2px] bg-emerald-400 rounded-xs"
                          style={{ height: `${Math.max(40, Math.min(100, level * 140))}%` }}
                        />
                      </span>
                    )}
                    {!isSelf && (
                      <button
                        type="button"
                        onClick={() => onToggleMutePeer(peer.id)}
                        className="ml-0.5 text-slate-400 hover:text-white cursor-pointer"
                        title={isMutedPeer ? `Unmute ${peer.username}` : `Mute ${peer.username}`}
                        aria-label={isMutedPeer ? `Unmute ${peer.username}` : `Mute ${peer.username}`}
                      >
                        {isMutedPeer ? (
                          <VolumeX className="w-3 h-3 text-rose-400" />
                        ) : (
                          <Volume2 className="w-3 h-3" />
                        )}
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {/* Live Chat Feed */}
          <div
            ref={feedRef}
            className="h-28 overflow-y-auto rounded-lg bg-[#05080f]/80 border border-white/10 px-2.5 py-2 space-y-1 text-xs"
          >
            {comms.messages.length === 0 ? (
              <div className="h-full flex items-center justify-center text-[11px] text-slate-500">
                No transmissions yet — say hello or pick a tactical callout below.
              </div>
            ) : (
              comms.messages.map((m) => {
                const isSelf = m.senderId === comms.selfId;
                return (
                  <div key={m.id} className="leading-snug break-words">
                    <span className="font-mono text-[10px] text-slate-500 mr-1.5 tabular-nums">
                      {formatMsgTime(m.timestamp)}
                    </span>
                    {m.channel === 'team' && (
                      <span className="font-mono text-[10px] text-cyan-400 mr-1">[TEAM]</span>
                    )}
                    <span
                      className={`font-semibold mr-1.5 ${
                        isSelf
                          ? 'text-amber-300'
                          : m.senderTeam === 'red'
                          ? 'text-red-400'
                          : 'text-sky-400'
                      }`}
                    >
                      {m.senderName}:
                    </span>
                    <span className="text-slate-200">{m.text}</span>
                  </div>
                );
              })
            )}
          </div>

          {/* Quick Callouts + Message Composer */}
          <div className="flex flex-wrap items-center gap-1">
            {QUICK_CALLOUTS.map((callout) => (
              <button
                key={callout}
                type="button"
                onClick={() =>
                  onSendChat(
                    callout,
                    commsChannel === 'lounge' || !mpMode ? 'lounge' : 'room'
                  )
                }
                className="px-2 py-0.5 rounded bg-white/[0.04] hover:bg-white/[0.1] border border-white/10 text-[11px] text-slate-300 hover:text-white transition-colors cursor-pointer"
              >
                {callout}
              </button>
            ))}
          </div>

          <form onSubmit={handleSubmit} className="flex items-center gap-1.5">
            <input
              type="text"
              maxLength={220}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder={`Message ${channelLabel}...`}
              className="flex-1 min-w-0 px-3 py-1.5 rounded-lg bg-[#05080f] border border-white/15 focus:border-amber-400 focus:outline-none text-xs text-white placeholder:text-slate-500"
            />
            <button
              type="submit"
              disabled={!draft.trim()}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-45 text-slate-950 font-bold text-xs transition-colors cursor-pointer shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
              Send
            </button>
          </form>
        </div>
      )}
    </div>
  );
};
