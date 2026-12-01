import crypto from 'crypto';
import type { BusinessProfile, ConversationThread, MessageItem } from '../src/types.ts';
import {
  appendMessageToThread,
  createOrGetThread,
  getBusinessById,
  getSnapshot,
  getThreadById,
} from './store.ts';
import { runReceptionistTurn } from './aiAgent.ts';

interface WhatsAppConfig {
  accessToken: string;
  phoneNumberId: string;
  appSecret: string;
  verifyToken: string;
  businessId: string;
  graphApiVersion: string;
  callGatewayUrl: string;
  callGatewaySecret: string;
}

interface WhatsAppInboundMessage {
  from?: string;
  from_user_id?: string;
  id?: string;
  type?: string;
  text?: { body?: string };
  timestamp?: string;
}

interface WhatsAppCallEvent {
  id?: string;
  event?: string;
  direction?: string;
  biz_opaque_callback_data?: string;
  from?: string;
  from_user_id?: string;
  to_user_id?: string;
  to?: string;
  session?: { sdp_type?: string; sdp?: string };
  [key: string]: unknown;
}

interface WhatsAppWebhookValue {
  metadata?: { phone_number_id?: string };
  contacts?: Array<{
    wa_id?: string;
    user_id?: string;
    profile?: { name?: string };
  }>;
  messages?: WhatsAppInboundMessage[];
  calls?: WhatsAppCallEvent[];
}

interface WhatsAppWebhookPayload {
  entry?: Array<{
    changes?: Array<{ field?: string; value?: WhatsAppWebhookValue }>;
  }>;
}

const inFlightMessageIds = new Set<string>();

function getWhatsAppConfig(): WhatsAppConfig {
  return {
    accessToken: process.env.WHATSAPP_ACCESS_TOKEN?.trim() || '',
    phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID?.trim() || '',
    appSecret: process.env.WHATSAPP_APP_SECRET?.trim() || '',
    verifyToken: process.env.WHATSAPP_VERIFY_TOKEN?.trim() || '',
    businessId: process.env.WHATSAPP_BUSINESS_ID?.trim() || '',
    graphApiVersion: process.env.WHATSAPP_GRAPH_API_VERSION?.trim() || 'v27.0',
    callGatewayUrl: process.env.WHATSAPP_CALL_GATEWAY_URL?.trim().replace(/\/+$/, '') || '',
    callGatewaySecret: process.env.WHATSAPP_CALL_GATEWAY_SECRET?.trim() || '',
  };
}

export function getWhatsAppStatus(requestOrigin?: string) {
  const config = getWhatsAppConfig();
  const isLocalOrigin =
    !requestOrigin ||
    requestOrigin.includes('localhost') ||
    requestOrigin.includes('127.0.0.1');
  const rawAppUrl = process.env.APP_URL?.trim();
  const appUrl =
    rawAppUrl && rawAppUrl !== 'MY_APP_URL'
      ? rawAppUrl.replace(/\/+$/, '')
      : !isLocalOrigin && requestOrigin
      ? requestOrigin.replace(/\/+$/, '')
      : 'http://localhost:3000';
  const messagesConfigured = Boolean(
    config.accessToken &&
      config.phoneNumberId &&
      config.appSecret &&
      config.verifyToken &&
      config.businessId
  );
  const callGatewayConfigured = Boolean(
    messagesConfigured && config.callGatewayUrl && config.callGatewaySecret
  );

  return {
    configured: messagesConfigured,
    messagesConfigured,
    callGatewayConfigured,
    phoneNumberId: config.phoneNumberId || null,
    businessId: config.businessId || null,
    graphApiVersion: config.graphApiVersion,
    webhookUrl: `${appUrl}/api/whatsapp/webhook`,
    isPreviewAuthGated: appUrl.includes('ais-dev-'),
  };
}

