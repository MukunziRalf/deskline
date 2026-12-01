import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Headphones,
  MessageSquare,
  PauseCircle,
  Phone,
  PhoneCall,
  Play,
  PlayCircle,
  Search,
  Send,
  User,
} from 'lucide-react';
import type {
  BusinessProfile,
  ConversationStatus,
  ConversationThread,
  InboundChannel,
} from '../types';
import { LiveCallDashboard } from './LiveCallDashboard';

interface InboxViewProps {
  business: BusinessProfile;
  conversations: ConversationThread[];
  selectedThreadId: string | null;
  onSelectThread: (id: string) => void;
  onRefresh: () => Promise<void>;
  onOpenSimulator: () => void;
  onToggleAiPause: (thread: ConversationThread) => Promise<void>;
  onResolveThread: (thread: ConversationThread) => Promise<void>;
  onSendStaffReply: (thread: ConversationThread, text: string) => Promise<void>;
  onStartWhatsAppCall: (thread: ConversationThread) => Promise<string>;
}

function channelLabel(c: InboundChannel): string {
  if (c === 'voice') return 'Voice Call';
  if (c === 'sms') return 'SMS';
  if (c === 'whatsapp') return 'WhatsApp';
  if (c === 'whatsapp_call') return 'WhatsApp Call';
  return 'Web Chat';
}

