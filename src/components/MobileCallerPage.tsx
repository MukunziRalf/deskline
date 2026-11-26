import React, { useEffect, useRef, useState } from 'react';
import {
  Bot,
  Mic,
  MicOff,
  PhoneCall,
  PhoneOff,
  Send,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { BusinessProfile, ConversationThread } from '../types';

interface MobileCallerPageProps {
  business: BusinessProfile;
  businesses: BusinessProfile[];
  onSelectBusiness: (id: string) => void;
  onExitMobileMode: () => void;
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const MobileCallerPage: React.FC<MobileCallerPageProps> = ({
  business,
  businesses,
  onSelectBusiness,
  onExitMobileMode,
}) => {
  const [callActive, setCallActive] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [callerName, setCallerName] = useState('');
  const [callerPhone, setCallerPhone] = useState('');
  const [thread, setThread] = useState<ConversationThread | null>(null);
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [sending, setSending] = useState(false);
  const [input, setInput] = useState('');
  const [error, setError] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!callActive) return;
    const id = window.setInterval(() => setElapsed((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [callActive]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [thread?.messages.length, sending, transcribing]);

  const playAudio = (base64?: string) => {
    if (!base64 || !voiceEnabled) return;
    if (audioRef.current) audioRef.current.pause();
    const audio = new Audio(`data:audio/wav;base64,${base64}`);
    audioRef.current = audio;
    audio.play().catch(() => {});
  };

  const startCall = async () => {
    setConnecting(true);
    setError(null);
    try {
      const resp = await fetch('/api/agent/call/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          businessId: business.id,
          callerName: callerName.trim() || 'Mobile Caller',
          callerContact: callerPhone.trim() || 'Mobile Browser Call',
          synthesizeVoice: voiceEnabled,
          source: 'mobile',
          business,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Could not start call.');
      setThread(data.thread);
      setElapsed(0);
      setCallActive(true);
      playAudio(data.greetingMessage?.audioBase64);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setConnecting(false);
    }
  };

  const hangUp = () => {
    if (audioRef.current) audioRef.current.pause();
    if (recording && mediaRecorderRef.current) mediaRecorderRef.current.stop();
    setRecording(false);
    setCallActive(false);
    setElapsed(0);
  };

  const sendMessage = async (text: string) => {
    const clean = text.trim();
    if (!clean || sending) return;
    if (!callActive) {
      setCallActive(true);
      setElapsed(0);
    }
    setSending(true);
    setError(null);
    setInput('');
    try {
      const resp = await fetch('/api/agent/message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          businessId: business.id,
          threadId: thread?.id,
          channel: 'voice',
          customerName: callerName.trim() || 'Mobile Caller',
          customerContact: callerPhone.trim() || 'Mobile Browser Call',
          message: clean,
          synthesizeVoice: voiceEnabled,
          source: 'mobile',
          business,
          thread: thread || undefined,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'AI reply failed.');
      if (data.thread) setThread(data.thread);
      playAudio(data.replyMessage?.audioBase64);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSending(false);
    }
  };

  const toggleMic = async () => {
    if (recording) {
      mediaRecorderRef.current?.stop();
      setRecording(false);
      return;
    }
    if (audioRef.current) audioRef.current.pause();
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : 'audio/mp4';
      const recorder = new MediaRecorder(stream, { mimeType });
      chunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: mimeType });
        if (blob.size === 0) return;
        setTranscribing(true);
        try {
          const reader = new FileReader();
          const base64: string = await new Promise((resolve, reject) => {
            reader.onloadend = () => {
              const res = String(reader.result || '');
              const idx = res.indexOf(',');
              resolve(idx >= 0 ? res.slice(idx + 1) : res);
            };
            reader.onerror = reject;
            reader.readAsDataURL(blob);
          });
          const resp = await fetch('/api/agent/transcribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ base64Audio: base64, mimeType }),
          });
          const data = await resp.json();
          if (!resp.ok) throw new Error(data.error || 'Transcription failed');
          if (data.text) await sendMessage(data.text);
        } catch (err) {
          setError((err as Error).message);
        } finally {
          setTranscribing(false);
        }
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecording(true);
    } catch {
      setError('Microphone access denied. Type your question below to chat with the AI.');
    }
  };

  return (
    <div className="min-h-screen flex flex-col max-w-md mx-auto border-x border-neutral-300 bg-neutral-100">
      <header className="px-4 py-3.5 border-b border-neutral-800 flex items-center justify-between gap-3 bg-neutral-950 text-white shrink-0">
        <div className="min-w-0">
          <div className="text-xs text-yellow-400">AI Customer Agent</div>
          <select
            aria-label="Choose business to contact"
            value={business.id}
            onChange={(e) => {
              hangUp();
              setThread(null);
              onSelectBusiness(e.target.value);
            }}
            className="font-display font-semibold text-sm text-white bg-transparent focus:outline-none truncate max-w-[200px]"
          >
            {businesses.map((b) => (
              <option key={b.id} value={b.id} className="bg-neutral-900 text-white">
                {b.name}
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          onClick={() => setVoiceEnabled((v) => !v)}
          className="min-h-[40px] px-3 text-xs font-medium text-neutral-200 bg-neutral-900 border border-neutral-700 rounded-lg inline-flex items-center gap-1.5 shrink-0"
        >
          {voiceEnabled ? (
            <>
              <Volume2 className="w-4 h-4 text-yellow-400" />
              Audio
            </>
          ) : (
            <>
              <VolumeX className="w-4 h-4 text-neutral-400" />
              Muted
            </>
          )}
        </button>
      </header>

      <div className="flex-1 flex flex-col p-4 space-y-4 overflow-y-auto bg-white">
        {!callActive ? (
          <div className="bg-neutral-100 border border-neutral-300 rounded-xl p-5 space-y-4">
            <div className="text-center space-y-1">
              <div className="text-base font-display font-semibold text-neutral-950">
                {business.name}
              </div>
              <div className="text-xs font-mono text-neutral-700 tabular-nums">
                {business.phone}
              </div>
              <div className="text-xs text-neutral-500">{business.hoursSummary}</div>
            </div>

            <div className="space-y-2.5">
              <input
                type="text"
                value={callerName}
                onChange={(e) => setCallerName(e.target.value)}
                placeholder="Your name (optional)"
                className="w-full min-h-[44px] px-3.5 text-sm bg-white border border-neutral-300 rounded-lg focus:outline-none focus:border-neutral-950"
              />
              <input
                type="tel"
                value={callerPhone}
                onChange={(e) => setCallerPhone(e.target.value)}
                placeholder="Your mobile number (optional)"
                className="w-full min-h-[44px] px-3.5 text-sm font-mono bg-white border border-neutral-300 rounded-lg focus:outline-none focus:border-neutral-950"
              />
            </div>

            <button
              type="button"
              disabled={connecting}
              onClick={startCall}
              className="w-full min-h-[48px] flex items-center justify-center gap-2 bg-yellow-400 hover:bg-yellow-300 text-neutral-950 text-sm font-semibold rounded-xl transition-colors"
            >
              <PhoneCall className="w-4 h-4" />
              <span>{connecting ? 'Connecting...' : 'Tap to Call AI Agent'}</span>
            </button>
          </div>
        ) : (
          <div className="bg-neutral-950 text-white rounded-xl p-4 flex items-center justify-between">
            <div>
              <div className="text-xs text-neutral-400">Connected to AI</div>
              <div className="text-xl font-mono font-semibold text-yellow-400 tabular-nums mt-0.5">
                {formatDuration(elapsed)}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={sending || transcribing}
                onClick={toggleMic}
                className={`min-h-[44px] px-4 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 ${
                  recording
                    ? 'bg-red-600 text-white'
                    : 'bg-yellow-400 text-neutral-950 hover:bg-yellow-300'
                }`}
              >
                {recording ? (
                  <>
                    <MicOff className="w-4 h-4" />
                    Stop
                  </>
                ) : (
                  <>
                    <Mic className="w-4 h-4" />
                    Speak
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={hangUp}
                className="min-h-[44px] px-3.5 bg-red-600 hover:bg-red-700 text-white rounded-lg text-xs font-semibold inline-flex items-center gap-1"
                aria-label="Hang up"
              >
                <PhoneOff className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {error && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700">
            {error}
          </div>
        )}

        <div className="flex-1 space-y-3">
          {thread?.messages.map((m) => {
            const isCaller = m.sender === 'customer';
            return (
              <div
                key={m.id}
                className={`flex flex-col ${isCaller ? 'items-end' : 'items-start'}`}
              >
                <div className="flex items-center gap-1 text-[11px] text-neutral-500 mb-1">
                  {!isCaller && <Bot className="w-3 h-3" />}
                  <span>{isCaller ? 'You' : `${business.name} AI`}</span>
                </div>
                <div
                  className={`max-w-[85%] px-3.5 py-2.5 rounded-xl text-sm leading-relaxed ${
                    isCaller
                      ? 'bg-neutral-950 text-white'
                      : 'bg-neutral-200/80 text-neutral-950'
                  }`}
                >
                  {m.text}
                </div>
              </div>
            );
          })}
          {(sending || transcribing) && (
            <div className="text-xs text-neutral-500">
              {transcribing ? 'Transcribing your voice...' : 'AI is responding...'}
            </div>
          )}
          <div ref={bottomRef} />
        </div>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          sendMessage(input);
        }}
        className="p-3 border-t border-neutral-200 bg-neutral-100 flex items-center gap-2 shrink-0"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          disabled={sending || transcribing}
          placeholder="Ask any question..."
          className="flex-1 min-h-[44px] px-3 text-sm bg-white border border-neutral-300 rounded-lg focus:outline-none focus:border-neutral-950"
        />
        <button
          type="submit"
          disabled={sending || transcribing || !input.trim()}
          className="min-h-[44px] px-4 bg-neutral-950 text-yellow-400 text-sm font-semibold rounded-lg disabled:opacity-50 inline-flex items-center gap-1.5"
        >
          <Send className="w-4 h-4" />
        </button>
      </form>

      <div className="py-2 px-4 text-center border-t border-neutral-200 bg-white">
        <button
          type="button"
          onClick={onExitMobileMode}
          className="text-xs text-neutral-600 hover:text-neutral-950 underline decoration-yellow-400 decoration-2 underline-offset-4"
        >
          Switch to Staff Workspace
        </button>
      </div>
    </div>
  );
};