export function verifyWhatsAppWebhookSignature(
  rawBody: Buffer | undefined,
  signature: string | undefined
): boolean {
  const { appSecret } = getWhatsAppConfig();
  if (!rawBody || !signature || !appSecret) return false;
  const match = /^sha256=([a-f0-9]{64})$/i.exec(signature);
  if (!match) return false;

  const expected = crypto
    .createHmac('sha256', appSecret)
    .update(rawBody)
    .digest();
  const supplied = Buffer.from(match[1], 'hex');
  return (
    supplied.length === expected.length &&
    crypto.timingSafeEqual(supplied, expected)
  );
}

export function verifyWhatsAppWebhookSubscription(params: {
  mode?: string;
  token?: string;
  challenge?: string;
}): string | null {
  const { verifyToken } = getWhatsAppConfig();
  if (
    params.mode !== 'subscribe' ||
    !verifyToken ||
    params.token !== verifyToken ||
    !params.challenge
  ) {
    return null;
  }
  return params.challenge;
}

async function graphRequest<T>(
  path: string,
  body: Record<string, unknown>
): Promise<T> {
  const { accessToken, graphApiVersion } = getWhatsAppConfig();
  if (!accessToken) {
    throw new Error('WhatsApp Cloud API is not configured.');
  }

  const response = await fetch(
    `https://graph.facebook.com/${graphApiVersion}/${path}`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    }
  );
  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(
      `WhatsApp API request failed (${response.status}): ${errorBody || response.statusText}`
    );
  }
  return (await response.json()) as T;
}

export async function sendWhatsAppText(params: {
  to?: string;
  recipient?: string;
  text: string;
}): Promise<{ messageId?: string }> {
  const config = getWhatsAppConfig();
  if (!config.phoneNumberId || !config.accessToken) {
    throw new Error('WhatsApp Cloud API is not configured.');
  }
  if (!params.to && !params.recipient) {
    throw new Error('WhatsApp recipient is missing.');
  }
  const text = params.text.trim();
  if (!text) throw new Error('WhatsApp message text is required.');

  const recipient = params.to
    ? { to: params.to }
    : { recipient: params.recipient };
  const response = await graphRequest<{
    messages?: Array<{ id?: string }>;
  }>(`${encodeURIComponent(config.phoneNumberId)}/messages`, {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    ...recipient,
    type: 'text',
    text: { body: text, preview_url: false },
  });
  return { messageId: response.messages?.[0]?.id };
}

export async function rejectWhatsAppCall(callId: string): Promise<void> {
  const config = getWhatsAppConfig();
  if (!config.phoneNumberId || !config.accessToken) {
    throw new Error('WhatsApp Cloud API is not configured.');
  }
  await graphRequest(`${encodeURIComponent(config.phoneNumberId)}/calls`, {
    messaging_product: 'whatsapp',
    call_id: callId,
    action: 'reject',
  });
}

export async function forwardWhatsAppCallEvent(params: {
  call: WhatsAppCallEvent;
  businessId: string;
  phoneNumberId: string;
  threadId?: string;
}): Promise<void> {
  const config = getWhatsAppConfig();
  if (!config.callGatewayUrl || !config.callGatewaySecret) {
    throw new Error('WhatsApp Calling media gateway is not configured.');
  }
  const response = await fetch(`${config.callGatewayUrl}/api/calls/events`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.callGatewaySecret}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(params),
  });
  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(
      `WhatsApp call gateway request failed (${response.status}): ${errorBody || response.statusText}`
    );
  }
}

export async function startWhatsAppOutboundCall(params: {
  businessId: string;
  threadId: string;
  phoneNumberId: string;
  to?: string;
  recipient?: string;
}): Promise<{ callId: string }> {
  const config = getWhatsAppConfig();
  if (!config.callGatewayUrl || !config.callGatewaySecret) {
    throw new Error('WhatsApp Calling media gateway is not configured.');
  }
  const response = await fetch(`${config.callGatewayUrl}/api/calls/outbound`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.callGatewaySecret}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(params),
  });
  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(
      `Could not start WhatsApp call (${response.status}): ${errorBody || response.statusText}`
    );
  }
  return (await response.json()) as { callId: string };
}

function getDeterministicMessageId(providerMessageId: string): string {
  return `msg-wa-${crypto
    .createHash('sha256')
    .update(providerMessageId)
    .digest('hex')
    .slice(0, 24)}`;
}