function statusText(s: ConversationStatus): { label: string; cls: string } {
  if (s === 'escalated') return { label: 'Needs Staff', cls: 'text-red-700' };
  if (s === 'resolved') return { label: 'Answered', cls: 'text-neutral-700' };
  return { label: 'Active', cls: 'text-amber-700' };
}

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export const InboxView: React.FC<InboxViewProps> = ({
  business,
  conversations,
  selectedThreadId,
  onSelectThread,
  onRefresh,
  onOpenSimulator,
  onToggleAiPause,
  onResolveThread,
  onSendStaffReply,
  onStartWhatsAppCall,
}) => {
  const [channelFilter, setChannelFilter] = useState<'all' | InboundChannel>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | ConversationStatus>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [replyText, setReplyText] = useState('');
  const [sending, setSending] = useState(false);
  const [playingMsgId, setPlayingMsgId] = useState<string | null>(null);
  const [startingWhatsAppCall, setStartingWhatsAppCall] = useState(false);
  const [whatsAppCallError, setWhatsAppCallError] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const allBizThreads = useMemo(
    () => conversations.filter((c) => c.businessId === business.id),
    [conversations, business.id]
  );

  const bizThreads = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allBizThreads.filter((c) => {
      if (channelFilter !== 'all' && c.channel !== channelFilter) return false;
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      if (q) {
        const hay = `${c.customerName} ${c.customerContact} ${c.topicSummary || ''} ${c.messages
          .map((m) => m.text)
          .join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allBizThreads, channelFilter, statusFilter, searchQuery]);

  const activeThread = useMemo(() => {
    if (selectedThreadId) {
      const found = bizThreads.find((t) => t.id === selectedThreadId);
      if (found) return found;
    }
    return bizThreads[0] || null;
  }, [bizThreads, selectedThreadId]);

  const playAudio = (msgId: string, base64: string) => {
    if (audioRef.current) {
      audioRef.current.pause();
    }
    const audio = new Audio(`data:audio/wav;base64,${base64}`);
    audioRef.current = audio;
    setPlayingMsgId(msgId);
    audio.onended = () => setPlayingMsgId(null);
    audio.onerror = () => setPlayingMsgId(null);
    audio.play().catch(() => setPlayingMsgId(null));
  };

  const handleToggleAiPause = async () => {
    if (!activeThread || activeThread.status === 'resolved') return;
    await onToggleAiPause(activeThread);
  };

  const handleResolveThread = async () => {
    if (!activeThread || activeThread.status === 'resolved') return;
    await onResolveThread(activeThread);
  };

  const handleStaffReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeThread || activeThread.status === 'resolved' || !replyText.trim()) return;
    setSending(true);
    try {
      await onSendStaffReply(activeThread, replyText.trim());
      setReplyText('');
    } finally {
      setSending(false);
    }
  };

  const handleWhatsAppCall = async () => {
    if (!activeThread || activeThread.channel !== 'whatsapp') return;
    setStartingWhatsAppCall(true);
    setWhatsAppCallError(null);
    try {
      const callThreadId = await onStartWhatsAppCall(activeThread);
      await onRefresh();
      onSelectThread(callThreadId);
    } catch (err) {
      setWhatsAppCallError(
        err instanceof Error ? err.message : 'Could not start WhatsApp call.'
      );
    } finally {
      setStartingWhatsAppCall(false);
    }
  };

  return (
    <div className="space-y-6">
      <LiveCallDashboard
        business={business}
        conversations={conversations}
        onSelectThread={onSelectThread}
        onRefresh={onRefresh}
        onOpenSimulator={onOpenSimulator}
      />

      {/* Split Conversation Queue & Detail */}
      <div className="bg-white border border-neutral-300 rounded-xl overflow-hidden grid grid-cols-1 lg:grid-cols-12 min-h-[600px]">
        {/* Left Column: Thread Queue */}
        <div className="lg:col-span-4 border-b lg:border-b-0 lg:border-r border-neutral-200 flex flex-col bg-neutral-50/60">
          <div className="p-4 border-b border-neutral-200 space-y-3 bg-white">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-neutral-950">
                Customer Conversations
              </h2>
              <button
                type="button"
                onClick={onOpenSimulator}
                className="inline-flex items-center gap-1 text-xs font-semibold text-neutral-950 underline decoration-yellow-400 decoration-2 underline-offset-4 hover:text-neutral-700 whitespace-nowrap shrink-0"
              >
                <Headphones className="w-3.5 h-3.5" />
                New Call / Chat
              </button>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search customer, topic, or message..."
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-neutral-100 border border-neutral-300 rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-yellow-400 focus:border-neutral-950"
              />
            </div>

            <div className="flex items-center gap-1 p-1 bg-neutral-200/80 rounded-lg">
              {(['all', 'voice', 'sms', 'whatsapp', 'whatsapp_call', 'web'] as const).map((ch) => (
                <button
                  key={ch}
                  type="button"
                  onClick={() => setChannelFilter(ch)}
                  className={`flex-1 py-1.5 px-2 text-xs rounded-md transition-colors whitespace-nowrap ${
                    channelFilter === ch
                      ? 'bg-neutral-950 text-yellow-400 font-semibold shadow-xs'
                      : 'text-neutral-700 hover:text-neutral-950 font-medium'
                  }`}
                >
                  {ch === 'all'
                    ? 'All'
                    : ch === 'voice'
                    ? 'Calls'
                    : ch === 'whatsapp_call'
                    ? 'WA Calls'
                    : ch === 'whatsapp'
                    ? 'WhatsApp'
                    : ch === 'sms'
                    ? 'SMS'
                    : 'Web'}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-3 text-xs">
              {(['all', 'active', 'escalated', 'resolved'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`font-medium transition-colors whitespace-nowrap ${
                    statusFilter === st
                      ? 'text-neutral-950 underline decoration-yellow-400 decoration-2 underline-offset-4 font-semibold'
                      : 'text-neutral-500 hover:text-neutral-900'
                  }`}
                >
                  {st === 'all'
                    ? 'All Status'
                    : st === 'active'
                    ? 'Active'
                    : st === 'escalated'
                    ? 'Needs Staff'
                    : 'Answered'}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 divide-y divide-neutral-200 overflow-y-auto max-h-[540px]">
            {bizThreads.length === 0 ? (
              <div className="p-8 text-center space-y-2">
                <p className="text-sm font-medium text-neutral-950">
                  No matching conversations
                </p>
                <p className="text-xs text-neutral-500">
                  Start a test voice call or customer message to see live AI responses.
                </p>
                <button
                  type="button"
                  onClick={onOpenSimulator}
                  className="mt-2 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-neutral-950 bg-yellow-400 hover:bg-yellow-300 rounded-lg transition-colors"
                >
                  Test AI Agent
                </button>
              </div>
            ) : (
              bizThreads.map((t) => {
                const isSelected = activeThread?.id === t.id;
                const lastMsg = t.messages[t.messages.length - 1];
                const st = statusText(t.status);
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => onSelectThread(t.id)}
                    className={`w-full text-left p-4 transition-colors ${
                      isSelected
                        ? 'bg-neutral-950 text-white'
                        : 'hover:bg-neutral-100 text-neutral-950'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`text-sm font-medium truncate ${
                          isSelected ? 'text-white' : 'text-neutral-950'
                        }`}
                      >
                        {t.customerName}
                      </span>
                      <span
                        className={`text-xs font-mono tabular-nums shrink-0 ${
                          isSelected ? 'text-neutral-400' : 'text-neutral-500'
                        }`}
                      >
                        {formatTime(t.updatedAt)}
                      </span>
                    </div>
                    <div
                      className={`mt-1 flex items-center gap-1.5 text-xs ${
                        isSelected ? 'text-neutral-300' : 'text-neutral-500'
                      }`}
                    >
                      <span>{channelLabel(t.channel)}</span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={`font-medium ${
                          isSelected
                            ? t.status === 'escalated'
                              ? 'text-red-400'
                              : 'text-yellow-400'
                            : st.cls
                        }`}
                      >
                        {st.label}
                      </span>
                      {t.aiPaused && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span
                            className={`font-medium ${
                              isSelected ? 'text-yellow-300' : 'text-amber-700'
                            }`}
                          >
                            Staff Takeover
                          </span>
                        </>
                      )}
                    </div>
                    {t.topicSummary && (
                      <div
                        className={`mt-1 text-xs font-medium truncate ${
                          isSelected ? 'text-neutral-200' : 'text-neutral-700'
                        }`}
                      >
                        {t.topicSummary}
                      </div>
                    )}
                    {lastMsg && (
                      <p
                        className={`mt-1 text-xs line-clamp-2 leading-relaxed ${
                          isSelected ? 'text-neutral-400' : 'text-neutral-500'
                        }`}
                      >
                        {lastMsg.text}
                      </p>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right Column: Conversation Detail */}
        <div className="lg:col-span-8 flex flex-col bg-white">
          {!activeThread ? (
            <div className="flex-1 flex flex-col items-center justify-center p-10 text-center">
              <MessageSquare className="w-8 h-8 text-neutral-300" />
              <p className="mt-3 text-sm font-medium text-neutral-950">
                Select a customer call or message
              </p>
              <p className="mt-1 text-xs text-neutral-500 max-w-sm">
                Review AI answers, play back spoken voice responses, or step in with a manual reply anytime.
              </p>
            </div>
          ) : (
            <>
              <div className="px-6 py-4 border-b border-neutral-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    {activeThread.channel === 'voice' ? (
                      <Phone className="w-4 h-4 text-neutral-600 shrink-0" />
                    ) : (
                      <MessageSquare className="w-4 h-4 text-neutral-600 shrink-0" />
                    )}
                    <h3 className="text-sm font-semibold text-neutral-950 truncate">
                      {activeThread.customerName}
                    </h3>
                    <span className="text-xs text-neutral-500 font-mono tabular-nums">
                      {activeThread.customerContact}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center gap-1.5 text-xs text-neutral-500 flex-wrap">
                    <span>{channelLabel(activeThread.channel)}</span>
                    <span aria-hidden="true">·</span>
                    <span className={`font-medium ${statusText(activeThread.status).cls}`}>
                      {statusText(activeThread.status).label}
                    </span>
                    {activeThread.topicSummary && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-neutral-700">{activeThread.topicSummary}</span>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {activeThread.channel === 'whatsapp' && (
                    <button
                      type="button"
                      onClick={handleWhatsAppCall}
                      disabled={startingWhatsAppCall || activeThread.status === 'resolved'}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-neutral-300 text-neutral-800 hover:bg-neutral-100 disabled:opacity-50 whitespace-nowrap"
                    >
                      <PhoneCall className="w-3.5 h-3.5" />
                      {startingWhatsAppCall ? 'Calling...' : 'Call on WhatsApp'}
                    </button>
                  )}
                  {activeThread.status !== 'resolved' && activeThread.channel !== 'whatsapp_call' && (
                    <>
                      <button
                        type="button"
                        onClick={handleToggleAiPause}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                          activeThread.aiPaused
                            ? 'bg-yellow-400 border-yellow-500 text-neutral-950 hover:bg-yellow-300 font-semibold'
                            : 'bg-white border-neutral-300 text-neutral-800 hover:bg-neutral-100'
                        }`}
                      >
                        {activeThread.aiPaused ? (
                          <>
                            <PlayCircle className="w-3.5 h-3.5" />
                            Resume AI Auto-Reply
                          </>
                        ) : (
                          <>
                            <PauseCircle className="w-3.5 h-3.5" />
                            Take Over as Staff
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={handleResolveThread}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-neutral-800 bg-neutral-200/80 hover:bg-neutral-300/80 rounded-lg transition-colors whitespace-nowrap shrink-0"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Mark Answered
                      </button>
                    </>
                  )}
                </div>
              </div>

              {whatsAppCallError && (
                <div className="mx-6 mt-4 p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-800">
                  {whatsAppCallError}
                </div>
              )}

              {activeThread.status === 'escalated' && activeThread.escalationReason && (
                <div className="mx-6 mt-4 p-3.5 bg-red-50 border border-red-200 rounded-lg flex items-start gap-2.5 text-xs text-red-800">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                  <div>
                    <span className="font-semibold">Escalated to Staff: </span>
                    <span>{activeThread.escalationReason}</span>
                  </div>
                </div>
              )}

              {/* Transcript */}
              <div className="flex-1 p-6 space-y-4 overflow-y-auto max-h-[450px]">
                {activeThread.messages.map((msg) => {
                  const isCustomer = msg.sender === 'customer';
                  const isStaff = msg.sender === 'staff';
                  return (
                    <div
                      key={msg.id}
                      className={`flex flex-col ${
                        isCustomer ? 'items-start' : 'items-end'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 text-xs text-neutral-500 mb-1">
                        {isCustomer ? (
                          <User className="w-3 h-3" />
                        ) : (
                          <Bot className="w-3 h-3" />
                        )}
                        <span className="font-medium">
                          {isCustomer
                            ? activeThread.customerName
                            : isStaff
                            ? 'Staff Member'
                            : `${business.name} AI`}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {formatTime(msg.timestamp)}
                        </span>
                      </div>

                      <div
                        className={`max-w-xl px-4 py-2.5 rounded-xl text-sm leading-relaxed ${
                          isCustomer
                            ? 'bg-neutral-200/80 text-neutral-950'
                            : isStaff
                            ? 'bg-yellow-400 text-neutral-950 font-medium'
                            : 'bg-neutral-950 text-neutral-100'
                        }`}
                      >
                        <p>{msg.text}</p>
                        {msg.audioBase64 && (
                          <button
                            type="button"
                            onClick={() => playAudio(msg.id, msg.audioBase64!)}
                            className="mt-2 inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold bg-yellow-400 hover:bg-yellow-300 rounded-md text-neutral-950 transition-colors"
                          >
                            <Play className="w-3 h-3" />
                            {playingMsgId === msg.id
                              ? 'Playing Voice Reply...'
                              : 'Play Voice Reply'}
                          </button>
                        )}
                      </div>

                      {msg.toolTraces && msg.toolTraces.length > 0 && (
                        <div className="mt-1.5 max-w-xl space-y-1">
                          {msg.toolTraces.map((tr) => (
                            <div
                              key={tr.id}
                              className="text-xs font-mono text-neutral-600 bg-neutral-100 border border-neutral-200 rounded-md px-2.5 py-1.5"
                            >
                              <span className="font-semibold text-neutral-900">
                                {tr.toolName}:
                              </span>{' '}
                              {tr.summary}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Staff Direct Reply Bar (or terminal lock notice) */}
              {activeThread.status === 'resolved' ? (
                <div className="px-6 py-3.5 border-t border-neutral-200 bg-neutral-100 flex items-center justify-between gap-3 text-xs text-neutral-600">
                  <span>
                    This conversation is marked answered and archived.
                  </span>
                  <button
                    type="button"
                    onClick={onOpenSimulator}
                    className="font-semibold text-neutral-950 underline decoration-yellow-400 decoration-2 underline-offset-4 hover:text-neutral-700 whitespace-nowrap"
                  >
                    Start New Session
                  </button>
                </div>
              ) : activeThread.channel === 'whatsapp_call' ? (
                <div className="px-6 py-3.5 border-t border-neutral-200 bg-neutral-100 text-xs text-neutral-600">
                  WhatsApp voice calls are handled by the AI call gateway. Use the WhatsApp message thread for staff replies.
                </div>
              ) : (
                <form
                  onSubmit={handleStaffReply}
                  className="p-4 border-t border-neutral-200 bg-neutral-100 flex items-center gap-2.5"
                >
                  <input
                    type="text"
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder="Send a manual staff reply (pauses AI auto-reply on this thread)..."
                    className="flex-1 px-3.5 py-2 text-sm bg-white border border-neutral-300 rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-yellow-400 focus:border-neutral-950"
                  />
                  <button
                    type="submit"
                    disabled={sending || !replyText.trim()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-yellow-400 bg-neutral-950 hover:bg-neutral-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>Send Reply</span>
                  </button>
                </form>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
