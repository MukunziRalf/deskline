import crypto from 'node:crypto';
import express from 'express';
import wrtc from '@roamhq/wrtc';

const { RTCPeerConnection, nonstandard } = wrtc;

type AudioFrame = {
  samples: Int16Array;
  sampleRate: number;
  channelCount: number;
  numberOfFrames: number;
};

type WhatsAppCall = {
  id: string;
  event: string;
  direction?: string;
  biz_opaque_callback_data?: string;
  from?: string;
  from_user_id?: string;
  session?: { sdp_type?: string; sdp?: string };
};

type CallEventRequest = {
  call?: WhatsAppCall;
  businessId?: string;
  phoneNumberId?: string;
  threadId?: string;
};

type CallSession = {
  peerConnection: RTCPeerConnection;
  audioSource: InstanceType<typeof nonstandard.RTCAudioSource>;
  audioTrack: MediaStreamTrack;
  audioSink?: InstanceType<typeof nonstandard.RTCAudioSink>;
  closed: boolean;
  accepted: boolean;
  processingTurn: boolean;
  isPlaying: boolean;
  pendingSegments: Int16Array[][];
  currentSegment: Int16Array[];
  speechStarted: boolean;
  silenceMs: number;
  currentSegmentSamples: number;
  call: WhatsAppCall;
  businessId: string;
  threadId: string;
};

const app = express();
app.use(express.json({ limit: '12mb' }));

