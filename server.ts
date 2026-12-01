import 'dotenv/config';
import express from 'express';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import type {
  BusinessProfile,
  ConversationStatus,
  ConversationThread,
  InboundChannel,
  MessageItem,
} from './src/types.ts';
import {
  appendMessageToThread,
  createBusinessProfile,
  createOrGetThread,
  getBusinessById,
  getInboundCapturedThreads,
  getSnapshot,
  getThreadById,
  hydrateWorkspaceBusinesses,
  updateBusinessProfile,
  updateThreadMeta,
  upsertBusinessFromClient,
  upsertThreadFromClient,
} from './server/store.ts';
import {
  extractKnowledgeFromText,
  KnowledgeAnswerUnavailableError,
  runReceptionistTurn,
  synthesizeSpeech,
  testBusinessKnowledgeAnswer,
  transcribeCallerAudio,
} from './server/aiAgent.ts';
import {
  assignPhoneNumberToBusiness,
  getDetailedTelephonyStatus,
  getTelephonyStatus,
  handleCompanionSms,
  handleTwilioGather,
  handleTwilioSms,
  handleTwilioVoiceEntry,
  listTwilioNumbers,
  placeOutboundMobileCall,
} from './server/telephony.ts';
import {
  FirebaseServiceError,
  FirebaseTokenError,
  canUserReadBusiness,
  verifyFirebaseIdToken,
} from './server/firebaseAuth.ts';
import {
  createWhatsAppCallThread,
  forwardWhatsAppCallEvent,
  getWhatsAppStatus,
  processWhatsAppWebhookPayload,
  rejectWhatsAppCall,
  sendWhatsAppText,
  startWhatsAppOutboundCall,
  verifyWhatsAppWebhookSignature,
  verifyWhatsAppWebhookSubscription,
} from './server/whatsapp.ts';

function isAuthorizedWhatsAppCallGateway(authorization: string): boolean {
  const expectedSecret = process.env.WHATSAPP_CALL_GATEWAY_SECRET?.trim() || '';
  const suppliedSecret =
    authorization.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() || '';
  const expected = Buffer.from(expectedSecret);
  const supplied = Buffer.from(suppliedSecret);
  return (
    expected.length > 0 &&
    supplied.length === expected.length &&
    crypto.timingSafeEqual(expected, supplied)
  );
}

