import React, { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  Bot,
  Check,
  Copy,
  ExternalLink,
  MessageSquare,
  Mic,
  MicOff,
  Phone,
  PhoneCall,
  PhoneOff,
  PhoneOutgoing,
  Send,
  Smartphone,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  BusinessProfile,
  ConversationThread,
  InboundChannel,
} from '../types';

interface PhoneLineViewProps {
  business: BusinessProfile;
  onPersistThread: (thread: ConversationThread) => Promise<void>;
  onAssignBusinessNumber: (phoneNumber: string) => Promise<{ syncMessage: string }>;
  onJumpToInbox: () => void;
  onJumpToKnowledge: () => void;
}

function formatCallDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const PhoneLineView: React.FC<PhoneLineViewProps> = ({
  business,
  onPersistThread,
  onAssignBusinessNumber,
  onJumpToInbox,
  onJumpToKnowledge,
}) => {
  const [deskChannel, setDeskChannel] = useState<InboundChannel>('voice');
  const [callActive, setCallActive] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [callerName, setCallerName] = useState('');
  const [callerPhone, setCallerPhone] = useState('');
  const [thread, setThread] = useState<ConversationThread | null>(null);
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [sending, setSending] = useState(false);
  const [aiSpeaking, setAiSpeaking] = useState(false);
  const [input, setInput] = useState('');
  const [error, setError] = useState<string | null>(null);

  // Business phone & Twilio carrier state
  const [telephonyStatus, setTelephonyStatus] = useState<{
    configured: boolean;
    twilioNumber: string | null;
    twilioNumberOwned?: boolean;
    appUrl: string;
    isPreviewAuthGated?: boolean;
  } | null>(null);
  const [twilioNumbers, setTwilioNumbers] = useState<
    Array<{ sid: string; phoneNumber: string; friendlyName: string }>
  >([]);
  const [editingNumber, setEditingNumber] = useState(false);
  const [businessNumberInput, setBusinessNumberInput] = useState(business.phone);
  const [savingNumber, setSavingNumber] = useState(false);
  const [numberNotice, setNumberNotice] = useState<string | null>(null);
  const [whatsAppStatus, setWhatsAppStatus] = useState<{
    configured: boolean;
    callGatewayConfigured: boolean;
    phoneNumberId: string | null;
    businessId: string | null;
    graphApiVersion: string;
    webhookUrl: string;
    isPreviewAuthGated: boolean;
  } | null>(null);

  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [mobileToCall, setMobileToCall] = useState('');
  const [callingMobile, setCallingMobile] = useState(false);
  const [mobileCallNotice, setMobileCallNotice] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setBusinessNumberInput(business.phone);
    setNumberNotice(null);
    setEditingNumber(false);
  }, [business.id, business.phone]);

  useEffect(() => {
    fetch('/api/telephony/status')
      .then((r) => r.json())
      .then((data) => {
        setTelephonyStatus(data);
        if (data?.configured) {
          fetch('/api/telephony/numbers')
            .then((r) => r.json())
            .then((numData) => {
              if (Array.isArray(numData?.numbers)) {
                setTwilioNumbers(numData.numbers);
              }
            })
            .catch(() => {});
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    fetch('/api/whatsapp/status')
      .then((r) => r.json())
      .then((data) => setWhatsAppStatus(data))
      .catch(() => {});
  }, []);

  const publicOrigin =
    telephonyStatus?.appUrl && !telephonyStatus.appUrl.includes('localhost')
      ? telephonyStatus.appUrl
      : typeof window !== 'undefined'
      ? window.location.origin
      : 'http://localhost:3000';

  const mobileCallUrl = `${publicOrigin}/?mode=mobile-call&businessId=${encodeURIComponent(
    business.id
  )}`;

  useEffect(() => {
    QRCode.toDataURL(mobileCallUrl, { width: 168, margin: 1 })
      .then((url) => setQrDataUrl(url))
      .catch(() => setQrDataUrl(''));
  }, [mobileCallUrl]);

  const handleCopy = (key: string, value: string) => {
    navigator.clipboard?.writeText(value).catch(() => {});
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 2000);
  };

  const handleAssignBusinessNumber = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!businessNumberInput.trim()) return;
    setSavingNumber(true);
    setNumberNotice(null);
    try {
      const data = await onAssignBusinessNumber(businessNumberInput.trim());
      setNumberNotice(data.syncMessage || 'Business phone number saved.');
      setEditingNumber(false);
    } catch (err) {
      setNumberNotice((err as Error).message);
    } finally {
      setSavingNumber(false);
    }
  };

  const handlePlaceMobileCarrierCall = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mobileToCall.trim()) return;
    setCallingMobile(true);
    setMobileCallNotice(null);
    try {
      const resp = await fetch('/api/telephony/outbound-call', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          businessId: business.id,
          toNumber: mobileToCall.trim(),
          business,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Unable to place mobile phone call.');
      }
      setMobileCallNotice({
        type: 'success',
        text: `Calling ${data.to} from ${data.from} right now. Answer your phone to speak with ${business.name} AI.`,
      });
    } catch (err) {
      setMobileCallNotice({
        type: 'error',
        text: (err as Error).message,
      });
    } finally {
      setCallingMobile(false);
    }
  };

  useEffect(() => {
    endCall();
    setThread(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [business.id]);

  useEffect(() => {
    if (!callActive) return;
    const id = window.setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [callActive]);

  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [thread?.messages.length, sending, transcribing]);

  useEffect(() => {
    return () => {
      if (audioRef.current) audioRef.current.pause();
    };
  }, []);

  const playChime = () => {
    try {
      const ctx = new AudioContext();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(440, ctx.currentTime);
      osc.frequency.setValueAtTime(480, ctx.currentTime + 0.12);
      gain.gain.setValueAtTime(0.05, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.36);
    } catch {
      // Ignore audio context restriction
    }
  };

  const playWavBase64 = (base64?: string) => {
    if (!base64 || !voiceEnabled) return;
    if (audioRef.current) audioRef.current.pause();
    const audio = new Audio(`data:audio/wav;base64,${base64}`);
    audioRef.current = audio;
    setAiSpeaking(true);
    audio.onended = () => setAiSpeaking(false);
    audio.onerror = () => setAiSpeaking(false);
    audio.play().catch(() => setAiSpeaking(false));
  };

  const startCall = async () => {
    setConnecting(true);
    setError(null);
    setDeskChannel('voice');
    playChime();

    try {
      const resp = await fetch('/api/agent/call/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          businessId: business.id,
          callerName: callerName.trim() || undefined,
          callerContact: callerPhone.trim() || undefined,
          synthesizeVoice: voiceEnabled,
          business,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Unable to connect call to AI agent.');
      }
      setThread(data.thread);
      setElapsedSeconds(0);
      setCallActive(true);
      if (data.greetingMessage?.audioBase64) {
        playWavBase64(data.greetingMessage.audioBase64);
      }
      if (data.thread) {
        await onPersistThread(data.thread);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setConnecting(false);
    }
  };

  const endCall = () => {
    if (audioRef.current) audioRef.current.pause();
    if (recording && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
    }
    setRecording(false);
    setAiSpeaking(false);
    setCallActive(false);
    setElapsedSeconds(0);
  };

  const sendCustomerTurn = async (
    text: string,
    overrideChannel?: InboundChannel
  ) => {
    const clean = text.trim();
    if (!clean || sending) return;

    const targetChannel = overrideChannel || deskChannel;
    if (overrideChannel && overrideChannel !== deskChannel) {
      setDeskChannel(overrideChannel);
      setThread(null);
    }

    const activeThreadId =
      overrideChannel && overrideChannel !== deskChannel
        ? undefined
        : thread?.id;

    if (targetChannel === 'voice' && !callActive) {
      setCallActive(true);
      setElapsedSeconds(0);
    }

    setSending(true);
    setError(null);
    setInput('');

    try {
      const cleanThreadForApi =
        thread && (!overrideChannel || overrideChannel === deskChannel)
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
          threadId: activeThreadId,
          channel: targetChannel,
          customerName: callerName.trim() || undefined,
          customerContact: callerPhone.trim() || undefined,
          message: clean,
          synthesizeVoice: targetChannel === 'voice' && voiceEnabled,
          business,
          thread: cleanThreadForApi,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'AI agent could not respond.');
      }
      if (data.thread) {
        setThread(data.thread);
        await onPersistThread(data.thread);
      }
      if (data.replyMessage?.audioBase64) {
        playWavBase64(data.replyMessage.audioBase64);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSending(false);
    }
  };

  const toggleMicrophone = async () => {
    if (recording) {
      mediaRecorderRef.current?.stop();
      setRecording(false);
      return;
    }

    if (audioRef.current) {
      audioRef.current.pause();
      setAiSpeaking(false);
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
            await sendCustomerTurn(data.text, 'voice');
          } else {
            setError('No speech detected. Tap Speak and talk clearly into your microphone.');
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
        'Microphone access is blocked or unavailable. You can still type or use sample questions on the right.'
      );
    }
  };

  const catalogCount = business.knowledgeBase?.catalog?.length || 0;
  const faqCount = business.knowledgeBase?.faqs?.length || 0;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left Column: Direct AI Phone & Chat Handset */}
        <div className="lg:col-span-5 flex flex-col gap-6">
          <div className="bg-white border border-neutral-300 rounded-xl p-6 space-y-5 flex-1">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <div className="text-xs font-medium text-neutral-500">
                  AI Customer Answering Line
                </div>
                <h2 className="text-lg font-display font-semibold text-neutral-950 mt-0.5 truncate">
                  {business.name}
                </h2>
                <div className="mt-1 flex items-center gap-2.5 flex-wrap">
                  <a
                    href={`tel:${business.phone.replace(/[^\d+]/g, '')}`}
                    className="text-sm font-mono font-semibold text-neutral-950 underline decoration-yellow-400 decoration-2 underline-offset-4 hover:text-neutral-700 tabular-nums"
                  >
                    {business.phone}
                  </a>
                  <button
                    type="button"
                    onClick={() => setEditingNumber((v) => !v)}
                    className="text-xs font-medium text-neutral-600 hover:text-neutral-950 underline"
                  >
                    {editingNumber ? 'Cancel' : 'Change Number'}
                  </button>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setVoiceEnabled((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-neutral-800 bg-neutral-100 border border-neutral-300 rounded-lg hover:bg-neutral-200 shrink-0 whitespace-nowrap"
              >
                {voiceEnabled ? (
                  <>
                    <Volume2 className="w-3.5 h-3.5 text-neutral-950" />
                    Speaker On
                  </>
                ) : (
                  <>
                    <VolumeX className="w-3.5 h-3.5 text-neutral-400" />
                    Muted
                  </>
                )}
              </button>
            </div>

            {/* Channel Switcher */}
            <div className="flex items-center gap-1 p-1 bg-neutral-200/80 rounded-lg">
              {(['voice', 'sms', 'web'] as const).map((ch) => (
                <button
                  key={ch}
                  type="button"
                  onClick={() => {
                    if (ch !== 'voice') endCall();
                    setDeskChannel(ch);
                    setThread(null);
                    setError(null);
                  }}
                  className={`flex-1 py-1.5 px-2 text-xs rounded-md transition-colors whitespace-nowrap ${
                    deskChannel === ch
                      ? 'bg-neutral-950 text-yellow-400 font-semibold shadow-xs'
                      : 'text-neutral-700 hover:text-neutral-950 font-medium'
                  }`}
                >
                  {ch === 'voice' ? 'Voice Call' : ch === 'sms' ? 'SMS Reply' : 'Web Chat'}
                </button>
              ))}
            </div>

            {editingNumber && (
              <form
                onSubmit={handleAssignBusinessNumber}
                className="p-3.5 bg-neutral-100 border border-neutral-300 rounded-lg space-y-2.5"
              >
                <div className="text-xs font-medium text-neutral-900">
                  Assign Inbound Number for {business.name}
                </div>
                {twilioNumbers.length > 0 && (
                  <select
                    aria-label="Pick from your Twilio numbers"
                    value=""
                    onChange={(e) => {
                      if (e.target.value) setBusinessNumberInput(e.target.value);
                    }}
                    className="w-full px-2.5 py-1.5 text-xs font-mono border border-neutral-300 rounded-md bg-white focus:outline-none focus:border-neutral-950"
                  >
                    <option value="">Pick an active Twilio number...</option>
                    {twilioNumbers.map((n) => (
                      <option key={n.sid} value={n.phoneNumber}>
                        {n.phoneNumber} ({n.friendlyName})
                      </option>
                    ))}
                  </select>
                )}
                <div className="flex items-center gap-2">
                  <input
                    type="tel"
                    required
                    value={businessNumberInput}
                    onChange={(e) => setBusinessNumberInput(e.target.value)}
                    placeholder="+14155550194"
                    className="flex-1 px-3 py-1.5 text-xs font-mono tabular-nums bg-white border border-neutral-300 rounded-md focus:outline-none focus:border-neutral-950"
                  />
                  <button
                    type="submit"
                    disabled={savingNumber}
                    className="px-3 py-1.5 text-xs font-semibold text-neutral-950 bg-yellow-400 hover:bg-yellow-300 disabled:opacity-50 rounded-md whitespace-nowrap"
                  >
                    {savingNumber ? 'Saving...' : 'Save & Connect'}
                  </button>
                </div>
                <p className="text-[11px] text-neutral-500">
                  Enter your business number in +countrycode format. Twilio-owned numbers sync Voice and SMS webhooks automatically.
                </p>
              </form>
            )}

            {numberNotice && (
              <div className="p-2.5 bg-yellow-50 border border-yellow-300 rounded-lg text-xs text-neutral-900">
                {numberNotice}
              </div>
            )}

            <div className="text-xs text-neutral-600 space-y-1 border-t border-b border-neutral-200 py-3.5">
              <div>
                <span className="font-medium text-neutral-900">Answered by:</span>{' '}
                AI Agent (Voice: {business.voiceName})
              </div>
              <div>
                <span className="font-medium text-neutral-900">Hours:</span>{' '}
                {business.hoursSummary}
              </div>
              {business.knowledgeBase?.streetAddress && (
                <div>
                  <span className="font-medium text-neutral-900">Address:</span>{' '}
                  {business.knowledgeBase.streetAddress}
                </div>
              )}
            </div>

            {deskChannel === 'voice' ? (
              !callActive ? (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-neutral-700 mb-1">
                        Customer Name (Optional)
                      </label>
                      <input
                        type="text"
                        value={callerName}
                        onChange={(e) => setCallerName(e.target.value)}
                        placeholder="e.g. Claire Bennett"
                        className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:border-neutral-950"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-neutral-700 mb-1">
                        Phone Number (Optional)
                      </label>
                      <input
                        type="text"
                        value={callerPhone}
                        onChange={(e) => setCallerPhone(e.target.value)}
                        placeholder="+1 (415) 555-0132"
                        className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-neutral-300 rounded-lg focus:outline-none focus:border-neutral-950"
                      />
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={connecting}
                    onClick={startCall}
                    className="w-full flex items-center justify-center gap-2.5 px-5 py-3 bg-yellow-400 hover:bg-yellow-300 disabled:opacity-60 text-neutral-950 text-sm font-semibold rounded-lg transition-colors whitespace-nowrap"
                  >
                    <PhoneCall className="w-4 h-4" />
                    <span>
                      {connecting
                        ? 'Connecting to AI Agent...'
                        : `Call ${business.name} AI`}
                    </span>
                  </button>
                  <p className="text-xs text-neutral-500 text-center">
                    AI answers immediately by voice using your full business knowledge base.
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="p-4 bg-neutral-950 text-white rounded-xl flex items-center justify-between">
                    <div>
                      <div className="text-xs text-neutral-400">
                        {aiSpeaking
                          ? 'AI Agent Speaking'
                          : recording
                          ? 'Listening to Customer...'
                          : sending || transcribing
                          ? 'AI Thinking...'
                          : 'Call Connected · AI Answering'}
                      </div>
                      <div className="mt-1 text-2xl font-mono font-semibold text-yellow-400 tabular-nums">
                        {formatCallDuration(elapsedSeconds)}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={endCall}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-red-600 hover:bg-red-700 text-white rounded-lg transition-colors whitespace-nowrap"
                    >
                      <PhoneOff className="w-3.5 h-3.5" />
                      Hang Up
                    </button>
                  </div>

                  <button
                    type="button"
                    disabled={sending || transcribing}
                    onClick={toggleMicrophone}
                    className={`w-full flex items-center justify-center gap-2 px-4 py-3 text-sm font-semibold rounded-lg border transition-colors ${
                      recording
                        ? 'bg-red-600 border-red-600 text-white hover:bg-red-700'
                        : 'bg-yellow-400 border-yellow-500 text-neutral-950 hover:bg-yellow-300'
                    }`}
                  >
                    {recording ? (
                      <>
                        <MicOff className="w-4 h-4" />
                        <span>Stop &amp; Send Voice</span>
                      </>
                    ) : (
                      <>
                        <Mic className="w-4 h-4" />
                        <span>Tap to Speak</span>
                      </>
                    )}
                  </button>
                </div>
              )
            ) : (
              <div className="p-4 bg-neutral-100 border border-neutral-300 rounded-xl space-y-2">
                <div className="flex items-center gap-2 text-sm font-medium text-neutral-950">
                  <MessageSquare className="w-4 h-4 text-neutral-950" />
                  <span>
                    {deskChannel === 'sms' ? 'SMS Auto-Responder Ready' : 'Web Chat Responder Ready'}
                  </span>
                </div>
                <p className="text-xs text-neutral-600 leading-relaxed">
                  Type an inbound customer question on the right or pick a sample prompt to watch the AI reply instantly from {business.name}&apos;s knowledge base.
                </p>
              </div>
            )}
          </div>

          {/* Loaded Knowledge Coverage */}
          <div className="bg-white border border-neutral-300 rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-neutral-950">
                Loaded Business Knowledge
              </h3>
              <button
                type="button"
                onClick={onJumpToKnowledge}
                className="text-xs font-semibold text-neutral-950 underline decoration-yellow-400 decoration-2 underline-offset-4 hover:text-neutral-700 whitespace-nowrap"
              >
                Edit Knowledge
              </button>
            </div>
            <p className="text-xs text-neutral-600 leading-relaxed">
              {business.knowledgeBase?.summary || business.policies}
            </p>
            <div className="pt-2 border-t border-neutral-200 grid grid-cols-3 gap-2 text-xs">
              <div>
                <div className="text-neutral-500">Catalog Items</div>
                <div className="font-mono font-semibold text-neutral-950 tabular-nums mt-0.5">
                  {catalogCount}
                </div>
              </div>
              <div>
                <div className="text-neutral-500">FAQs</div>
                <div className="font-mono font-semibold text-neutral-950 tabular-nums mt-0.5">
                  {faqCount}
                </div>
              </div>
              <div>
                <div className="text-neutral-500">AI Voice</div>
                <div className="font-mono font-semibold text-neutral-950 mt-0.5">
                  {business.voiceName}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Right Column: Live Transcript & Quick Customer Prompts */}
        <div className="lg:col-span-7 bg-white border border-neutral-300 rounded-xl overflow-hidden flex flex-col min-h-[600px]">
          <div className="px-6 py-4 bg-neutral-950 border-b border-neutral-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-white">
                Live AI Response Transcript
              </h3>
              <p className="text-xs text-neutral-400 mt-0.5">
                Ask about menu items, room rates, services, pricing, parking, or support policies
              </p>
            </div>
            <div className="flex items-center gap-3">
              {thread && (
                <span className="text-xs font-mono text-neutral-400 tabular-nums">
                  {thread.messages.length} turns
                </span>
              )}
              <button
                type="button"
                onClick={onJumpToInbox}
                className="text-xs font-medium text-yellow-400 hover:text-yellow-300 whitespace-nowrap"
              >
                View in Inbox
              </button>
            </div>
          </div>

          {/* Quick Prompts */}
          <div className="px-6 py-3 bg-neutral-100 border-b border-neutral-200 flex items-center gap-2 flex-wrap">
            <span className="text-xs text-neutral-600">Try asking:</span>
            {business.samplePrompts.map((sp) => (
              <button
                key={sp.label}
                type="button"
                disabled={sending || transcribing}
                onClick={() => sendCustomerTurn(sp.message, sp.channel)}
                className="px-2.5 py-1 text-xs font-medium text-neutral-800 bg-white border border-neutral-300 hover:border-neutral-950 hover:bg-neutral-50 rounded-md transition-colors whitespace-nowrap"
              >
                {sp.label}
              </button>
            ))}
          </div>

          {error && (
            <div className="mx-6 mt-4 p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
              {error}
            </div>
          )}

          <div className="flex-1 p-6 space-y-4 overflow-y-auto max-h-[440px]">
            {!thread ? (
              <div className="h-full flex flex-col items-center justify-center text-center py-12">
                {deskChannel === 'voice' ? (
                  <Phone className="w-8 h-8 text-neutral-300" />
                ) : (
                  <MessageSquare className="w-8 h-8 text-neutral-300" />
                )}
                <p className="mt-3 text-sm font-medium text-neutral-950">
                  Ready to answer {business.name}&apos;s customers
                </p>
                <p className="mt-1 text-xs text-neutral-500 max-w-md">
                  {deskChannel === 'voice'
                    ? `Click "Call ${business.name} AI" to hear the voice agent answer aloud, or send any question below.`
                    : `Type a customer SMS or web message below to test how ${business.name}'s AI replies.`}
                </p>
              </div>
            ) : (
              thread.messages.map((msg) => {
                const isCustomer = msg.sender === 'customer';
                return (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${
                      isCustomer ? 'items-end' : 'items-start'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 text-xs text-neutral-500 mb-1">
                      {!isCustomer && <Bot className="w-3.5 h-3.5" />}
                      <span className="font-medium">
                        {isCustomer ? 'Customer' : `${business.name} AI`}
                      </span>
                    </div>
                    <div
                      className={`max-w-xl px-4 py-2.5 rounded-xl text-sm leading-relaxed ${
                        isCustomer
                          ? 'bg-neutral-950 text-white'
                          : 'bg-neutral-200/80 text-neutral-950'
                      }`}
                    >
                      <p>{msg.text}</p>
                      {msg.audioBase64 && (
                        <button
                          type="button"
                          onClick={() => playWavBase64(msg.audioBase64)}
                          className="mt-2 inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold bg-yellow-400 hover:bg-yellow-300 text-neutral-950 rounded-md transition-colors"
                        >
                          <Volume2 className="w-3 h-3" />
                          Replay AI Voice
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
              })
            )}

            {(sending || transcribing) && (
              <div className="text-xs text-neutral-500">
                {transcribing
                  ? 'Transcribing customer speech...'
                  : 'AI Agent is looking up business details and replying...'}
              </div>
            )}

            <div ref={transcriptEndRef} />
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendCustomerTurn(input);
            }}
            className="p-4 border-t border-neutral-200 bg-neutral-100 flex items-center gap-2.5"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              disabled={sending || transcribing}
              placeholder="Ask as a customer (e.g. 'What are your gluten-free options and parking fees?')..."
              className="flex-1 px-3.5 py-2 text-sm bg-white border border-neutral-300 rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-yellow-400 focus:border-neutral-950"
            />
            <button
              type="submit"
              disabled={sending || transcribing || !input.trim()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-yellow-400 bg-neutral-950 hover:bg-neutral-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Send</span>
            </button>
          </form>
        </div>
      </div>

      {/* Mobile Phone Testing & Carrier PSTN Setup */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
        <div className="bg-white border border-neutral-300 rounded-xl p-6 flex flex-col sm:flex-row items-start gap-5">
          <div className="shrink-0 p-2 bg-white border border-neutral-300 rounded-lg">
            {qrDataUrl ? (
              <img
                src={qrDataUrl}
                alt={`QR code to reach ${business.name} AI from a mobile phone`}
                className="w-32 h-32 block"
              />
            ) : (
              <div className="w-32 h-32 bg-neutral-100 rounded flex items-center justify-center text-xs text-neutral-400">
                QR Ready
              </div>
            )}
          </div>

          <div className="flex-1 min-w-0 space-y-2.5">
            <div className="flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-neutral-950 shrink-0" />
              <h3 className="text-sm font-semibold text-neutral-950">
                Test From Your Mobile Phone Browser
              </h3>
            </div>
            <p className="text-xs text-neutral-600 leading-relaxed">
              Scan this QR code with your phone camera or open the mobile dialer link to talk or message with {business.name}&apos;s AI right from your phone. Every thread syncs live to Calls &amp; Messages.
            </p>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => handleCopy('mobile-link', mobileCallUrl)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-neutral-800 bg-neutral-200/80 hover:bg-neutral-300/80 rounded-lg transition-colors whitespace-nowrap"
              >
                {copiedKey === 'mobile-link' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-neutral-950" />
                    Copied Link
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    Copy Mobile Link
                  </>
                )}
              </button>
              <a
                href={mobileCallUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-yellow-400 bg-neutral-950 hover:bg-neutral-800 rounded-lg transition-colors whitespace-nowrap"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Open Mobile Dialer
              </a>
            </div>
          </div>
        </div>

        <div className="bg-white border border-neutral-300 rounded-xl p-6 space-y-3.5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <PhoneOutgoing className="w-4 h-4 text-neutral-950 shrink-0" />
              <h3 className="text-sm font-semibold text-neutral-950">
                Real Cellular Calling &amp; SMS (Twilio)
              </h3>
            </div>
            <span
              className={`text-xs font-medium ${
                telephonyStatus?.configured &&
                telephonyStatus.twilioNumberOwned !== false &&
                !telephonyStatus.isPreviewAuthGated
                  ? 'text-neutral-950 underline decoration-yellow-400 decoration-2 underline-offset-4'
                  : 'text-amber-700'
              }`}
            >
              {!telephonyStatus?.configured
                ? 'Carrier Secrets Needed'
                : telephonyStatus.twilioNumberOwned === false
                ? 'Number Not Twilio-Owned'
                : telephonyStatus.isPreviewAuthGated
                ? 'Deploy Required for Webhooks'
                : `Carrier Ready · ${telephonyStatus.twilioNumber}`}
            </span>
          </div>

          <p className="text-xs text-neutral-600 leading-relaxed">
            {!telephonyStatus?.configured
              ? 'To ring a cellular phone number or answer live carrier SMS/voice calls, add TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and a Twilio-purchased TWILIO_PHONE_NUMBER in Settings > Secrets.'
              : telephonyStatus.twilioNumberOwned === false
              ? `Your TWILIO_PHONE_NUMBER (${telephonyStatus.twilioNumber}) is not a Twilio-owned Incoming Phone Number yet. Claim or purchase a Twilio number in Twilio Console, save that Twilio number in TWILIO_PHONE_NUMBER (Settings > Secrets), then enter your personal mobile number below to receive a test call.`
              : telephonyStatus.isPreviewAuthGated
              ? 'Your Twilio number is active, but external Twilio webhooks cannot reach this private preview URL until you publish via Deploy in AI Studio.'
              : 'Enter your mobile number to receive a live phone call from the AI agent, or text/call your Twilio number directly.'}
          </p>

          <form
            onSubmit={handlePlaceMobileCarrierCall}
            className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2"
          >
            <input
              type="tel"
              value={mobileToCall}
              onChange={(e) => setMobileToCall(e.target.value)}
              placeholder="+14155550199 (E.164 mobile number)"
              className="flex-1 px-3 py-2 text-sm font-mono tabular-nums border border-neutral-300 rounded-lg focus:outline-none focus:border-neutral-950"
            />
            <button
              type="submit"
              disabled={callingMobile || !mobileToCall.trim()}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-neutral-950 bg-yellow-400 hover:bg-yellow-300 disabled:opacity-50 rounded-lg whitespace-nowrap shrink-0 transition-colors"
            >
              <PhoneCall className="w-3.5 h-3.5" />
              <span>
                {callingMobile ? 'Dialing...' : 'Call My Mobile Number'}
              </span>
            </button>
          </form>

          {mobileCallNotice && (
            <div
              className={`p-2.5 rounded-lg border text-xs ${
                mobileCallNotice.type === 'success'
                  ? 'bg-neutral-950 border-neutral-800 text-yellow-400'
                  : 'bg-amber-50 border-amber-300 text-neutral-900'
              }`}
            >
              {mobileCallNotice.text}
            </div>
          )}

          <div className="pt-2 border-t border-neutral-200 space-y-1.5">
            <div className="text-[11px] font-medium text-neutral-500">
              Twilio Webhooks for {business.name}
            </div>
            <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-neutral-700 bg-neutral-100 px-2.5 py-1.5 rounded border border-neutral-200">
              <span className="truncate">
                Voice: {publicOrigin}/api/telephony/twilio/voice?businessId={business.id}
              </span>
              <button
                type="button"
                onClick={() =>
                  handleCopy(
                    'voice-hook',
                    `${publicOrigin}/api/telephony/twilio/voice?businessId=${business.id}`
                  )
                }
                className="text-neutral-500 hover:text-neutral-950 shrink-0"
                aria-label="Copy voice webhook URL"
              >
                {copiedKey === 'voice-hook' ? (
                  <Check className="w-3.5 h-3.5 text-neutral-950" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
            <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-neutral-700 bg-neutral-100 px-2.5 py-1.5 rounded border border-neutral-200">
              <span className="truncate">
                SMS: {publicOrigin}/api/telephony/twilio/sms?businessId={business.id}
              </span>
              <button
                type="button"
                onClick={() =>
                  handleCopy(
                    'sms-hook',
                    `${publicOrigin}/api/telephony/twilio/sms?businessId=${business.id}`
                  )
                }
                className="text-neutral-500 hover:text-neutral-950 shrink-0"
                aria-label="Copy SMS webhook URL"
              >
                {copiedKey === 'sms-hook' ? (
                  <Check className="w-3.5 h-3.5 text-neutral-950" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
          </div>
        </div>
      </div>

      <div className="bg-white border border-neutral-300 rounded-xl p-6 space-y-3.5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <MessageSquare className="w-4 h-4 text-neutral-950 shrink-0" />
            <h3 className="text-sm font-semibold text-neutral-950">
              WhatsApp Messages &amp; Calls (Meta)
            </h3>
          </div>
          <span
            className={`text-xs font-medium ${
              whatsAppStatus?.configured &&
              whatsAppStatus.businessId === business.id
                ? 'text-emerald-700'
                : 'text-amber-700'
            }`}
          >
            {whatsAppStatus?.configured &&
            whatsAppStatus.businessId !== business.id
              ? 'Assigned to Another Business'
              : whatsAppStatus?.configured
              ? 'Messaging Configured'
              : 'Meta Credentials Needed'}
          </span>
        </div>

        <p className="text-xs text-neutral-600 leading-relaxed">
          {!whatsAppStatus?.configured
            ? 'Configure a Meta WhatsApp Business Cloud API number and the WHATSAPP_* server secrets listed below. Incoming messages will use this business’s AI knowledge base.'
            : whatsAppStatus.businessId !== business.id
            ? 'The configured shared WhatsApp number is assigned to a different Deskline business. Select that business to view its WhatsApp conversations.'
            : whatsAppStatus.isPreviewAuthGated
            ? 'Meta webhooks cannot reach this private preview URL. Deploy Deskline to a public HTTPS URL before verifying the webhook.'
            : `WhatsApp messages are routed to ${business.name}. Customers can receive free-form replies during WhatsApp’s 24-hour service window; outside it, Meta requires an approved message template.`}
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
          <div className="rounded-lg border border-neutral-200 bg-neutral-50 p-3">
            <div className="font-semibold text-neutral-800">Message webhook</div>
            <div className="mt-1 break-all font-mono text-[11px] text-neutral-600">
              {whatsAppStatus?.webhookUrl || 'Loading webhook URL...'}
            </div>
            {whatsAppStatus?.webhookUrl && (
              <button
                type="button"
                onClick={() => handleCopy('whatsapp-webhook', whatsAppStatus.webhookUrl)}
                className="mt-2 inline-flex items-center gap-1 text-[11px] font-semibold text-neutral-800 hover:text-neutral-950"
              >
                {copiedKey === 'whatsapp-webhook' ? (
                  <Check className="w-3 h-3" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
                {copiedKey === 'whatsapp-webhook' ? 'Copied' : 'Copy URL'}
              </button>
            )}
          </div>
          <div className="rounded-lg border border-neutral-200 bg-neutral-50 p-3">
            <div className="font-semibold text-neutral-800">Meta setup</div>
            <div className="mt-1 text-[11px] leading-relaxed text-neutral-600">
              Verify token: WHATSAPP_VERIFY_TOKEN · Subscribe to messages and calls.
              {whatsAppStatus?.phoneNumberId
                ? ` Phone number ID: ${whatsAppStatus.phoneNumberId}.`
                : ''}
            </div>
            <div className="mt-1 text-[11px] text-neutral-500">
              Server secrets: WHATSAPP_ACCESS_TOKEN, WHATSAPP_APP_SECRET, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_BUSINESS_ID.
            </div>
          </div>
        </div>

        <div className="border-t border-neutral-200 pt-3">
          <div className="flex items-center justify-between gap-2">
            <div className="font-semibold text-xs text-neutral-800">
              WhatsApp voice calls
            </div>
            <span className="text-xs font-medium text-amber-700">
              {whatsAppStatus?.callGatewayConfigured
                ? 'Gateway configured · verify live call'
                : 'Separate media gateway required'}
            </span>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-neutral-600">
            Calls use Meta’s Calling API and a separately deployed WebRTC gateway; they are not routed through Twilio. Enable calling on the Meta phone number and subscribe the Meta app to the calls webhook. Outgoing calls also require Meta call permission or eligibility. Incoming calls are rejected if the gateway is unavailable.
          </p>
          <p className="text-[11px] text-neutral-500">
            Deskline server secrets: WHATSAPP_CALL_GATEWAY_URL and WHATSAPP_CALL_GATEWAY_SECRET.
          </p>
        </div>
      </div>
    </div>
  );
};
