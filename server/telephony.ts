import crypto from 'crypto';
import type { BusinessProfile, MessageItem } from '../src/types.ts';
import {
  appendMessageToThread,
  createOrGetThread,
  getBusinessById,
  getSnapshot,
  getThreadById,
  updateBusinessProfile,
  upsertBusinessFromClient,
} from './store.ts';
import { runReceptionistTurn } from './aiAgent.ts';

function escapeXml(unsafe: string): string {
  return unsafe
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function normalizePhoneNumber(input: string): string {
  const cleaned = input.replace(/[^\d+]/g, '');
  if (!cleaned) return '';
  return cleaned.startsWith('+') ? cleaned : `+${cleaned}`;
}

export function getTelephonyStatus(requestOrigin?: string): {
  configured: boolean;
  twilioNumber: string | null;
  appUrl: string;
  isPreviewAuthGated: boolean;
} {
  const sid = process.env.TWILIO_ACCOUNT_SID?.trim();
  const token = process.env.TWILIO_AUTH_TOKEN?.trim();
  const phone = process.env.TWILIO_PHONE_NUMBER?.trim();
  const rawAppUrl = process.env.APP_URL?.trim();

  const isLocalOrigin =
    !requestOrigin ||
    requestOrigin.includes('localhost') ||
    requestOrigin.includes('127.0.0.1');

  const appUrl =
    rawAppUrl && rawAppUrl !== 'MY_APP_URL'
      ? rawAppUrl.replace(/\/+$/, '')
      : !isLocalOrigin && requestOrigin
      ? requestOrigin.replace(/\/+$/, '')
      : 'http://localhost:3000';

  return {
    configured: Boolean(sid && token && phone),
    twilioNumber: phone || null,
    appUrl,
    isPreviewAuthGated: appUrl.includes('ais-dev-'),
  };
}

export async function getDetailedTelephonyStatus(requestOrigin?: string): Promise<{
  configured: boolean;
  twilioNumber: string | null;
  twilioNumberOwned: boolean;
  ownedNumbers: TwilioOwnedNumber[];
  appUrl: string;
  isPreviewAuthGated: boolean;
}> {
  const base = getTelephonyStatus(requestOrigin);
  let ownedNumbers: TwilioOwnedNumber[] = [];
  if (base.configured) {
    try {
      ownedNumbers = await listTwilioNumbers();
    } catch {
      ownedNumbers = [];
    }
  }
  const normalizedCfg = base.twilioNumber
    ? normalizePhoneNumber(base.twilioNumber)
    : '';
  const twilioNumberOwned = Boolean(
    normalizedCfg &&
      ownedNumbers.some(
        (n) => normalizePhoneNumber(n.phoneNumber) === normalizedCfg
      )
  );

  return {
    ...base,
    twilioNumberOwned,
    ownedNumbers,
  };
}

export interface TwilioOwnedNumber {
  sid: string;
  phoneNumber: string;
  friendlyName: string;
  voiceUrl: string;
  smsUrl: string;
}

export async function listTwilioNumbers(): Promise<TwilioOwnedNumber[]> {
  const sid = process.env.TWILIO_ACCOUNT_SID?.trim();
  const token = process.env.TWILIO_AUTH_TOKEN?.trim();
  if (!sid || !token) return [];

  const authHeader = Buffer.from(`${sid}:${token}`).toString('base64');
  const resp = await fetch(
    `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(
      sid
    )}/IncomingPhoneNumbers.json?PageSize=50`,
    {
      headers: {
        Authorization: `Basic ${authHeader}`,
      },
    }
  );

  if (!resp.ok) {
    const errBody = await resp.text().catch(() => '');
    throw new Error(`Twilio number lookup failed: ${errBody || resp.statusText}`);
  }

  const data = (await resp.json()) as {
    incoming_phone_numbers?: Array<{
      sid: string;
      phone_number: string;
      friendly_name: string;
      voice_url?: string;
      sms_url?: string;
    }>;
  };

  return (data.incoming_phone_numbers || []).map((n) => ({
    sid: n.sid,
    phoneNumber: n.phone_number,
    friendlyName: n.friendly_name,
    voiceUrl: n.voice_url || '',
    smsUrl: n.sms_url || '',
  }));
}

export async function assignPhoneNumberToBusiness(params: {
  businessId: string;
  phoneNumber: string;
  syncTwilioWebhook?: boolean;
  requestOrigin?: string;
  business?: BusinessProfile;
}): Promise<{
  business: BusinessProfile;
  webhookSynced: boolean;
  syncMessage: string;
}> {
  if (params.business) {
    upsertBusinessFromClient(params.business);
  }
  const biz = params.business || getBusinessById(params.businessId);
  if (!biz) {
    throw new Error('Business not found.');
  }

  const normalized = normalizePhoneNumber(params.phoneNumber);
  if (!/^\+[1-9]\d{6,14}$/.test(normalized)) {
    throw new Error(
      'Enter a valid phone number in international format with country code, e.g. +14155550194.'
    );
  }

  const updated = updateBusinessProfile(biz.id, { phone: normalized });
  if (!updated) {
    throw new Error('Failed to save phone number.');
  }

  const sid = process.env.TWILIO_ACCOUNT_SID?.trim();
  const token = process.env.TWILIO_AUTH_TOKEN?.trim();

  if (!params.syncTwilioWebhook || !sid || !token) {
    return {
      business: updated,
      webhookSynced: false,
      syncMessage: 'Saved phone number to business profile.',
    };
  }

  try {
    const owned = await listTwilioNumbers();
    const matched = owned.find(
      (n) => normalizePhoneNumber(n.phoneNumber) === normalized
    );

    if (!matched) {
      return {
        business: updated,
        webhookSynced: false,
        syncMessage:
          'Saved number to business profile. (Number is not listed under your Twilio IncomingPhoneNumbers, so inbound calls use your default Twilio number or manual forwarding.)',
      };
    }

    const { appUrl } = getTelephonyStatus(params.requestOrigin);
    const voiceUrl = `${appUrl}/api/telephony/twilio/voice?businessId=${encodeURIComponent(
      biz.id
    )}`;
    const smsUrl = `${appUrl}/api/telephony/twilio/sms?businessId=${encodeURIComponent(
      biz.id
    )}`;

    const authHeader = Buffer.from(`${sid}:${token}`).toString('base64');
    const resp = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(
        sid
      )}/IncomingPhoneNumbers/${encodeURIComponent(matched.sid)}.json`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${authHeader}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          VoiceUrl: voiceUrl,
          VoiceMethod: 'POST',
          SmsUrl: smsUrl,
          SmsMethod: 'POST',
        }).toString(),
      }
    );

    if (!resp.ok) {
      const errText = await resp.text().catch(() => resp.statusText);
      return {
        business: updated,
        webhookSynced: false,
        syncMessage: `Saved number, but Twilio webhook update failed: ${errText}`,
      };
    }

    return {
      business: updated,
      webhookSynced: true,
      syncMessage: `Connected ${normalized} directly to ${biz.name} AI receptionist.`,
    };
  } catch (err) {
    return {
      business: updated,
      webhookSynced: false,
      syncMessage: `Saved number, but could not sync Twilio webhook: ${(err as Error).message}`,
    };
  }
}

export async function placeOutboundMobileCall(params: {
  businessId: string;
  toNumber: string;
  requestOrigin?: string;
  business?: BusinessProfile;
}): Promise<{ callSid: string; status: string; to: string; from: string }> {
  const sid = process.env.TWILIO_ACCOUNT_SID?.trim();
  const token = process.env.TWILIO_AUTH_TOKEN?.trim();
  const envFromNumber = process.env.TWILIO_PHONE_NUMBER?.trim();

  if (!sid || !token || !envFromNumber) {
    throw new Error(
      'Carrier PSTN calling is not configured yet. Add TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_PHONE_NUMBER in Settings > Secrets.'
    );
  }

  if (params.business) {
    upsertBusinessFromClient(params.business);
  }
  const biz = params.business || getBusinessById(params.businessId);
  if (!biz) {
    throw new Error('Business not found.');
  }

  const normalizedTo = normalizePhoneNumber(params.toNumber);
  if (!/^\+[1-9]\d{6,14}$/.test(normalizedTo)) {
    throw new Error(
      'Enter a valid mobile phone number in international E.164 format, e.g. +14155550199.'
    );
  }

  // Prefer the business's assigned phone number if it is an active Twilio number on this account
  let fromNumber = normalizePhoneNumber(envFromNumber);
  const bizNormalized = normalizePhoneNumber(biz.phone);
  let owned: TwilioOwnedNumber[] = [];
  try {
    owned = await listTwilioNumbers();
    if (
      bizNormalized &&
      bizNormalized !== fromNumber &&
      owned.some((n) => normalizePhoneNumber(n.phoneNumber) === bizNormalized)
    ) {
      fromNumber = bizNormalized;
    } else if (
      owned.length > 0 &&
      !owned.some((n) => normalizePhoneNumber(n.phoneNumber) === fromNumber)
    ) {
      // Auto-fallback to their first owned Twilio number if TWILIO_PHONE_NUMBER was set to a personal phone
      fromNumber = normalizePhoneNumber(owned[0].phoneNumber);
    }
  } catch {
    // Fall back to default TWILIO_PHONE_NUMBER
  }

  if (fromNumber === normalizedTo) {
    throw new Error(
      `TWILIO_PHONE_NUMBER (${fromNumber}) is currently set to your personal mobile number, so Twilio cannot dial ${normalizedTo} from itself. Get a Twilio phone number in Twilio Console > Phone Numbers, put that Twilio number in TWILIO_PHONE_NUMBER (Settings > Secrets), and then call ${normalizedTo}.`
    );
  }

  const { appUrl, isPreviewAuthGated } = getTelephonyStatus(params.requestOrigin);
  if (isPreviewAuthGated) {
    throw new Error(
      'This AI Studio preview URL requires Google login cookies, so Twilio cannot reach its voice webhook yet. Click Deploy in AI Studio first so your app has a public URL, or scan the QR code to call the AI directly from your mobile phone browser right now.'
    );
  }

  const voiceWebhookUrl = `${appUrl}/api/telephony/twilio/voice?businessId=${encodeURIComponent(
    biz.id
  )}`;

  const authHeader = Buffer.from(`${sid}:${token}`).toString('base64');
  const body = new URLSearchParams({
    To: normalizedTo,
    From: fromNumber,
    Url: voiceWebhookUrl,
  });

  const resp = await fetch(
    `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Calls.json`,
    {
      method: 'POST',
      headers: {
        Authorization: `Basic ${authHeader}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: body.toString(),
    }
  );

  const data = (await resp.json()) as {
    sid?: string;
    status?: string;
    message?: string;
  };

  if (!resp.ok || !data.sid) {
    throw new Error(data.message || 'Twilio refused the outbound call request.');
  }

  return {
    callSid: data.sid,
    status: data.status || 'queued',
    to: normalizedTo,
    from: fromNumber,
  };
}