const sessions = new Map<string, CallSession>();
const port = Number(process.env.PORT) || 8080;
const graphVersion = process.env.WHATSAPP_GRAPH_API_VERSION || 'v27.0';

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required.`);
  return value;
}

function isAuthorized(request: express.Request): boolean {
  const expected = process.env.WHATSAPP_CALL_GATEWAY_SECRET?.trim() || '';
  const supplied =
    request.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1] || '';
  const expectedBuffer = Buffer.from(expected);
  const suppliedBuffer = Buffer.from(supplied);
  return (
    expected.length > 0 &&
    expectedBuffer.length === suppliedBuffer.length &&
    crypto.timingSafeEqual(expectedBuffer, suppliedBuffer)
  );
}

function resampleToMono16k(
  input: Int16Array,
  sampleRate: number,
  channelCount: number
): Int16Array {
  const channels = Math.max(1, channelCount);
  const inputFrames = Math.floor(input.length / channels);
  const mono = new Int16Array(inputFrames);
  for (let frame = 0; frame < inputFrames; frame++) {
    let total = 0;
    for (let channel = 0; channel < channels; channel++) {
      total += input[frame * channels + channel];
    }
    mono[frame] = total / channels;
  }
  if (sampleRate === 16000) return mono;

  const outputLength = Math.floor((inputFrames * 16000) / sampleRate);
  const output = new Int16Array(outputLength);
  for (let index = 0; index < outputLength; index++) {
    const sourcePosition = (index * sampleRate) / 16000;
    const left = Math.floor(sourcePosition);
    const right = Math.min(left + 1, mono.length - 1);
    const fraction = sourcePosition - left;
    output[index] = Math.round(
      mono[left] * (1 - fraction) + mono[right] * fraction
    );
  }
  return output;
}

function makeWav(samples: Int16Array, sampleRate = 16000): Buffer {
  const dataLength = samples.length * 2;
  const wav = Buffer.alloc(44 + dataLength);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + dataLength, 4);
  wav.write('WAVE', 8);
  wav.write('fmt ', 12);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(dataLength, 40);
  for (let i = 0; i < samples.length; i++) {
    wav.writeInt16LE(samples[i], 44 + i * 2);
  }
  return wav;
}

function decodePcmAudio(base64Audio: string): {
  samples: Int16Array;
  sampleRate: number;
  channels: number;
} {
  const audio = Buffer.from(base64Audio, 'base64');
  if (audio.length < 4) throw new Error('AI voice audio is empty.');
  if (audio.toString('ascii', 0, 4) !== 'RIFF') {
    return {
      samples: new Int16Array(
        audio.buffer.slice(audio.byteOffset, audio.byteOffset + audio.length)
      ),
      sampleRate: 24000,
      channels: 1,
    };
  }

  let offset = 12;
  let sampleRate = 0;
  let channels = 0;
  let bitsPerSample = 0;
  let dataOffset = -1;
  let dataLength = 0;
  while (offset + 8 <= audio.length) {
    const chunkName = audio.toString('ascii', offset, offset + 4);
    const chunkSize = audio.readUInt32LE(offset + 4);
    const chunkStart = offset + 8;
    if (chunkName === 'fmt ' && chunkSize >= 16) {
      channels = audio.readUInt16LE(chunkStart + 2);
      sampleRate = audio.readUInt32LE(chunkStart + 4);
      bitsPerSample = audio.readUInt16LE(chunkStart + 14);
    } else if (chunkName === 'data') {
      dataOffset = chunkStart;
      dataLength = chunkSize;
      break;
    }
    offset = chunkStart + chunkSize + (chunkSize % 2);
  }
  if (
    dataOffset < 0 ||
    sampleRate <= 0 ||
    channels <= 0 ||
    bitsPerSample !== 16
  ) {
    throw new Error('AI voice audio is not 16-bit PCM.');
  }
  const count = Math.floor(Math.min(dataLength, audio.length - dataOffset) / 2);
  const samples = new Int16Array(count);
  for (let i = 0; i < count; i++) {
    samples[i] = audio.readInt16LE(dataOffset + i * 2);
  }
  return { samples, sampleRate, channels };
}

function resampleForCall(
  input: Int16Array,
  sampleRate: number,
  channels: number
): Int16Array {
  const mono = resampleToMono16k(input, sampleRate, channels);
  const outputLength = Math.floor((mono.length * 48000) / 16000);
  const output = new Int16Array(outputLength);
  for (let index = 0; index < outputLength; index++) {
    const sourcePosition = (index * 16000) / 48000;
    const left = Math.floor(sourcePosition);
    const right = Math.min(left + 1, mono.length - 1);
    const fraction = sourcePosition - left;
    output[index] = Math.round(
      mono[left] * (1 - fraction) + mono[right] * fraction
    );
  }
  return output;
}

async function graphCallAction(
  phoneNumberId: string,
  callId: string,
  action: 'pre_accept' | 'accept' | 'reject' | 'terminate',
  sdp?: string
): Promise<void> {
  const payload: Record<string, unknown> = {
    messaging_product: 'whatsapp',
    call_id: callId,
    action,
  };
  if (sdp) payload.session = { sdp_type: 'answer', sdp };
  const response = await fetch(
    `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(phoneNumberId)}/calls`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${requiredEnv('WHATSAPP_ACCESS_TOKEN')}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    }
  );
  if (!response.ok) {
    const body = await response.text();
    throw new Error(
      `Meta call action ${action} failed (${response.status}): ${body || response.statusText}`
    );
  }
}

async function graphRequest<T>(
  phoneNumberId: string,
  path: string,
  body: Record<string, unknown>
): Promise<T> {
  const response = await fetch(
    `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(phoneNumberId)}/${path}`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${requiredEnv('WHATSAPP_ACCESS_TOKEN')}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    }
  );
  if (!response.ok) {
    const bodyText = await response.text();
    throw new Error(
      `Meta WhatsApp API request failed (${response.status}): ${bodyText || response.statusText}`
    );
  }
  return (await response.json()) as T;
}

function waitForConnection(peerConnection: RTCPeerConnection): Promise<void> {
  if (peerConnection.connectionState === 'connected') return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error('WebRTC media connection timed out.'));
    }, 25000);
    const onChange = () => {
      if (peerConnection.connectionState === 'connected') {
        cleanup();
        resolve();
      } else if (
        peerConnection.connectionState === 'failed' ||
        peerConnection.connectionState === 'closed'
      ) {
        cleanup();
        reject(
          new Error(`WebRTC connection ${peerConnection.connectionState}.`)
        );
      }
    };
    const cleanup = () => {
      clearTimeout(timeout);
      peerConnection.removeEventListener(
        'connectionstatechange',
        onChange
      );
    };
    peerConnection.addEventListener('connectionstatechange', onChange);
    onChange();
  });
}

function waitForIceGathering(peerConnection: RTCPeerConnection): Promise<void> {
  if (peerConnection.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error('WebRTC ICE candidate gathering timed out.'));
    }, 10000);
    const onChange = () => {
      if (peerConnection.iceGatheringState === 'complete') {
        cleanup();
        resolve();
      }
    };
    const cleanup = () => {
      clearTimeout(timeout);
      peerConnection.removeEventListener(
        'icegatheringstatechange',
        onChange
      );
    };
    peerConnection.addEventListener('icegatheringstatechange', onChange);
    onChange();
  });
}

function pushAudio(session: CallSession, samples: Int16Array): Promise<void> {
  return new Promise((resolve) => {
    if (session.closed) {
      resolve();
      return;
    }
    session.isPlaying = true;
    const chunkSize = 480;
    let offset = 0;
    const timer = setInterval(() => {
      if (session.closed || offset >= samples.length) {
        clearInterval(timer);
        session.isPlaying = false;
        resolve();
        return;
      }
      const chunk = new Int16Array(chunkSize);
      chunk.set(samples.subarray(offset, Math.min(offset + chunkSize, samples.length)));
      offset += chunkSize;
      session.audioSource.onData({
        samples: chunk,
        sampleRate: 48000,
        channelCount: 1,
        bitsPerSample: 16,
        numberOfFrames: chunk.length,
      });
    }, 10);
  });
}

async function submitAudioTurn(
  session: CallSession,
  segment: Int16Array[]
): Promise<void> {
  const sampleCount = segment.reduce((sum, frame) => sum + frame.length, 0);
  const samples = new Int16Array(sampleCount);
  let offset = 0;
  for (const frame of segment) {
    samples.set(frame, offset);
    offset += frame.length;
  }
  const audioBase64 = makeWav(samples, 16000).toString('base64');
  const apiUrl = requiredEnv('DESKLINE_API_URL').replace(/\/+$/, '');
  const response = await fetch(`${apiUrl}/api/whatsapp/calls/message`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${requiredEnv('WHATSAPP_CALL_GATEWAY_SECRET')}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      businessId: session.businessId,
      threadId: session.threadId,
      audioBase64,
      mimeType: 'audio/wav',
    }),
  });
  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(
      `Deskline voice turn failed (${response.status}): ${errorBody || response.statusText}`
    );
  }
  const result = (await response.json()) as {
    replyText?: string;
    audioBase64?: string;
  };
  if (!result.audioBase64) {
    throw new Error('Deskline did not return generated voice audio.');
  }
  if (!result.replyText) throw new Error('Deskline returned an empty reply.');
  const decoded = decodePcmAudio(result.audioBase64);
  await pushAudio(
    session,
    resampleForCall(decoded.samples, decoded.sampleRate, decoded.channels)
  );
}

async function sendGreeting(session: CallSession): Promise<void> {
  const apiUrl = requiredEnv('DESKLINE_API_URL').replace(/\/+$/, '');
  const greetingResponse = await fetch(`${apiUrl}/api/whatsapp/calls/greeting`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${requiredEnv('WHATSAPP_CALL_GATEWAY_SECRET')}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      businessId: session.businessId,
      threadId: session.threadId,
    }),
  });
  if (!greetingResponse.ok) {
    throw new Error(`Deskline call greeting failed (${greetingResponse.status}).`);
  }
  const greeting = (await greetingResponse.json()) as {
    audioBase64?: string;
  };
  if (!greeting.audioBase64) {
    throw new Error('Deskline did not return generated greeting audio.');
  }
  const decoded = decodePcmAudio(greeting.audioBase64);
  await pushAudio(
    session,
    resampleForCall(decoded.samples, decoded.sampleRate, decoded.channels)
  );
}

function queueAudioTurn(session: CallSession, segment: Int16Array[]): void {
  session.pendingSegments.push(segment);
  if (session.processingTurn) return;
  session.processingTurn = true;
  void (async () => {
    try {
      while (!session.closed && session.pendingSegments.length > 0) {
        const next = session.pendingSegments.shift();
        if (next) await submitAudioTurn(session, next);
      }
    } catch (error) {
      console.error(`WhatsApp call ${session.call.id} audio turn failed:`, error);
      try {
        await graphCallAction(
          requiredEnv('WHATSAPP_PHONE_NUMBER_ID'),
          session.call.id,
          'terminate'
        );
      } catch (terminateError) {
        console.error('Could not terminate failed WhatsApp call:', terminateError);
      }
      closeSession(session.call.id);
    } finally {
      session.processingTurn = false;
    }
  })();
}

function attachAudioSink(session: CallSession, track: MediaStreamTrack): void {
  const sink = new nonstandard.RTCAudioSink(track);
  session.audioSink = sink;
  sink.ondata = (frame: AudioFrame) => {
    if (session.closed || session.isPlaying) return;
    const mono = resampleToMono16k(
      frame.samples,
      frame.sampleRate,
      frame.channelCount
    );
    const rms =
      Math.sqrt(
        mono.reduce((total, sample) => total + sample * sample, 0) /
          Math.max(mono.length, 1)
      ) || 0;
    const frameDurationMs = (frame.numberOfFrames / frame.sampleRate) * 1000;
    const voiceDetected = rms > 240;

    if (voiceDetected) {
      session.speechStarted = true;
      session.silenceMs = 0;
      session.currentSegment.push(mono);
      session.currentSegmentSamples += mono.length;
    } else if (session.speechStarted) {
      session.currentSegment.push(mono);
      session.currentSegmentSamples += mono.length;
      session.silenceMs += frameDurationMs;
    }

    const durationMs = (session.currentSegmentSamples / 16000) * 1000;
    if (
      session.speechStarted &&
      ((session.silenceMs >= 800 && durationMs >= 350) || durationMs >= 12000)
    ) {
      const segment = session.currentSegment;
      session.currentSegment = [];
      session.currentSegmentSamples = 0;
      session.speechStarted = false;
      session.silenceMs = 0;
      queueAudioTurn(session, segment);
    }
  };
}

function attachPeerConnectionEvents(session: CallSession): void {
  session.peerConnection.addEventListener('track', (event) => {
    if (event.track.kind === 'audio') attachAudioSink(session, event.track);
  });
  session.peerConnection.addEventListener('connectionstatechange', () => {
    if (session.peerConnection.connectionState === 'closed') {
      closeSession(session.call.id);
    }
  });
}

function closeSession(callId: string): void {
  const session = sessions.get(callId);
  if (!session) return;
  session.closed = true;
  session.audioSink?.stop();
  session.peerConnection.close();
  session.audioTrack.stop();
  sessions.delete(callId);
}

async function startCall(params: {
  call: WhatsAppCall;
  businessId: string;
  phoneNumberId: string;
  threadId: string;
}): Promise<void> {
  const { call, businessId, phoneNumberId, threadId } = params;
  if (!call.session?.sdp || call.session.sdp_type !== 'offer') {
    throw new Error('WhatsApp call event does not contain an SDP offer.');
  }
  const existing = sessions.get(call.id);
  if (existing) return;

  const peerConnection = new RTCPeerConnection({
    iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
    portRange: { min: 10000, max: 20000 },
  } as RTCConfiguration);
  const audioSource = new nonstandard.RTCAudioSource();
  const outgoingTrack = audioSource.createTrack();
  peerConnection.addTrack(outgoingTrack);
  const session: CallSession = {
    peerConnection,
    audioSource,
    audioTrack: outgoingTrack,
    closed: false,
    accepted: false,
    processingTurn: false,
    isPlaying: false,
    pendingSegments: [],
    currentSegment: [],
    speechStarted: false,
    silenceMs: 0,
    currentSegmentSamples: 0,
    call,
    businessId,
    threadId,
  };
  sessions.set(call.id, session);

  attachPeerConnectionEvents(session);

  await peerConnection.setRemoteDescription({
    type: 'offer',
    sdp: call.session.sdp,
  });
  const answer = await peerConnection.createAnswer();
  await peerConnection.setLocalDescription(answer);
  await waitForIceGathering(peerConnection);
  const answerSdp = peerConnection.localDescription?.sdp;
  if (!answerSdp) throw new Error('WebRTC did not produce an SDP answer.');
  await graphCallAction(phoneNumberId, call.id, 'pre_accept', answerSdp);
  await waitForConnection(peerConnection);
  await graphCallAction(phoneNumberId, call.id, 'accept', answerSdp);
  session.accepted = true;
  await sendGreeting(session);
}

async function startBusinessInitiatedCall(params: {
  businessId: string;
  phoneNumberId: string;
  threadId: string;
  to?: string;
  recipient?: string;
}): Promise<string> {
  const { businessId, phoneNumberId, threadId } = params;
  if (!params.to && !params.recipient) {
    throw new Error('WhatsApp call recipient is missing.');
  }
  const temporaryId = `pending-${crypto.randomUUID()}`;
  const call: WhatsAppCall = { id: temporaryId, event: 'connect' };
  const peerConnection = new RTCPeerConnection({
    iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
    portRange: { min: 10000, max: 20000 },
  } as RTCConfiguration);
  const audioSource = new nonstandard.RTCAudioSource();
  const audioTrack = audioSource.createTrack();
  peerConnection.addTrack(audioTrack);
  const session: CallSession = {
    peerConnection,
    audioSource,
    audioTrack,
    closed: false,
    accepted: false,
    processingTurn: false,
    isPlaying: false,
    pendingSegments: [],
    currentSegment: [],
    speechStarted: false,
    silenceMs: 0,
    currentSegmentSamples: 0,
    call,
    businessId,
    threadId,
  };
  sessions.set(temporaryId, session);
  attachPeerConnectionEvents(session);

  try {
    const offer = await peerConnection.createOffer();
    await peerConnection.setLocalDescription(offer);
    await waitForIceGathering(peerConnection);
    const offerSdp = peerConnection.localDescription?.sdp;
    if (!offerSdp) throw new Error('WebRTC did not produce an SDP offer.');
    const recipient = params.to
      ? { to: params.to }
      : { recipient: params.recipient };
    const result = await graphRequest<{
      calls?: Array<{ id?: string }>;
    }>(phoneNumberId, 'calls', {
      messaging_product: 'whatsapp',
      ...recipient,
      action: 'connect',
      session: { sdp_type: 'offer', sdp: offerSdp },
      biz_opaque_callback_data: threadId,
    });
    const callId = result.calls?.[0]?.id;
    if (!callId) throw new Error('Meta did not return a WhatsApp call ID.');
    sessions.delete(temporaryId);
    call.id = callId;
    call.direction = 'BUSINESS_INITIATED';
    sessions.set(callId, session);
    return callId;
  } catch (error) {
    closeSession(temporaryId);
    throw error;
  }
}

async function finishBusinessInitiatedCall(call: WhatsAppCall): Promise<void> {
  const session = sessions.get(call.id);
  if (!session) throw new Error('Outbound WhatsApp call session was not found.');
  const answer = call.session?.sdp;
  if (!answer || call.session?.sdp_type !== 'answer') {
    throw new Error('Outbound WhatsApp call webhook has no SDP answer.');
  }
  await session.peerConnection.setRemoteDescription({
    type: 'answer',
    sdp: answer,
  });
  await waitForConnection(session.peerConnection);
  session.accepted = true;
  await sendGreeting(session);
}

app.get('/health', (_request, response) => {
  response.json({
    ok: true,
    activeCalls: sessions.size,
    configured: Boolean(
      process.env.WHATSAPP_ACCESS_TOKEN &&
        process.env.WHATSAPP_PHONE_NUMBER_ID &&
        process.env.WHATSAPP_CALL_GATEWAY_SECRET &&
        process.env.DESKLINE_API_URL
    ),
  });
});

app.post('/api/calls/events', (request, response) => {
  if (!isAuthorized(request)) {
    response.status(401).json({ error: 'Unauthorized call gateway request.' });
    return;
  }
  const { call, businessId, phoneNumberId, threadId } =
    request.body as CallEventRequest;
  if (!call?.id || !businessId || !phoneNumberId) {
    response.status(400).json({ error: 'Call, business ID, and phone ID are required.' });
    return;
  }

  if (call.event === 'terminate') {
    closeSession(call.id);
    response.sendStatus(202);
    return;
  }
  if (
    call.event === 'connect' &&
    call.direction === 'BUSINESS_INITIATED' &&
    call.session?.sdp_type === 'answer'
  ) {
    void finishBusinessInitiatedCall(call).catch(
      async (error) => {
        console.error(`Outbound WhatsApp call ${call.id} failed:`, error);
        try {
          await graphCallAction(
            phoneNumberId,
            call.id,
            'terminate'
          );
        } catch (terminateError) {
          console.error('Could not terminate failed outbound call:', terminateError);
        }
        closeSession(call.id);
      }
    );
    response.sendStatus(202);
    return;
  }
  if (call.event !== 'connect' || !threadId) {
    response.status(202).json({ ignored: true });
    return;
  }
  if (phoneNumberId !== process.env.WHATSAPP_PHONE_NUMBER_ID) {
    response.status(403).json({ error: 'Unexpected WhatsApp phone number.' });
    return;
  }

  void startCall({ call, businessId, phoneNumberId, threadId }).catch(
    async (error) => {
      console.error(`WhatsApp call ${call.id} could not be answered:`, error);
      try {
        const session = sessions.get(call.id);
        await graphCallAction(
          phoneNumberId,
          call.id,
          session?.accepted ? 'terminate' : 'reject'
        );
      } catch (rejectError) {
        console.error(`Could not reject WhatsApp call ${call.id}:`, rejectError);
      } finally {
        closeSession(call.id);
      }
    }
  );
  response.status(202).json({ accepted: true });
});

app.post('/api/calls/outbound', async (request, response) => {
  if (!isAuthorized(request)) {
    response.status(401).json({ error: 'Unauthorized call gateway request.' });
    return;
  }
  const { businessId, phoneNumberId, threadId, to, recipient } =
    request.body as {
      businessId?: string;
      phoneNumberId?: string;
      threadId?: string;
      to?: string;
      recipient?: string;
    };
  if (!businessId || !phoneNumberId || !threadId || (!to && !recipient)) {
    response.status(400).json({ error: 'Business, recipient, and thread are required.' });
    return;
  }
  if (phoneNumberId !== process.env.WHATSAPP_PHONE_NUMBER_ID) {
    response.status(403).json({ error: 'Unexpected WhatsApp phone number.' });
    return;
  }
  try {
    const callId = await startBusinessInitiatedCall({
      businessId,
      phoneNumberId,
      threadId,
      to,
      recipient,
    });
    response.status(201).json({ callId });
  } catch (error) {
    console.error('Could not start outbound WhatsApp call:', error);
    response.status(502).json({
      error: error instanceof Error ? error.message : 'Call could not be started.',
    });
  }
});

app.listen(port, '0.0.0.0', () => {
  console.log(`Deskline WhatsApp call gateway listening on port ${port}.`);
});