function isWhatsAppPhoneNumber(value: string): boolean {
  return /^\+?\d{6,15}$/.test(value);
}

function getOrCreateWhatsAppThread(params: {
  business: BusinessProfile;
  contact: string;
  customerName?: string;
}): ConversationThread {
  const existing = getSnapshot().conversations.find(
    (thread) =>
      thread.businessId === params.business.id &&
      thread.channel === 'whatsapp' &&
      thread.customerContact === params.contact &&
      thread.status !== 'resolved'
  );
  return (
    existing ||
    createOrGetThread({
      businessId: params.business.id,
      channel: 'whatsapp',
      customerName: params.customerName || `WhatsApp ${params.contact}`,
      customerContact: params.contact,
      idPrefix: 'conv-whatsapp',
    })
  );
}

async function processWhatsAppMessage(params: {
  business: BusinessProfile;
  message: WhatsAppInboundMessage;
  contactName?: string;
}): Promise<void> {
  const providerId = params.message.id;
  const contact =
    params.message.from_user_id || params.message.from || '';
  if (!providerId || !contact) {
    console.warn('Ignoring WhatsApp message without an ID or sender.');
    return;
  }

  const thread = getOrCreateWhatsAppThread({
    business: params.business,
    contact,
    customerName: params.contactName,
  });
  const messageId = getDeterministicMessageId(providerId);
  const existing = getThreadById(thread.id) || thread;
  const existingIndex = existing.messages.findIndex(
    (message) => message.id === messageId
  );
  if (
    existingIndex >= 0 &&
    existing.messages
      .slice(existingIndex + 1)
      .some((message) => message.sender === 'ai_agent' || message.sender === 'staff')
  ) {
    return;
  }

  const text =
    params.message.type === 'text'
      ? params.message.text?.body?.trim() || ''
      : `Customer sent a WhatsApp ${params.message.type || 'unsupported'} message.`;
  if (!text) {
    console.warn(`Ignoring empty WhatsApp message ${providerId}.`);
    return;
  }

  let threadAfterCustomer = existing;
  if (existingIndex < 0) {
    const customerMessage: MessageItem = {
      id: messageId,
      sender: 'customer',
      text,
      timestamp: (() => {
        const unixSeconds = Number(params.message.timestamp);
        return Number.isFinite(unixSeconds) && unixSeconds > 0
          ? new Date(unixSeconds * 1000).toISOString()
          : new Date().toISOString();
      })(),
    };
    threadAfterCustomer =
      appendMessageToThread(thread.id, customerMessage, {
        customerName: params.contactName,
        customerContact: contact,
      }) || existing;
  }
  if (threadAfterCustomer.aiPaused) return;

  const unsupportedMessage = params.message.type !== 'text';
  const replyText = unsupportedMessage
    ? 'I can currently respond to text messages. Please send your question as text and I’ll be happy to help.'
    : undefined;
  const agentResult = unsupportedMessage
    ? undefined
    : await runReceptionistTurn({
        business: params.business,
        thread: {
          ...threadAfterCustomer,
          messages: threadAfterCustomer.messages.filter(
            (message) => message.id !== messageId
          ),
        },
        customerMessage: text,
        synthesizeVoice: false,
      });
  const responseText = replyText || agentResult?.replyText;
  if (!responseText) {
    throw new Error('The WhatsApp AI agent did not produce a reply.');
  }

  await sendWhatsAppText({
    to:
      params.message.from && isWhatsAppPhoneNumber(params.message.from)
        ? params.message.from
        : undefined,
    recipient:
      params.message.from && isWhatsAppPhoneNumber(params.message.from)
        ? undefined
        : contact,
    text: responseText,
  });
  if (getThreadById(thread.id)?.messages.some((message) => message.id === messageId)) {
    appendMessageToThread(
      thread.id,
      {
        id: `msg-${crypto.randomUUID().slice(0, 8)}`,
        sender: 'ai_agent',
        text: responseText,
        timestamp: new Date().toISOString(),
        toolTraces: agentResult?.toolTraces,
      },
      {
        status: agentResult?.escalatedReason ? 'escalated' : undefined,
        escalationReason: agentResult?.escalatedReason,
        topicSummary: agentResult?.topicSummary,
        customerName: agentResult?.extractedCustomerName,
        customerContact: agentResult?.extractedCustomerContact,
      }
    );
  }
}

