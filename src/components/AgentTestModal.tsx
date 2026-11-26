import React, { useEffect, useRef, useState } from 'react';
import {
  Bot,
  Mic,
  MicOff,
  Phone,
  RotateCcw,
  Send,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  BusinessProfile,
  ConversationThread,
  InboundChannel,
} from '../types';

interface AgentTestModalProps {
  business: BusinessProfile;
  onClose: () => void;
  onPersistThread: (thread: ConversationThread) => Promise<void>;
}

export const AgentTestModal: React.FC<AgentTestModalProps> = ({
  business,
  onClose,
  onPersistThread,
}) => {
  const [channel, setChannel] = useState<InboundChannel>('voice');
  const [thread, setThread] = useState<ConversationThread | null>(null);
  const [input, setInput] = useState('');
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [sending, setSending] = useState(false);
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [thread?.messages.length, sending]);

  useEffect(() => {
    return () => {
      if (audioRef.current) audioRef.current.pause();
    };
  }, []);

  const playBase64Audio = (base64: string) => {
    if (!voiceEnabled) return;
    if (audioRef.current) audioRef.current.pause();
    const audio = new Audio(`data:audio/wav;base64,${base64}`);
    audioRef.current = audio;
    audio.play().catch(() => {});
  };

  const resetSession = (nextChannel?: InboundChannel) => {
    if (audioRef.current) audioRef.current.pause();
    if (nextChannel) setChannel(nextChannel);
    setThread(null);
    setError(null);
  };

  const sendCustomerMessage = async (
    textToSend: string,
    overrideChannel?: InboundChannel
  ) => {
    const clean = textToSend.trim();
    if (!clean || sending) return;

    const activeChannel = overrideChannel || channel;
    setSending(true);
    setError(null);
    setInput('');

    try {
      const cleanThreadForApi = thread
        ? {
            ...thread,
            messages: thread.messages.map(({ audioBase64: _a, ...rest }) => rest),
          }
        : undefined;

      const resp = await fetch('/api/agent/message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          businessId: business.id,
          threadId: thread?.id,
          channel: activeChannel,
          message: clean,
          synthesizeVoice: activeChannel === 'voice' && voiceEnabled,
          business,
          thread: cleanThreadForApi,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'AI agent request failed');
      }
      if (data.thread) {
        setThread(data.thread);
        await onPersistThread(data.thread);
      }
      if (data.replyMessage?.audioBase64) {
        playBase64Audio(data.replyMessage.audioBase64);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSending(false);
    }
  };

  const toggleRecording = async () => {
    if (recording) {
      mediaRecorderRef.current?.stop();
      setRecording(false);
      return;
    }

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
              const result = String(reader.result || '');
              const idx = result.indexOf(',');
              resolve(idx >= 0 ? result.slice(idx + 1) : result);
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
          if (!resp.ok) {
            throw new Error(data.error || 'Voice transcription failed');
          }
          if (data.text) {
            await sendCustomerMessage(data.text, 'voice');
          } else {
            setError('No speech detected. Try speaking again or typing below.');
          }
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
      setError(
        'Microphone access unavailable. Type a customer message or pick a sample prompt.'
      );
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="simulator-title"
        className="w-full max-w-3xl bg-white border border-neutral-300 rounded-xl shadow-2xl flex flex-col max-h-[90vh] overflow-hidden"
      >
        <div className="px-6 py-4 bg-neutral-950 border-b border-neutral-800 flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <h2
              id="simulator-title"
              className="text-base font-semibold text-white truncate"
            >
              Test AI Customer Agent
            </h2>
            <p className="text-xs text-neutral-400 mt-0.5 truncate">
              {business.name} · {business.hoursSummary}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {channel === 'voice' && (
              <button
                type="button"
                onClick={() => setVoiceEnabled((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-neutral-200 bg-neutral-900 border border-neutral-700 rounded-lg hover:bg-neutral-800 whitespace-nowrap"
              >
                {voiceEnabled ? (
                  <>
                    <Volume2 className="w-3.5 h-3.5 text-yellow-400" />
                    Voice On
                  </>
                ) : (
                  <>
                    <VolumeX className="w-3.5 h-3.5 text-neutral-400" />
                    Muted
                  </>
                )}
              </button>
            )}
            <button
              type="button"
              onClick={() => resetSession()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-neutral-200 bg-neutral-900 border border-neutral-700 rounded-lg hover:bg-neutral-800 whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              New Session
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-neutral-400 hover:text-white rounded-md"
              aria-label="Close test modal"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="px-6 py-3 bg-neutral-100 border-b border-neutral-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-1 p-1 bg-neutral-200/80 rounded-lg self-start">
            {(['voice', 'sms', 'web'] as const).map((ch) => (
              <button
                key={ch}
                type="button"
                onClick={() => resetSession(ch)}
                className={`px-3 py-1.5 text-xs rounded-md transition-colors whitespace-nowrap ${
                  channel === ch
                    ? 'bg-neutral-950 text-yellow-400 font-semibold shadow-xs'
                    : 'text-neutral-700 hover:text-neutral-950 font-medium'
                }`}
              >
                {ch === 'voice' ? 'Voice Call' : ch === 'sms' ? 'SMS' : 'Web Chat'}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs text-neutral-600">Quick prompts:</span>
            {business.samplePrompts.map((sp) => (
              <button
                key={sp.label}
                type="button"
                disabled={sending}
                onClick={() => {
                  if (sp.channel !== channel) {
                    setChannel(sp.channel);
                    setThread(null);
                  }
                  sendCustomerMessage(sp.message, sp.channel);
                }}
                className="px-2.5 py-1 text-xs font-medium text-neutral-800 bg-white border border-neutral-300 hover:border-neutral-950 rounded-md transition-colors whitespace-nowrap"
              >
                {sp.label}
              </button>
            ))}
          </div>
        </div>

        {error && (
          <div className="mx-6 mt-4 p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 shrink-0">
            {error}
          </div>
        )}

        <div className="flex-1 p-6 space-y-4 overflow-y-auto min-h-[280px]">
          <div className="flex flex-col items-start">
            <div className="flex items-center gap-1.5 text-xs text-neutral-500 mb-1">
              <Bot className="w-3.5 h-3.5" />
              <span className="font-medium">
                {business.name} AI ({channel === 'voice' ? business.voiceName : channel.toUpperCase()})
              </span>
            </div>
            <div className="max-w-xl px-4 py-2.5 rounded-xl bg-neutral-200/80 text-neutral-950 text-sm leading-relaxed">
              {business.greetingScript}
            </div>
          </div>

          {thread?.messages.map((msg) => {
            const isCustomer = msg.sender === 'customer';
            return (
              <div
                key={msg.id}
                className={`flex flex-col ${
                  isCustomer ? 'items-end' : 'items-start'
                }`}
              >
                <div className="text-xs text-neutral-500 mb-1">
                  {isCustomer ? 'Customer' : `${business.name} AI`}
                </div>
                <div
                  className={`max-w-xl px-4 py-2.5 rounded-xl text-sm leading-relaxed ${
                    isCustomer
                      ? 'bg-neutral-950 text-white'
                      : 'bg-neutral-200/80 text-neutral-950'
                  }`}
                >
                  {msg.text}
                  {msg.audioBase64 && (
                    <button
                      type="button"
                      onClick={() => playBase64Audio(msg.audioBase64!)}
                      className="mt-2 inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold bg-yellow-400 hover:bg-yellow-300 text-neutral-950 rounded-md transition-colors"
                    >
                      <Phone className="w-3 h-3" />
                      Replay Audio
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

          {(sending || transcribing) && (
            <div className="text-xs text-neutral-500">
              {transcribing
                ? 'Transcribing customer voice...'
                : 'Checking business knowledge and replying...'}
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendCustomerMessage(input);
          }}
          className="p-4 border-t border-neutral-200 bg-neutral-100 flex items-center gap-2.5 shrink-0"
        >
          {channel === 'voice' && (
            <button
              type="button"
              disabled={sending || transcribing}
              onClick={toggleRecording}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                recording
                  ? 'bg-red-600 border-red-600 text-white hover:bg-red-700'
                  : 'bg-white border-neutral-300 text-neutral-800 hover:bg-neutral-200'
              }`}
            >
              {recording ? (
                <>
                  <MicOff className="w-4 h-4" />
                  <span>Stop</span>
                </>
              ) : (
                <>
                  <Mic className="w-4 h-4" />
                  <span>Speak</span>
                </>
              )}
            </button>
          )}

          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={sending || transcribing}
            placeholder={
              channel === 'voice'
                ? 'Speak or type a customer question...'
                : 'Type an inbound customer message...'
            }
            className="flex-1 px-3.5 py-2 text-sm bg-white border border-neutral-300 rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-yellow-400 focus:border-neutral-950"
          />

          <button
            type="submit"
            disabled={sending || transcribing || !input.trim()}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-neutral-950 bg-yellow-400 hover:bg-yellow-300 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Send</span>
          </button>
        </form>
      </div>
    </div>
  );
};