function resolveBusinessForInbound(params: {
  businessId?: string;
  toNumber?: string;
}): BusinessProfile | undefined {
  const snapshot = getSnapshot();
  if (params.businessId) {
    const byId = getBusinessById(params.businessId);
    if (byId) return byId;
  }
  if (params.toNumber) {
    const normTo = normalizePhoneNumber(params.toNumber);
    const byPhone = snapshot.businesses.find(
      (b) => normalizePhoneNumber(b.phone) === normTo
    );
    if (byPhone) return byPhone;
  }
  return snapshot.businesses[0];
}

export function handleTwilioVoiceEntry(params: {
  businessId?: string;
  to?: string;
  from?: string;
  baseUrl: string;
}): string {
  const biz = resolveBusinessForInbound({
    businessId: params.businessId,
    toNumber: params.to,
  });

  if (!biz) {
    return `<?xml version="1.0" encoding="UTF-8"?><Response><Say>No business workspace is configured.</Say><Hangup/></Response>`;
  }

  const callerNumber = params.from || 'Mobile Caller';
  const thread = createOrGetThread({
    businessId: biz.id,
    channel: 'voice',
    customerName: `Caller ${callerNumber}`,
    customerContact: callerNumber,
    idPrefix: 'conv-twilio',
  });

  const greetingMsg: MessageItem = {
    id: `msg-${crypto.randomUUID().slice(0, 8)}`,
    sender: 'ai_agent',
    text: biz.greetingScript,
    timestamp: new Date().toISOString(),
  };
  appendMessageToThread(thread.id, greetingMsg);

  const gatherAction = `${params.baseUrl}/api/telephony/twilio/gather?threadId=${encodeURIComponent(
    thread.id
  )}&businessId=${encodeURIComponent(biz.id)}`;

  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Gather input="speech" action="${escapeXml(gatherAction)}" method="POST" speechTimeout="auto" language="en-US">
    <Say voice="Polly.Joanna-Neural">${escapeXml(biz.greetingScript)}</Say>
  </Gather>
  <Say voice="Polly.Joanna-Neural">I did not catch anything. Goodbye.</Say>
  <Hangup/>
</Response>`;
}

export async function handleTwilioGather(params: {
  threadId: string;
  businessId: string;
  speechResult?: string;
  from?: string;
  baseUrl: string;
}): Promise<string> {
  const biz = getBusinessById(params.businessId);
  const existingThread = getThreadById(params.threadId);

  if (!biz || !existingThread) {
    return `<?xml version="1.0" encoding="UTF-8"?><Response><Say>Sorry, this call session could not be located.</Say><Hangup/></Response>`;
  }

  const speech = (params.speechResult || '').trim();
  const gatherAction = `${params.baseUrl}/api/telephony/twilio/gather?threadId=${encodeURIComponent(
    existingThread.id
  )}&businessId=${encodeURIComponent(biz.id)}`;

  if (!speech) {
    return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Gather input="speech" action="${escapeXml(gatherAction)}" method="POST" speechTimeout="auto" language="en-US">
    <Say voice="Polly.Joanna-Neural">I am still here. How can I help you today?</Say>
  </Gather>
  <Hangup/>
</Response>`;
  }

  const customerMsg: MessageItem = {
    id: `msg-${crypto.randomUUID().slice(0, 8)}`,
    sender: 'customer',
    text: speech,
    timestamp: new Date().toISOString(),
  };

  const threadAfterCustomer = appendMessageToThread(existingThread.id, customerMsg, {
    customerContact: params.from || existingThread.customerContact,
  });

  const agentResult = await runReceptionistTurn({
    business: biz,
    thread: {
      ...(threadAfterCustomer || existingThread),
      messages: (threadAfterCustomer || existingThread).messages.slice(0, -1),
    },
    customerMessage: speech,
    synthesizeVoice: false,
  });

  const aiMsg: MessageItem = {
    id: `msg-${crypto.randomUUID().slice(0, 8)}`,
    sender: 'ai_agent',
    text: agentResult.replyText,
    timestamp: new Date().toISOString(),
    toolTraces: agentResult.toolTraces,
  };

  appendMessageToThread(existingThread.id, aiMsg, {
    status: agentResult.escalatedReason ? 'escalated' : undefined,
    escalationReason: agentResult.escalatedReason,
    topicSummary: agentResult.topicSummary,
    customerName: agentResult.extractedCustomerName,
    customerContact: agentResult.extractedCustomerContact,
  });

  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Gather input="speech" action="${escapeXml(gatherAction)}" method="POST" speechTimeout="auto" language="en-US">
    <Say voice="Polly.Joanna-Neural">${escapeXml(agentResult.replyText)}</Say>
  </Gather>
  <Say voice="Polly.Joanna-Neural">Thank you for calling ${escapeXml(biz.name)}. Goodbye.</Say>
  <Hangup/>