export async function processWhatsAppWebhookPayload(
  payload: WhatsAppWebhookPayload
): Promise<Array<{ call: WhatsAppCallEvent; phoneNumberId: string }>> {
  const config = getWhatsAppConfig();
  if (!getWhatsAppStatus().messagesConfigured) {
    throw new Error('WhatsApp Cloud API is not fully configured.');
  }
  const business = getBusinessById(config.businessId);
  if (!business) {
    throw new Error(
      `Configured WhatsApp business "${config.businessId}" was not found in Deskline.`
    );
  }

  const callEvents: Array<{ call: WhatsAppCallEvent; phoneNumberId: string }> = [];
  for (const entry of payload.entry || []) {
    for (const change of entry.changes || []) {
      const value = change.value;
      if (!value) continue;
      const phoneNumberId = value.metadata?.phone_number_id || '';
      if (phoneNumberId && phoneNumberId !== config.phoneNumberId) {
        console.warn(
          `Ignoring WhatsApp webhook for unexpected phone number ID ${phoneNumberId}.`
        );
        continue;
      }

      for (const message of value.messages || []) {
        const contact = message.from_user_id || message.from;
        const contactProfile = value.contacts?.find(
          (item) =>
            (message.from && item.wa_id === message.from) ||
            (message.from_user_id && item.user_id === message.from_user_id)
        );
        if (!message.id || inFlightMessageIds.has(message.id)) continue;
        const messageParams = {
          business,
          message,
          contactName: contactProfile?.profile?.name,
        };
        const processWithRetry = (attempt: number) => {
          if (!message.id || inFlightMessageIds.has(message.id)) return;
          inFlightMessageIds.add(message.id);
          void processWhatsAppMessage(messageParams)
            .catch((error) => {
              console.error(
                `WhatsApp message ${message.id} processing failed (attempt ${attempt + 1}):`,
                error
              );
              if (attempt < 2) {
                setTimeout(() => processWithRetry(attempt + 1), 2000 * (attempt + 1));
              }
            })
            .finally(() => inFlightMessageIds.delete(message.id!));
        };
        processWithRetry(0);
        if (!contact) {
          console.warn('WhatsApp message has no contact identity.');
        }
      }
      for (const call of value.calls || []) {
        if (call.id && phoneNumberId) callEvents.push({ call, phoneNumberId });
      }
    }
  }
  return callEvents;
}

export async function createWhatsAppCallThread(params: {
  call: WhatsAppCallEvent;
  businessId: string;
}): Promise<ConversationThread> {
  const business = getBusinessById(params.businessId);
  if (!business) throw new Error('Configured WhatsApp business was not found.');
  if (!params.call.id) throw new Error('WhatsApp call event has no call ID.');
  const callbackThreadId = params.call.biz_opaque_callback_data;
  const callbackThread = callbackThreadId
    ? getThreadById(callbackThreadId)
    : undefined;
  if (
    callbackThread &&
    callbackThread.businessId === business.id &&
    callbackThread.channel === 'whatsapp_call'
  ) {
    return callbackThread;
  }
  const isBusinessInitiated = params.call.direction === 'BUSINESS_INITIATED';
  const contact = isBusinessInitiated
    ? params.call.to_user_id || params.call.to || 'WhatsApp Caller'
    : params.call.from_user_id || params.call.from || 'WhatsApp Caller';
  const threadId = `conv-wa-${crypto
    .createHash('sha256')
    .update(params.call.id)
    .digest('hex')
    .slice(0, 20)}`;
  const existing = getThreadById(threadId);
  if (existing) return existing;
  return createOrGetThread({
    threadId,
    businessId: business.id,
    channel: 'whatsapp_call',
    customerName: `WhatsApp Caller ${contact}`,
    customerContact: contact,
    idPrefix: 'conv-wa',
  });
}
