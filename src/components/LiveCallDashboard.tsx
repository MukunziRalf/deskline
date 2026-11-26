import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Clock,
  Headphones,
  MessageSquare,
  PhoneCall,
  PhoneIncoming,
  RefreshCw,
} from 'lucide-react';
import type { BusinessProfile, ConversationThread } from '../types';

interface LiveCallDashboardProps {
  business: BusinessProfile;
  conversations: ConversationThread[];
  onSelectThread: (threadId: string) => void;
  onRefresh: () => Promise<void>;
  onOpenSimulator: () => void;
}

function formatDurationMMSS(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function computeCallDurationSeconds(
  thread: ConversationThread,
  nowMs: number
): number {
  if (!thread.messages.length) {
    if (thread.status === 'active') {
      const updatedMs = new Date(thread.updatedAt).getTime();
      return Number.isFinite(updatedMs)
        ? Math.max(0, Math.floor((nowMs - updatedMs) / 1000))
        : 0;
    }
    return 0;
  }

  const startMs = new Date(thread.messages[0].timestamp).getTime();
  const lastMs = new Date(
    thread.messages[thread.messages.length - 1].timestamp
  ).getTime();

  if (!Number.isFinite(startMs)) return 0;

  if (thread.status === 'active') {
    // Active call duration advances live from call start
    const endMs = Math.max(nowMs, Number.isFinite(lastMs) ? lastMs : startMs);
    return Math.max(0, Math.floor((endMs - startMs) / 1000));
  }

  if (!Number.isFinite(lastMs)) return 0;
  return Math.max(0, Math.floor((lastMs - startMs) / 1000));
}

export const LiveCallDashboard: React.FC<LiveCallDashboardProps> = ({
  business,
  conversations,
  onSelectThread,
  onRefresh,
  onOpenSimulator,
}) => {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [refreshing, setRefreshing] = useState(false);

  const bizThreads = useMemo(
    () => conversations.filter((c) => c.businessId === business.id),
    [conversations, business.id]
  );

  const voiceThreads = useMemo(
    () => bizThreads.filter((c) => c.channel === 'voice'),
    [bizThreads]
  );

  const activeVoiceCall = useMemo(() => {
    const active = voiceThreads.filter((c) => c.status === 'active');
    if (!active.length) return null;
    return [...active].sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    )[0];
  }, [voiceThreads]);

  const activeVoiceCount = useMemo(
    () => voiceThreads.filter((c) => c.status === 'active').length,
    [voiceThreads]
  );

  useEffect(() => {
    if (!activeVoiceCall) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, [activeVoiceCall]);

  const metrics = useMemo(() => {
    const totalCalls = voiceThreads.length;
    const aiAnsweredCalls = voiceThreads.filter((t) => !t.aiPaused).length;
    const closedVoiceCalls = voiceThreads.filter((t) => t.status !== 'active');
    const durationPool = closedVoiceCalls.length > 0 ? closedVoiceCalls : voiceThreads;

    const totalSeconds = durationPool.reduce(
      (acc, thread) => acc + computeCallDurationSeconds(thread, nowMs),
      0
    );
    const avgDurationSeconds =
      durationPool.length > 0 ? Math.round(totalSeconds / durationPool.length) : 0;

    const messagingThreads = bizThreads.filter((t) => t.channel !== 'voice');
    const escalatedThreads = bizThreads.filter((t) => t.status === 'escalated');

    const activeCallElapsed = activeVoiceCall
      ? computeCallDurationSeconds(activeVoiceCall, nowMs)
      : 0;

    return {
      totalCalls,
      aiAnsweredCalls,
      avgDurationSeconds,
      messagingCount: messagingThreads.length,
      escalatedCount: escalatedThreads.length,
      activeCallElapsed,
    };
  }, [bizThreads, voiceThreads, activeVoiceCall, nowMs]);

  const handleManualRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefresh();
      setNowMs(Date.now());
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <section
      aria-label="Live Call Dashboard"
      className="bg-white border border-neutral-300 rounded-xl overflow-hidden"
    >
      {/* Header Bar */}
      <div className="px-6 py-4 bg-neutral-950 border-b border-neutral-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <h2 className="text-sm font-display font-semibold text-white whitespace-nowrap tracking-wide">
            Live Call Dashboard
          </h2>
          <span className="text-neutral-600" aria-hidden="true">
            ·
          </span>
          <span className="text-xs text-neutral-400 truncate">
            {business.name} · Voice Persona {business.voiceName}
          </span>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={handleManualRefresh}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-neutral-200 bg-neutral-900 border border-neutral-700 hover:bg-neutral-800 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`}
            />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={onOpenSimulator}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-neutral-950 bg-yellow-400 hover:bg-yellow-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Headphones className="w-3.5 h-3.5" />
            <span>Place Test Call</span>
          </button>
        </div>
      </div>

      {/* 4-Column Real-Time Metrics Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-neutral-200 bg-neutral-50">
        {/* Metric 1: Total Calls Handled */}
        <div className="p-6 flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between text-xs font-medium text-neutral-500">
            <span>Total Calls Handled</span>
            <PhoneIncoming className="w-3.5 h-3.5 text-neutral-400" />
          </div>
          <div className="text-3xl font-display font-semibold text-neutral-950 font-mono tabular-nums">
            {metrics.totalCalls}
          </div>
          <div className="text-xs text-neutral-600 font-mono tabular-nums">
            {metrics.aiAnsweredCalls} AI-answered · {voiceThreads.filter((t) => t.status === 'resolved').length} completed
          </div>
        </div>

        {/* Metric 2: Average Call Duration */}
        <div className="p-6 flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between text-xs font-medium text-neutral-500">
            <span>Average Call Duration</span>
            <Clock className="w-3.5 h-3.5 text-neutral-400" />
          </div>
          <div className="text-3xl font-display font-semibold text-neutral-950 font-mono tabular-nums">
            {formatDurationMMSS(metrics.avgDurationSeconds)}
          </div>
          <div className="text-xs text-neutral-600">
            {voiceThreads.length > 0
              ? `Measured across ${voiceThreads.length} voice ${voiceThreads.length === 1 ? 'session' : 'sessions'}`
              : 'No voice sessions recorded yet'}
          </div>
        </div>

        {/* Metric 3: Current Active Call Status */}
        <div
          className={`p-6 flex flex-col justify-between gap-2 ${
            activeVoiceCall ? 'bg-neutral-900 text-white' : ''
          }`}
        >
          <div
            className={`flex items-center justify-between text-xs font-medium ${
              activeVoiceCall ? 'text-neutral-400' : 'text-neutral-500'
            }`}
          >
            <span>Current Active Call Status</span>
            <PhoneCall
              className={`w-3.5 h-3.5 ${
                activeVoiceCall ? 'text-yellow-400' : 'text-neutral-400'
              }`}
            />
          </div>

          {activeVoiceCall ? (
            <>
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-lg font-display font-semibold text-yellow-400 whitespace-nowrap">
                  {activeVoiceCall.aiPaused ? 'Staff On Call' : 'Live AI Call'}
                </span>
                <span className="text-xl font-mono font-semibold text-white tabular-nums">
                  {formatDurationMMSS(metrics.activeCallElapsed)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 text-xs text-neutral-300">
                <span className="truncate">
                  {activeVoiceCall.customerName}
                  {activeVoiceCount > 1 ? ` (+${activeVoiceCount - 1} more)` : ''}
                </span>
                <button
                  type="button"
                  onClick={() => onSelectThread(activeVoiceCall.id)}
                  className="inline-flex items-center gap-0.5 font-medium text-yellow-400 hover:text-yellow-300 whitespace-nowrap shrink-0"
                >
                  <span>Inspect</span>
                  <ArrowUpRight className="w-3 h-3" />
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="text-lg font-display font-semibold text-neutral-950">
                Standby · Ready
              </div>
              <div className="text-xs text-neutral-600 font-mono tabular-nums truncate">
                Line {business.phone}
              </div>
            </>
          )}
        </div>

        {/* Metric 4: Messages & Staff Escalations */}
        <div className="p-6 flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between text-xs font-medium text-neutral-500">
            <span>SMS &amp; Web Messages</span>
            <MessageSquare className="w-3.5 h-3.5 text-neutral-400" />
          </div>
          <div className="text-3xl font-display font-semibold text-neutral-950 font-mono tabular-nums">
            {metrics.messagingCount}
          </div>
          <div
            className={`text-xs font-medium ${
              metrics.escalatedCount > 0 ? 'text-red-700' : 'text-neutral-600'
            }`}
          >
            {metrics.escalatedCount > 0
              ? `${metrics.escalatedCount} escalated to staff`
              : 'All inquiries handled cleanly'}
          </div>
        </div>
      </div>
    </section>
  );
};