</Response>`;
}

export async function handleTwilioSms(params: {
  businessId?: string;
  to?: string;
  from?: string;
  body?: string;
}): Promise<string> {
  const snapshot = getSnapshot();
  const biz = resolveBusinessForInbound({
    businessId: params.businessId,
    toNumber: params.to,
  });

  if (!biz) {
    return `<?xml version="1.0" encoding="UTF-8"?><Response><Message>Business unavailable.</Message></Response>`;
  }

  const fromNumber = params.from || 'SMS Sender';
  const text = (params.body || '').trim();
  if (!text) {
    return `<?xml version="1.0" encoding="UTF-8"?><Response></Response>`;
  }

  const existing = snapshot.conversations.find(
    (c) =>
      c.businessId === biz.id &&
      c.channel === 'sms' &&
      c.customerContact === fromNumber &&
      c.status !== 'resolved'
  );

  const thread =
    existing ||
    createOrGetThread({
      businessId: biz.id,
      channel: 'sms',
      customerName: `SMS ${fromNumber}`,
      customerContact: fromNumber,
      idPrefix: 'conv-twilio',
    });

  const customerMsg: MessageItem = {
    id: `msg-${crypto.randomUUID().slice(0, 8)}`,
    sender: 'customer',
    text,
    timestamp: new Date().toISOString(),
  };

  const afterCustomer = appendMessageToThread(thread.id, customerMsg);

  const agentResult = await runReceptionistTurn({
    business: biz,
    thread: {
      ...(afterCustomer || thread),
      messages: (afterCustomer || thread).messages.slice(0, -1),
    },
    customerMessage: text,
    synthesizeVoice: false,
  });

  const aiMsg: MessageItem = {
    id: `msg-${crypto.randomUUID().slice(0, 8)}`,
    sender: 'ai_agent',
    text: agentResult.replyText,
    timestamp: new Date().toISOString(),
    toolTraces: agentResult.toolTraces,
  };

  appendMessageToThread(thread.id, aiMsg, {
    status: agentResult.escalatedReason ? 'escalated' : undefined,
    escalationReason: agentResult.escalatedReason,
    topicSummary: agentResult.topicSummary,
    customerName: agentResult.extractedCustomerName,
    customerContact: agentResult.extractedCustomerContact,
  });

  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Message>${escapeXml(agentResult.replyText)}</Message>
</Response>`;
}

