import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  HeadphoneOff,
  Headphones,
  MessageSquare,
  Mic,
  MicOff,
  Send,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { ChatChannel, MatchMode } from '../game/types';
import { CommsSnapshot } from '../services/commsService';

interface MatchCommsOverlayProps {
  comms: CommsSnapshot;
  chatOpen: boolean;
  matchMode: MatchMode;
  isTouch: boolean;
  onSetChatOpen: (open: boolean) => void;
  onSendChat: (text: string, channel?: ChatChannel) => void;
  onToggleMic: () => void;
  onSetPttMode: (enabled: boolean) => void;
  onToggleDeafen: () => void;
  onToggleMutePeer: (peerId: string) => void;
}

const MATCH_CALLOUTS = ['Need Backup', 'Push Objective', 'Enemy Armor', 'Nice Shot'];

export const MatchCommsOverlay: React.FC<MatchCommsOverlayProps> = ({
  comms,
  chatOpen,
  matchMode,
  isTouch,
  onSetChatOpen,
  onSendChat,
  onToggleMic,
  onSetPttMode,
  onToggleDeafen,
  onToggleMutePeer,
}) => {
  const [draft, setDraft] = useState('');
  const [channel, setChannel] = useState<ChatChannel>('room');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const inputRef = useRef<HTMLInputElement | null>(null);
  const feedRef = useRef<HTMLDivElement | null>(null);

  const supportsTeamChat = matchMode === 'tdm' || matchMode === 'zombies';

  useEffect(() => {
    if (!supportsTeamChat && channel === 'team') {
      setChannel('room');
    }
  }, [supportsTeamChat, channel]);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (chatOpen) {
      const t = window.setTimeout(() => inputRef.current?.focus(), 20);
      if (feedRef.current) {
        feedRef.current.scrollTop = feedRef.current.scrollHeight;
      }
      return () => window.clearTimeout(t);
    }
  }, [chatOpen, comms.messages.length]);

  const activeSpeakers = useMemo(() => {
    const out: Array<{ id: string; name: string; level: number }> = [];
    if (comms.transmitting && comms.localLevel > 0.05) {
      out.push({ id: 'self', name: 'You', level: comms.localLevel });
    }
    for (const p of comms.peers) {
      if (p.id === comms.selfId) continue;
      const lv = comms.peerLevels[p.id] ?? 0;
      if (lv > 0.05 || p.micActive) {
        out.push({ id: p.id, name: p.username, level: Math.max(lv, p.micActive ? 0.35 : 0) });
      }
    }
    return out;
  }, [comms]);

  const visibleMessages = useMemo(() => {
    if (chatOpen) return comms.messages.slice(-24);
    return comms.messages
      .filter((m) => nowMs - m.timestamp < 9500)
      .slice(-4);
  }, [comms.messages, chatOpen, nowMs]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = draft.trim();
    if (clean) {
      onSendChat(clean, channel);
      setDraft('');
    }
    onSetChatOpen(false);
  };

  return (
    <>
      {/* Top-Left / Under-Score Compact Voice Status & Active Speakers */}
      <div
        className={`absolute z-20 flex items-center gap-1.5 ${
          isTouch
            ? 'top-[132px] left-2.5 pointer-events-auto'
            : 'top-[86px] left-1/2 -translate-x-1/2 pointer-events-none'
        }`}
      >
        {isTouch ? (
          <>
            <button
              type="button"
              onClick={onToggleMic}
              className={`min-h-[30px] px-2 py-1 rounded border text-[10px] font-mono flex items-center gap-1 cursor-pointer ${
                comms.micEnabled
                  ? comms.transmitting
                    ? 'bg-emerald-500/25 border-emerald-400 text-emerald-200'
                    : 'bg-cyan-500/20 border-cyan-400/70 text-cyan-200'
                  : 'bg-[#0b0f17]/88 border-slate-700 text-slate-300'
              }`}
            >
              {comms.micEnabled ? <Mic className="w-3 h-3" /> : <MicOff className="w-3 h-3" />}
              <span>{comms.micEnabled ? 'Mic' : 'Muted'}</span>
            </button>
            <button
              type="button"
              onClick={() => onSetChatOpen(!chatOpen)}
              className="min-h-[30px] px-2 py-1 rounded bg-[#0b0f17]/88 border border-slate-700 text-[10px] font-mono text-slate-200 flex items-center gap-1 cursor-pointer"
            >
              <MessageSquare className="w-3 h-3 text-amber-400" />
              <span>Chat</span>
              {comms.unreadCount > 0 && !chatOpen && (
                <span className="text-amber-300 font-bold tabular-nums">({comms.unreadCount})</span>
              )}
            </button>
          </>
        ) : (
          (comms.micEnabled || activeSpeakers.length > 0 || comms.unreadCount > 0) && (
            <div className="flex items-center gap-2 px-2.5 py-0.5 rounded bg-[#0b0f17]/86 border border-slate-800 text-[10px] font-mono text-slate-300">
              {comms.micEnabled && (
                <span
                  className={`flex items-center gap-1 ${
                    comms.transmitting ? 'text-emerald-300 font-semibold' : 'text-cyan-300'
                  }`}
                >
                  <Mic className="w-3 h-3" />
                  {comms.pttMode
                    ? comms.pttActive
                      ? 'TX LIVE'
                      : 'PTT [B]'
                    : 'MIC OPEN'}
                </span>
              )}
              {activeSpeakers.map((sp) => (
                <span key={sp.id} className="flex items-center gap-1 text-emerald-300">
                  <span>{sp.name}</span>
                  <span className="w-4 h-1 rounded-xs bg-slate-800 overflow-hidden inline-block">
                    <span
                      className="block h-full bg-emerald-400"
                      style={{ width: `${Math.min(100, Math.round(sp.level * 100))}%` }}
                    />
                  </span>
                </span>
              ))}
              {!chatOpen && comms.unreadCount > 0 && (
                <span className="text-amber-300">[Enter] Chat ({comms.unreadCount})</span>
              )}
            </div>
          )
        )}
      </div>

      {/* In-Match Chat Feed & Tactical Comms Input */}
      {(visibleMessages.length > 0 || chatOpen) && (
        <div
          className={`absolute z-30 flex flex-col gap-1.5 ${
            isTouch
              ? 'top-[168px] left-2.5 w-64'
              : 'bottom-36 left-5 w-80'
          } ${chatOpen ? 'pointer-events-auto' : 'pointer-events-none'}`}
        >
          {(visibleMessages.length > 0 || chatOpen) && (
            <div
              ref={feedRef}
              className={`rounded-lg border px-2.5 py-2 space-y-1 text-xs transition-colors ${
                chatOpen
                  ? 'max-h-48 overflow-y-auto bg-[#080c14]/94 border-amber-400/50 shadow-2xl'
                  : 'bg-[#080c14]/76 border-white/10'
              }`}
            >
              {visibleMessages.length === 0 ? (
                <div className="text-[11px] text-slate-400">
                  Team &amp; room radio open. Type a message or click a callout.
                </div>
              ) : (
                visibleMessages.map((m) => (
                  <div key={m.id} className="leading-snug break-words drop-shadow-sm">
                    {m.channel === 'team' && (
                      <span className="font-mono text-[10px] text-cyan-300 mr-1">[TEAM]</span>
                    )}
                    <span
                      className={`font-semibold mr-1.5 ${
                        m.senderId === comms.selfId
                          ? 'text-amber-300'
                          : m.senderTeam === 'red'
                          ? 'text-red-400'
                          : 'text-sky-400'
                      }`}
                    >
                      {m.senderName}:
                    </span>
                    <span className="text-slate-100">{m.text}</span>
                  </div>
                ))
              )}
            </div>
          )}

          {chatOpen && (
            <div className="rounded-lg bg-[#080c14]/95 border border-white/15 p-2.5 shadow-2xl space-y-2">
              {/* Inline Voice & Channel Controls */}
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <div className="flex items-center gap-1 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setChannel('room')}
                    className={`px-2 py-0.5 rounded font-medium cursor-pointer ${
                      channel === 'room'
                        ? 'bg-amber-500 text-slate-950 font-semibold'
                        : 'bg-white/5 text-slate-300'
                    }`}
                  >
                    All
                  </button>
                  {supportsTeamChat && (
                    <button
                      type="button"
                      onClick={() => setChannel('team')}
                      className={`px-2 py-0.5 rounded font-medium cursor-pointer ${
                        channel === 'team'
                          ? 'bg-cyan-500 text-slate-950 font-semibold'
                          : 'bg-white/5 text-slate-300'
                      }`}
                    >
                      Team
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={onToggleMic}
                    className={`px-2 py-0.5 rounded border text-[11px] font-medium flex items-center gap-1 cursor-pointer ${
                      comms.micEnabled
                        ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                        : 'bg-white/5 border-white/10 text-slate-300'
                    }`}
                  >
                    {comms.micEnabled ? <Mic className="w-3 h-3" /> : <MicOff className="w-3 h-3" />}
                    <span>{comms.micEnabled ? 'Mic On' : 'Mic Off'}</span>
                  </button>
                  {comms.micEnabled && (
                    <button
                      type="button"
                      onClick={() => onSetPttMode(!comms.pttMode)}
                      className="px-1.5 py-0.5 rounded bg-white/5 border border-white/10 text-[10px] font-mono text-slate-300 cursor-pointer"
                    >
                      {comms.pttMode ? 'PTT [B]' : 'Open'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onToggleDeafen}
                    className={`p-1 rounded border cursor-pointer ${
                      comms.deafened
                        ? 'bg-rose-500/20 border-rose-400 text-rose-300'
                        : 'bg-white/5 border-white/10 text-slate-300'
                    }`}
                    title={comms.deafened ? 'Undeafen' : 'Deafen'}
                  >
                    {comms.deafened ? (
                      <HeadphoneOff className="w-3 h-3" />
                    ) : (
                      <Headphones className="w-3 h-3" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => onSetChatOpen(false)}
                    className="p-1 rounded bg-white/5 hover:bg-white/10 text-slate-300 cursor-pointer"
                    title="Close Chat [Esc]"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              </div>

              {/* Remote Voice Peer Mute Toggles */}
              {comms.peers.some((p) => p.id !== comms.selfId) && (
                <div className="flex flex-wrap gap-1">
                  {comms.peers
                    .filter((p) => p.id !== comms.selfId)
                    .map((peer) => {
                      const isMuted = comms.mutedPeerIds.includes(peer.id);
                      return (
                        <button
                          key={peer.id}
                          type="button"
                          onClick={() => onToggleMutePeer(peer.id)}
                          className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-white/[0.04] border border-white/10 text-[10px] text-slate-300 hover:text-white cursor-pointer"
                        >
                          {isMuted ? (
                            <VolumeX className="w-2.5 h-2.5 text-rose-400" />
                          ) : (
                            <Volume2 className="w-2.5 h-2.5 text-emerald-400" />
                          )}
                          <span className="truncate max-w-[72px]">{peer.username}</span>
                        </button>
                      );
                    })}
                </div>
              )}

              {/* Quick Tactical Callouts */}
              <div className="flex flex-wrap gap-1">
                {MATCH_CALLOUTS.map((callout) => (
                  <button
                    key={callout}
                    type="button"
                    onClick={() => {
                      onSendChat(callout, channel);
                      onSetChatOpen(false);
                    }}
                    className="px-2 py-0.5 rounded bg-white/[0.05] hover:bg-white/[0.12] border border-white/10 text-[10px] text-slate-200 cursor-pointer"
                  >
                    {callout}
                  </button>
                ))}
              </div>

              {/* Input Row */}
              <form onSubmit={handleSubmit} className="flex items-center gap-1.5">
                <input
                  ref={inputRef}
                  type="text"
                  maxLength={220}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      e.stopPropagation();
                      onSetChatOpen(false);
                    }
                  }}
                  placeholder={supportsTeamChat && channel === 'team' ? 'Team message...' : 'Room message...'}
                  className="flex-1 min-w-0 px-2.5 py-1.5 rounded bg-[#05080f] border border-white/15 focus:border-amber-400 focus:outline-none text-xs text-white"
                />
                <button
                  type="submit"
                  className="px-2.5 py-1.5 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs cursor-pointer flex items-center gap-1"
                >
                  <Send className="w-3 h-3" />
                </button>
              </form>
            </div>
          )}
        </div>
      )}
    </>
  );
};