async function startServer() {
  const app = express();
  app.use(
    express.json({
      limit: '15mb',
      verify: (req, _res, buffer) => {
        (req as typeof req & { rawBody?: Buffer }).rawBody = Buffer.from(buffer);
      },
    })
  );
  app.use(express.urlencoded({ extended: false }));

  // Workspace snapshot & Firestore server cache hydration
  app.get('/api/workspace', (_req, res) => {
    res.json(getSnapshot());
  });

  app.post('/api/workspace/hydrate', (req, res) => {
    try {
      const { businesses } = req.body as { businesses?: BusinessProfile[] };
      if (Array.isArray(businesses) && businesses.length > 0) {
        hydrateWorkspaceBusinesses(businesses);
      }
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get('/api/telephony/inbound-threads', (_req, res) => {
    res.json({ threads: getInboundCapturedThreads() });
  });

  app.get('/api/whatsapp/status', (req, res) => {
    const proto = req.get('x-forwarded-proto') || req.protocol;
    const host = req.get('x-forwarded-host') || req.get('host');
    res.json(getWhatsAppStatus(host ? `${proto}://${host}` : undefined));
  });

  app.get('/api/whatsapp/webhook', (req, res) => {
    const challenge = verifyWhatsAppWebhookSubscription({
      mode: typeof req.query['hub.mode'] === 'string' ? req.query['hub.mode'] : undefined,
      token:
        typeof req.query['hub.verify_token'] === 'string'
          ? req.query['hub.verify_token']
          : undefined,
      challenge:
        typeof req.query['hub.challenge'] === 'string'
          ? req.query['hub.challenge']
          : undefined,
    });
    if (!challenge) {
      res.sendStatus(403);
      return;
    }
    res.type('text/plain').send(challenge);
  });

  app.post('/api/whatsapp/webhook', async (req, res) => {
    const rawBody = (req as typeof req & { rawBody?: Buffer }).rawBody;
    if (
      !verifyWhatsAppWebhookSignature(
        rawBody,
        req.get('x-hub-signature-256') || undefined
      )
    ) {
      res.status(401).json({ error: 'Invalid WhatsApp webhook signature.' });
      return;
    }

    try {
      const callEvents = await processWhatsAppWebhookPayload(req.body);
      const status = getWhatsAppStatus();
      for (const { call, phoneNumberId } of callEvents) {
        if (
          call.event !== 'connect' &&
          call.event !== 'terminate' &&
          !status.callGatewayConfigured
        ) {
          continue;
        }

        const callThread =
          call.event === 'connect' || call.event === 'terminate'
            ? await createWhatsAppCallThread({
                call,
                businessId: status.businessId || '',
              })
            : undefined;
        if (call.event === 'terminate' && callThread) {
          updateThreadMeta(callThread.id, { status: 'resolved' });
        }
        if (call.event === 'terminate' && !status.callGatewayConfigured) {
          continue;
        }
        try {
          await forwardWhatsAppCallEvent({
            call,
            businessId: status.businessId || '',
            phoneNumberId,
            threadId: callThread?.id,
          });
        } catch (gatewayError) {
          console.error('WhatsApp call gateway error:', gatewayError);
          if (call.event === 'connect' && call.id) {
            try {
              await rejectWhatsAppCall(call.id);
            } catch (rejectError) {
              console.error('Could not reject unhandled WhatsApp call:', rejectError);
            }
          }
        }
      }
      res.sendStatus(200);
    } catch (err) {
      console.error('WhatsApp webhook processing error:', err);
      res.status(500).json({
        error: err instanceof Error ? err.message : 'WhatsApp webhook failed.',
      });
    }
  });

  app.post('/api/whatsapp/calls/message', async (req, res) => {
    if (!isAuthorizedWhatsAppCallGateway(req.get('authorization') || '')) {
      res.status(401).json({ error: 'WhatsApp call gateway authorization failed.' });
      return;
    }

    try {
      const { businessId, threadId, message, audioBase64, mimeType } = req.body as {
        businessId?: string;
        threadId?: string;
        message?: string;
        audioBase64?: string;
        mimeType?: string;
      };
      if (
        !businessId ||
        !threadId ||
        (!message?.trim() && (!audioBase64 || !mimeType)) ||
        (message?.trim() && audioBase64)
      ) {
        res.status(400).json({
          error: 'Provide businessId, threadId, and either message text or audio.',
        });
        return;
      }
      const business = getBusinessById(businessId);
      const thread = getThreadById(threadId);
      if (!business || !thread || thread.businessId !== businessId) {
        res.status(404).json({ error: 'WhatsApp call session was not found.' });
        return;
      }
      if (thread.channel !== 'whatsapp_call') {
        res.status(400).json({ error: 'Conversation is not a WhatsApp call.' });
        return;
      }
      const customerText = message?.trim()
        ? message.trim()
        : await transcribeCallerAudio({
            base64Audio: audioBase64!,
            mimeType: mimeType!,
          });
      if (!customerText.trim()) {
        res.status(422).json({ error: 'No speech was recognized in the audio.' });
        return;
      }
      const customerMessage: MessageItem = {
        id: `msg-${crypto.randomUUID().slice(0, 8)}`,
        sender: 'customer',
        text: customerText.trim(),
        timestamp: new Date().toISOString(),
      };
      const threadAfterCustomer =
        appendMessageToThread(thread.id, customerMessage) || thread;
      if (threadAfterCustomer.aiPaused) {
        res.status(409).json({ error: 'AI is paused for this WhatsApp call.' });
        return;
      }
      const agentResult = await runReceptionistTurn({
        business,
        thread: {
          ...threadAfterCustomer,
          messages: threadAfterCustomer.messages.slice(0, -1),
        },
        customerMessage: customerText.trim(),
        synthesizeVoice: true,
      });
      const replyMessage: MessageItem = {
        id: `msg-${crypto.randomUUID().slice(0, 8)}`,
        sender: 'ai_agent',
        text: agentResult.replyText,
        timestamp: new Date().toISOString(),
        toolTraces: agentResult.toolTraces,
      };
      const updatedThread = appendMessageToThread(thread.id, replyMessage, {
        status: agentResult.escalatedReason ? 'escalated' : undefined,
        escalationReason: agentResult.escalatedReason,
        topicSummary: agentResult.topicSummary,
        customerName: agentResult.extractedCustomerName,
        customerContact: agentResult.extractedCustomerContact,
      });
      res.json({
        transcript: customerText.trim(),
        replyText: agentResult.replyText,
        audioBase64: agentResult.audioBase64,
        thread: updatedThread,
      });
    } catch (err) {
      console.error('WhatsApp call AI turn failed:', err);
      res.status(500).json({
        error: err instanceof Error ? err.message : 'WhatsApp call AI turn failed.',
      });
    }
  });

  app.post('/api/whatsapp/calls/greeting', async (req, res) => {
    if (!isAuthorizedWhatsAppCallGateway(req.get('authorization') || '')) {
      res.status(401).json({ error: 'WhatsApp call gateway authorization failed.' });
      return;
    }
    const { businessId, threadId } = req.body as {
      businessId?: string;
      threadId?: string;
    };
    const business = businessId ? getBusinessById(businessId) : undefined;
    const thread = threadId ? getThreadById(threadId) : undefined;
    if (
      !business ||
      !thread ||
      thread.businessId !== business.id ||
      thread.channel !== 'whatsapp_call'
    ) {
      res.status(404).json({ error: 'WhatsApp call session was not found.' });
      return;
    }
    try {
      const audioBase64 = await synthesizeSpeech(
        business.greetingScript,
        business.voiceName || 'Kore'
      );
      if (!audioBase64) {
        res.status(502).json({ error: 'Could not synthesize the call greeting.' });
        return;
      }
      appendMessageToThread(thread.id, {
        id: `msg-${crypto.randomUUID().slice(0, 8)}`,
        sender: 'ai_agent',
        text: business.greetingScript,
        timestamp: new Date().toISOString(),
      });
      res.json({ audioBase64 });
    } catch (err) {
      console.error('WhatsApp call greeting failed:', err);
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Call greeting failed.',
      });
    }
  });

  app.post('/api/whatsapp/calls/outbound', async (req, res) => {
    const token = (req.get('authorization') || '').match(/^Bearer\s+(.+)$/i)?.[1];
    if (!token) {
      res.status(401).json({ error: 'Firebase sign-in is required.' });
      return;
    }
    const { businessId, threadId, thread: clientThread } = req.body as {
      businessId?: string;
      threadId?: string;
      thread?: ConversationThread;
    };
    if (!businessId || !threadId) {
      res.status(400).json({ error: 'businessId and threadId are required.' });
      return;
    }
    try {
      const { uid } = await verifyFirebaseIdToken(token);
      if (!(await canUserReadBusiness(token, uid, businessId))) {
        res.status(403).json({ error: 'Business access denied.' });
        return;
      }
      const whatsAppStatus = getWhatsAppStatus();
      if (!whatsAppStatus.callGatewayConfigured || !whatsAppStatus.phoneNumberId) {
        res.status(503).json({ error: 'WhatsApp Calling is not configured.' });
        return;
      }
      if (whatsAppStatus.businessId !== businessId) {
        res.status(403).json({
          error: 'The configured WhatsApp number is assigned to another Deskline business.',
        });
        return;
      }
      if (
        !getThreadById(threadId) &&
        clientThread?.id === threadId &&
        clientThread.businessId === businessId &&
        clientThread.channel === 'whatsapp'
      ) {
        upsertThreadFromClient(clientThread);
      }
      const sourceThread = getThreadById(threadId);
      if (
        !sourceThread ||
        sourceThread.businessId !== businessId ||
        sourceThread.channel !== 'whatsapp'
      ) {
        res.status(404).json({ error: 'WhatsApp conversation was not found.' });
        return;
      }
      if (sourceThread.status === 'resolved') {
        res.status(409).json({ error: 'This conversation has been answered.' });
        return;
      }
      const contactIsPhone = /^\+?\d{6,15}$/.test(sourceThread.customerContact);
      const callThread = createOrGetThread({
        businessId,
        channel: 'whatsapp_call',
        customerName: sourceThread.customerName,
        customerContact: sourceThread.customerContact,
        idPrefix: 'conv-whatsapp-call',
      });
      const { callId } = await startWhatsAppOutboundCall({
        businessId,
        threadId: callThread.id,
        phoneNumberId: whatsAppStatus.phoneNumberId,
        to: contactIsPhone ? sourceThread.customerContact : undefined,
        recipient: contactIsPhone ? undefined : sourceThread.customerContact,
      });
      const updatedThread = appendMessageToThread(callThread.id, {
        id: `msg-${crypto.randomUUID().slice(0, 8)}`,
        sender: 'staff',
        text: `Outgoing WhatsApp call started (${callId}).`,
        timestamp: new Date().toISOString(),
      });
      res.status(202).json({ callId, thread: updatedThread });
    } catch (err) {
      console.error('WhatsApp outbound call failed:', err);
      const status =
        err instanceof FirebaseTokenError
          ? 401
          : err instanceof FirebaseServiceError
          ? 502
          : 502;
      res.status(status).json({
        error: err instanceof Error ? err.message : 'WhatsApp call could not be started.',
      });
    }
  });

  // Business profile CRUD
  app.post('/api/businesses', (req, res) => {
    try {
      const body = req.body as Omit<BusinessProfile, 'id'>;
      if (!body.name || !body.industry) {
        res
          .status(400)
          .json({ error: 'Business name and industry are required.' });
        return;
      }
      const created = createBusinessProfile(body);
      res.status(201).json({ business: created, snapshot: getSnapshot() });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.patch('/api/businesses/:id', (req, res) => {
    try {
      const updated = updateBusinessProfile(req.params.id, req.body);
      if (!updated) {
        res.status(404).json({ error: 'Business not found.' });
        return;
      }
      res.json({ business: updated, snapshot: getSnapshot() });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/businesses/:id/extract-knowledge', async (req, res) => {
    try {
      const { rawText, business: clientBiz } = req.body as {
        rawText: string;
        business?: BusinessProfile;
      };
      if (clientBiz) {
        upsertBusinessFromClient(clientBiz);
      }
      const biz = clientBiz || getBusinessById(req.params.id);
      if (!biz) {
        res.status(404).json({ error: 'Business not found.' });
        return;
      }
      if (!rawText?.trim()) {
        res
          .status(400)
          .json({ error: 'Please paste text to extract knowledge from.' });
        return;
      }

      const extracted = await extractKnowledgeFromText({
        business: biz,
        rawText: rawText.trim(),
      });

      const existingAdditional = biz.knowledgeBase?.additionalDetails?.trim();
      const mergedAdditional = extracted.additionalDetails
        ? existingAdditional
          ? `${existingAdditional}\n\n${extracted.additionalDetails}`
          : extracted.additionalDetails
        : biz.knowledgeBase?.additionalDetails;

      const mergedKb = {
        ...biz.knowledgeBase,
        ...(extracted.summary ? { summary: extracted.summary } : {}),
        ...(extracted.streetAddress
          ? { streetAddress: extracted.streetAddress }
          : {}),
        ...(extracted.parkingAndTransit
          ? { parkingAndTransit: extracted.parkingAndTransit }
          : {}),
        ...(extracted.amenitiesAndAccess
          ? { amenitiesAndAccess: extracted.amenitiesAndAccess }
          : {}),
        ...(extracted.pricingAndPayment
          ? { pricingAndPayment: extracted.pricingAndPayment }
          : {}),
        ...(extracted.websiteUrl ? { websiteUrl: extracted.websiteUrl } : {}),
        ...(extracted.supportEmail
          ? { supportEmail: extracted.supportEmail }
          : {}),
        ...(extracted.teamAndDepartments
          ? { teamAndDepartments: extracted.teamAndDepartments }
          : {}),
        ...(mergedAdditional !== undefined
          ? { additionalDetails: mergedAdditional }
          : {}),
        catalog: [
          ...(biz.knowledgeBase?.catalog || []),
          ...(extracted.catalog || []),
        ],
        faqs: [...(biz.knowledgeBase?.faqs || []), ...(extracted.faqs || [])],
      };

      const updated = updateBusinessProfile(biz.id, { knowledgeBase: mergedKb });
      res.json({
        business: updated,
        addedCatalogCount: extracted.catalog?.length || 0,
        addedFaqCount: extracted.faqs?.length || 0,
        snapshot: getSnapshot(),
      });
    } catch (err) {
      console.error('Knowledge extraction error:', err);
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Preview how the AI answers a customer question using current saved knowledge
  app.post('/api/businesses/:id/test-knowledge', async (req, res) => {
    try {
      const { question, channel, business: clientBiz } = req.body as {
        question?: string;
        channel?: InboundChannel;
        business?: BusinessProfile;
      };
      if (clientBiz) {
        upsertBusinessFromClient(clientBiz);
      }
      const biz = clientBiz || getBusinessById(req.params.id);
      if (!biz) {
        res.status(404).json({ error: 'Business not found.' });
        return;
      }
      if (!question?.trim()) {
        res.status(400).json({ error: 'Please enter a customer question.' });
        return;
      }
      const answer = await testBusinessKnowledgeAnswer({
        business: biz,
        question: question.trim(),
        channel: channel || 'voice',
      });
      res.json({ answer });
    } catch (err) {
      console.error('Knowledge QA preview error:', err);
      const status = err instanceof KnowledgeAnswerUnavailableError ? err.statusCode : 500;
      const message = err instanceof Error ? err.message : String(err);
      res.status(status).json({ error: message });
    }
  });

  // Start a new inbound session with business AI greeting
  app.post('/api/conversations', (req, res) => {
    try {
      const { businessId, channel, customerName, customerContact } = req.body as {
        businessId: string;
        channel: InboundChannel;
        customerName?: string;
        customerContact?: string;
      };
      const biz = getBusinessById(businessId);
      if (!biz) {
        res.status(404).json({ error: 'Business not found.' });
        return;
      }
      const thread = createOrGetThread({
        businessId,
        channel: channel || 'voice',
        customerName,
        customerContact,
      });

      const greetingMsg: MessageItem = {
        id: `msg-${crypto.randomUUID().slice(0, 8)}`,
        sender: 'ai_agent',
        text: biz.greetingScript,
        timestamp: new Date().toISOString(),
      };
      const updated = appendMessageToThread(thread.id, greetingMsg);
      res.status(201).json({ thread: updated, snapshot: getSnapshot() });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Start a live phone call answered immediately by AI voice
  app.post('/api/agent/call/start', async (req, res) => {
    try {
      const {
        businessId,
        callerName,
        callerContact,
        synthesizeVoice,
        source,
        business: clientBiz,
      } = req.body as {
        businessId: string;
        callerName?: string;
        callerContact?: string;
        synthesizeVoice?: boolean;
        source?: 'mobile' | 'desk';
        business?: BusinessProfile;
      };

      if (clientBiz) {
        upsertBusinessFromClient(clientBiz);
      }
      const biz = clientBiz || getBusinessById(businessId);
      if (!biz) {
        res.status(404).json({ error: 'Business not found.' });
        return;
      }

      const thread = createOrGetThread({
        businessId: biz.id,
        channel: 'voice',
        customerName: callerName || 'Phone Caller',
        customerContact: callerContact || 'Direct Inbound Call',
        idPrefix: source === 'mobile' ? 'conv-mobile' : 'conv',
      });

      const audioBase64 =
        synthesizeVoice !== false
          ? await synthesizeSpeech(biz.greetingScript, biz.voiceName || 'Kore')
          : undefined;

      const greetingMsg: MessageItem = {
        id: `msg-${crypto.randomUUID().slice(0, 8)}`,
        sender: 'ai_agent',
        text: biz.greetingScript,
        timestamp: new Date().toISOString(),
        audioBase64,
      };

      const updated = appendMessageToThread(thread.id, greetingMsg);
      res.status(201).json({
        thread: updated,
        greetingMessage: greetingMsg,
        snapshot: getSnapshot(),
      });
    } catch (err) {
      console.error('Call start error:', err);
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Transcribe voice caller audio via Gemini
  app.post('/api/agent/transcribe', async (req, res) => {
    try {
      const { base64Audio, mimeType } = req.body as {
        base64Audio: string;
        mimeType: string;
      };
      if (!base64Audio || !mimeType) {
        res.status(400).json({ error: 'base64Audio and mimeType are required.' });
        return;
      }
      const text = await transcribeCallerAudio({ base64Audio, mimeType });
      res.json({ text });
    } catch (err) {
      console.error('Transcription error:', err);
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Process customer call/message turn through Gemini AI Agent
  app.post('/api/agent/message', async (req, res) => {
    try {
      const {
        businessId,
        threadId,
        channel,
        customerName,
        customerContact,
        message,
        synthesizeVoice,
        source,
        business: clientBiz,
        thread: clientThread,
      } = req.body as {
        businessId: string;
        threadId?: string;
        channel?: InboundChannel;
        customerName?: string;
        customerContact?: string;
        message: string;
        synthesizeVoice?: boolean;
        source?: 'mobile' | 'desk';
        business?: BusinessProfile;
        thread?: ConversationThread;
      };

      if (!businessId || !message?.trim()) {
        res.status(400).json({ error: 'businessId and message are required.' });
        return;
      }

      if (clientBiz) {
        upsertBusinessFromClient(clientBiz);
      }
      const business = clientBiz || getBusinessById(businessId);
      if (!business) {
        res.status(404).json({ error: 'Business not found.' });
        return;
      }

      if (clientThread) {
        upsertThreadFromClient(clientThread);
      }

      const thread = createOrGetThread({
        threadId: threadId || clientThread?.id,
        businessId: business.id,
        channel: channel || clientThread?.channel || 'voice',
        customerName,
        customerContact,
        idPrefix: source === 'mobile' ? 'conv-mobile' : 'conv',
      });

      const customerMsg: MessageItem = {
        id: `msg-${crypto.randomUUID().slice(0, 8)}`,
        sender: 'customer',
        text: message.trim(),
        timestamp: new Date().toISOString(),
      };

      const threadAfterCustomer = appendMessageToThread(thread.id, customerMsg, {
        customerName,
        customerContact,
      });

      if (!threadAfterCustomer) {
        res.status(500).json({ error: 'Failed to update conversation thread.' });
        return;
      }

      if (threadAfterCustomer.aiPaused) {
        res.json({
          thread: threadAfterCustomer,
          aiPaused: true,
          snapshot: getSnapshot(),
        });
        return;
      }

      const agentResult = await runReceptionistTurn({
        business,
        thread: {
          ...threadAfterCustomer,
          messages: threadAfterCustomer.messages.slice(0, -1),
        },
        customerMessage: message.trim(),
        synthesizeVoice: Boolean(synthesizeVoice),
      });

      const aiMsg: MessageItem = {
        id: `msg-${crypto.randomUUID().slice(0, 8)}`,
        sender: 'ai_agent',
        text: agentResult.replyText,
        timestamp: new Date().toISOString(),
        audioBase64: agentResult.audioBase64,
        toolTraces: agentResult.toolTraces,
      };

      const nextStatus: ConversationStatus | undefined =
        agentResult.escalatedReason ? 'escalated' : undefined;

      const finalThread = appendMessageToThread(thread.id, aiMsg, {
        status: nextStatus,
        escalationReason: agentResult.escalatedReason,
        topicSummary: agentResult.topicSummary,
        customerName: agentResult.extractedCustomerName,
        customerContact: agentResult.extractedCustomerContact,
      });

      res.json({
        thread: finalThread,
        replyMessage: aiMsg,
        snapshot: getSnapshot(),
      });
    } catch (err) {
      console.error('AI agent error:', err);
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Staff manual reply inside a thread
  app.post('/api/conversations/:id/staff-reply', (req, res) => {
    try {
      const { text } = req.body as { text: string };
      if (!text?.trim()) {
        res.status(400).json({ error: 'Reply text is required.' });
        return;
      }
      const existing = getThreadById(req.params.id);
      if (!existing) {
        res.status(404).json({ error: 'Conversation not found.' });
        return;
      }

      const staffMsg: MessageItem = {
        id: `msg-${crypto.randomUUID().slice(0, 8)}`,
        sender: 'staff',
        text: text.trim(),
        timestamp: new Date().toISOString(),
      };

      const updated = appendMessageToThread(existing.id, staffMsg, {
        aiPaused: true,
      });
      res.json({ thread: updated, snapshot: getSnapshot() });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/whatsapp/reply', async (req, res) => {
    const token = (req.get('authorization') || '').match(/^Bearer\s+(.+)$/i)?.[1];
    if (!token) {
      res.status(401).json({ error: 'Firebase sign-in is required.' });
      return;
    }

    const { businessId, threadId, text, thread: clientThread } = req.body as {
      businessId?: string;
      threadId?: string;
      text?: string;
      thread?: ConversationThread;
    };
    if (!businessId || !threadId || !text?.trim() || text.length > 4096) {
      res.status(400).json({
        error: 'businessId, threadId, and a message up to 4096 characters are required.',
      });
      return;
    }

    try {
      const { uid } = await verifyFirebaseIdToken(token);
      if (!(await canUserReadBusiness(token, uid, businessId))) {
        res.status(403).json({ error: 'Business access denied.' });
        return;
      }
      if (getWhatsAppStatus().businessId !== businessId) {
        res.status(403).json({
          error: 'The configured WhatsApp number is assigned to another Deskline business.',
        });
        return;
      }
      if (
        !getThreadById(threadId) &&
        clientThread?.id === threadId &&
        clientThread.businessId === businessId &&
        clientThread.channel === 'whatsapp'
      ) {
        upsertThreadFromClient(clientThread);
      }
      const thread = getThreadById(threadId);
      if (
        !thread ||
        thread.businessId !== businessId ||
        thread.channel !== 'whatsapp'
      ) {
        res.status(404).json({ error: 'WhatsApp conversation was not found.' });
        return;
      }
      if (thread.status === 'resolved') {
        res.status(409).json({ error: 'This conversation has been answered.' });
        return;
      }

      const contactIsPhone = /^\+?\d{6,15}$/.test(thread.customerContact);
      await sendWhatsAppText({
        to: contactIsPhone ? thread.customerContact : undefined,
        recipient: contactIsPhone ? undefined : thread.customerContact,
        text: text.trim(),
      });
      const updatedThread = appendMessageToThread(
        thread.id,
        {
          id: `msg-${crypto.randomUUID().slice(0, 8)}`,
          sender: 'staff',
          text: text.trim(),
          timestamp: new Date().toISOString(),
        },
        { aiPaused: true }
      );
      if (!updatedThread) {
        res.status(500).json({
          error: 'WhatsApp reply was sent but the thread could not be updated.',
        });
        return;
      }
      res.json({ thread: updatedThread });
    } catch (err) {
      console.error('WhatsApp staff reply failed:', err);
      const status =
        err instanceof FirebaseTokenError
          ? 401
          : err instanceof FirebaseServiceError
          ? 502
          : 502;
      res.status(status).json({
        error: err instanceof Error ? err.message : 'WhatsApp reply failed.',
      });
    }
  });

  // Staff take over / resume AI / resolve thread
  app.patch('/api/conversations/:id', (req, res) => {
    try {
      const updated = updateThreadMeta(req.params.id, req.body);
      if (!updated) {
        res.status(404).json({ error: 'Conversation not found.' });
        return;
      }
      res.json({ thread: updated, snapshot: getSnapshot() });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Telephony status & real mobile phone call / SMS integration
  app.get('/api/telephony/status', async (req, res) => {
    const proto = req.get('x-forwarded-proto') || req.protocol;
    const host = req.get('x-forwarded-host') || req.get('host');
    const origin = host ? `${proto}://${host}` : undefined;
    try {
      res.json(await getDetailedTelephonyStatus(origin));
    } catch {
      res.json(getTelephonyStatus(origin));
    }
  });

  app.get('/api/telephony/numbers', async (_req, res) => {
    try {
      const numbers = await listTwilioNumbers();
      res.json({ numbers });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message, numbers: [] });
    }
  });

  app.post('/api/telephony/assign-number', async (req, res) => {
    try {
      const { businessId, phoneNumber, syncTwilioWebhook, business } = req.body as {
        businessId: string;
        phoneNumber: string;
        syncTwilioWebhook?: boolean;
        business?: BusinessProfile;
      };
      if (!businessId || !phoneNumber) {
        res
          .status(400)
          .json({ error: 'businessId and phoneNumber are required.' });
        return;
      }
      const proto = req.get('x-forwarded-proto') || req.protocol;
      const host = req.get('x-forwarded-host') || req.get('host');
      const origin = host ? `${proto}://${host}` : undefined;

      const result = await assignPhoneNumberToBusiness({
        businessId,
        phoneNumber,
        syncTwilioWebhook: syncTwilioWebhook !== false,
        requestOrigin: origin,
        business,
      });

      res.json({ ...result, snapshot: getSnapshot() });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/telephony/outbound-call', async (req, res) => {
    try {
      const { businessId, toNumber, business } = req.body as {
        businessId: string;
        toNumber: string;
        business?: BusinessProfile;
      };
      if (!businessId || !toNumber) {
        res.status(400).json({ error: 'businessId and toNumber are required.' });
        return;
      }
      const proto = req.get('x-forwarded-proto') || req.protocol;
      const host = req.get('x-forwarded-host') || req.get('host');
      const origin = host ? `${proto}://${host}` : undefined;

      const result = await placeOutboundMobileCall({
        businessId,
        toNumber,
        requestOrigin: origin,
        business,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/telephony/twilio/voice', (req, res) => {
    const proto = req.get('x-forwarded-proto') || req.protocol;
    const host = req.get('x-forwarded-host') || req.get('host');
    const origin = host ? `${proto}://${host}` : undefined;
    const baseUrl = getTelephonyStatus(origin).appUrl;
    const businessId =
      typeof req.query.businessId === 'string'
        ? req.query.businessId
        : undefined;

    const twiml = handleTwilioVoiceEntry({
      businessId,
      to: typeof req.body?.To === 'string' ? req.body.To : undefined,
      from: typeof req.body?.From === 'string' ? req.body.From : undefined,
      baseUrl,
    });
    res.type('text/xml').send(twiml);
  });

  app.post('/api/telephony/twilio/gather', async (req, res) => {
    const proto = req.get('x-forwarded-proto') || req.protocol;
    const host = req.get('x-forwarded-host') || req.get('host');
    const origin = host ? `${proto}://${host}` : undefined;
    const baseUrl = getTelephonyStatus(origin).appUrl;
    const threadId =
      typeof req.query.threadId === 'string' ? req.query.threadId : '';
    const businessId =
      typeof req.query.businessId === 'string' ? req.query.businessId : '';

    const twiml = await handleTwilioGather({
      threadId,
      businessId,
      speechResult:
        typeof req.body?.SpeechResult === 'string'
          ? req.body.SpeechResult
          : undefined,
      from: typeof req.body?.From === 'string' ? req.body.From : undefined,
      baseUrl,
    });
    res.type('text/xml').send(twiml);
  });

  app.post('/api/telephony/twilio/sms', async (req, res) => {
    const businessId =
      typeof req.query.businessId === 'string'
        ? req.query.businessId
        : undefined;
    const twiml = await handleTwilioSms({
      businessId,
      to: typeof req.body?.To === 'string' ? req.body.To : undefined,
      from: typeof req.body?.From === 'string' ? req.body.From : undefined,
      body: typeof req.body?.Body === 'string' ? req.body.Body : undefined,
    });
    res.type('text/xml').send(twiml);
  });

  app.post('/api/mobile/sms', async (req, res) => {
    const authorization = req.get('authorization') || '';
    const token = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
    if (!token) {
      res.status(401).json({ error: 'Firebase sign-in is required.' });
      return;
    }

    const { businessId, business, from, body, messageId } = req.body as {
      businessId?: string;
      business?: BusinessProfile;
      from?: string;
      body?: string;
      messageId?: string;
    };
    if (
      !businessId ||
      !business ||
      business.id !== businessId ||
      !from?.trim() ||
      !body?.trim() ||
      body.length > 1600 ||
      !messageId ||
      !/^[a-zA-Z0-9_-]{1,128}$/.test(messageId)
    ) {
      res.status(400).json({ error: 'Invalid companion SMS payload.' });
      return;
    }

    try {
      const { uid } = await verifyFirebaseIdToken(token);
      if (!(await canUserReadBusiness(token, uid, businessId))) {
        res.status(403).json({ error: 'Business access denied.' });
        return;
      }

      upsertBusinessFromClient(business);
      const result = await handleCompanionSms({
        business,
        from: from.trim().slice(0, 80),
        body: body.trim(),
        messageId,
      });
      res.json(result);
    } catch (err) {
      console.error('Android companion SMS error:', err);
      const status =
        err instanceof FirebaseTokenError
          ? 401
          : err instanceof FirebaseServiceError
          ? 502
          : 500;
      res.status(status).json({
        error: err instanceof Error ? err.message : 'Companion request failed.',
      });
    }
  });

  // Frontend Vite middleware (dev) or static dist serving (prod)
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`Deskline server running on http://0.0.0.0:${port}`);
  });
}

startServer();