export async function handleCompanionSms(params: {
  business: BusinessProfile;
  from: string;
  body: string;
  messageId: string;
}): Promise<{ replyText: string | null; aiPaused: boolean }> {
  const { business, from, body, messageId } = params;
  const existing = getSnapshot().conversations.find(
    (conversation) =>
      conversation.businessId === business.id &&
      conversation.channel === 'sms' &&
      conversation.customerContact === from &&
      conversation.status !== 'resolved'
  );

  const thread =
    existing ||
    createOrGetThread({
      businessId: business.id,
      channel: 'sms',
      customerName: `SMS ${from}`,
      customerContact: from,
      idPrefix: 'conv-mobile',
    });

  const existingMessageIndex = thread.messages.findIndex(
    (message) => message.id === messageId
  );
  if (existingMessageIndex >= 0) {
    const nextMessage = thread.messages[existingMessageIndex + 1];
    if (nextMessage?.sender === 'ai_agent') {
      return { replyText: nextMessage.text, aiPaused: false };
    }
  } else {
    appendMessageToThread(thread.id, {
      id: messageId,
      sender: 'customer',
      text: body,
      timestamp: new Date().toISOString(),
    });
  }

  const latestThread = getThreadById(thread.id) || thread;
  if (latestThread.aiPaused) {
    return { replyText: null, aiPaused: true };
  }

  const agentResult = await runReceptionistTurn({
    business,
    thread: {
      ...latestThread,
      messages: latestThread.messages.filter(
        (message) => message.id !== messageId
      ),
    },
    customerMessage: body,
    synthesizeVoice: false,
  });

  appendMessageToThread(
    latestThread.id,
    {
      id: `msg-${crypto.randomUUID().slice(0, 8)}`,
      sender: 'ai_agent',
      text: agentResult.replyText,
      timestamp: new Date().toISOString(),
      toolTraces: agentResult.toolTraces,
    },
    {
      status: agentResult.escalatedReason ? 'escalated' : undefined,
      escalationReason: agentResult.escalatedReason,
      topicSummary: agentResult.topicSummary,
      customerName: agentResult.extractedCustomerName,
      customerContact: agentResult.extractedCustomerContact,
    }
  );

  return { replyText: agentResult.replyText, aiPaused: false };
}
