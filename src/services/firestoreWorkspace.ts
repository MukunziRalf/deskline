import type { User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type {
  BusinessKnowledgeBase,
  BusinessProfile,
  ConversationStatus,
  ConversationThread,
  InboundChannel,
  IndustryType,
  MessageItem,
  VoiceName,
  WorkspaceSnapshot,
} from '../types';

function clampString(value: unknown, maxLen: number, fallback = ''): string {
  const s = typeof value === 'string' ? value : value == null ? '' : String(value);
  const trimmed = s.trim();
  if (!trimmed) return fallback;
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
}

function sanitizeId(raw: string, prefix: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 128);
  return cleaned || `${prefix}-${Date.now()}`;
}

function timestampToIso(value: unknown): string {
  if (value instanceof Timestamp) {
    return value.toDate().toISOString();
  }
  if (
    value &&
    typeof value === 'object' &&
    'toDate' in value &&
    typeof (value as { toDate: () => Date }).toDate === 'function'
  ) {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof value === 'string' && value.trim()) {
    return value;
  }
  return new Date().toISOString();
}

function sanitizeKnowledgeBase(kb?: BusinessKnowledgeBase): BusinessKnowledgeBase {
  const safeCatalog = (kb?.catalog || []).slice(0, 100).map((item, idx) => ({
    id: sanitizeId(item.id || `cat-${idx}`, 'cat'),
    name: clampString(item.name, 160, 'Item'),
    category: clampString(item.category, 80, 'General'),
    priceOrRate: clampString(item.priceOrRate, 80, 'Ask staff'),
    details: clampString(item.details, 600, ''),
  }));

  const safeFaqs = (kb?.faqs || []).slice(0, 100).map((faq, idx) => ({
    id: sanitizeId(faq.id || `faq-${idx}`, 'faq'),
    question: clampString(faq.question, 300, 'Question'),
    answer: clampString(faq.answer, 1500, ''),
  }));

  const payload: BusinessKnowledgeBase = {
    summary: clampString(kb?.summary, 3000, ''),
    streetAddress: clampString(kb?.streetAddress, 300, ''),
    parkingAndTransit: clampString(kb?.parkingAndTransit, 2000, ''),
    amenitiesAndAccess: clampString(kb?.amenitiesAndAccess, 2000, ''),
    pricingAndPayment: clampString(kb?.pricingAndPayment, 2000, ''),
    catalog: safeCatalog,
    faqs: safeFaqs,
  };

  if (kb?.websiteUrl !== undefined) {
    payload.websiteUrl = clampString(kb.websiteUrl, 300, '');
  }
  if (kb?.supportEmail !== undefined) {
    payload.supportEmail = clampString(kb.supportEmail, 200, '');
  }
  if (kb?.teamAndDepartments !== undefined) {
    payload.teamAndDepartments = clampString(kb.teamAndDepartments, 2000, '');
  }
  if (kb?.additionalDetails !== undefined) {
    payload.additionalDetails = clampString(kb.additionalDetails, 12000, '');
  }

  return payload;
}

const VALID_INDUSTRIES: IndustryType[] = ['restaurant', 'hotel', 'company'];
const VALID_VOICES: VoiceName[] = ['Puck', 'Charon', 'Kore', 'Fenrir', 'Zephyr'];
const VALID_CHANNELS: InboundChannel[] = [
  'voice',
  'sms',
  'web',
  'whatsapp',
  'whatsapp_call',
];
const VALID_STATUSES: ConversationStatus[] = ['active', 'escalated', 'resolved'];

function buildBusinessDocFields(biz: BusinessProfile, ownerId: string) {
  const safeIndustry: IndustryType = VALID_INDUSTRIES.includes(biz.industry)
    ? biz.industry
    : 'company';
  const safeVoice: VoiceName = VALID_VOICES.includes(biz.voiceName)
    ? biz.voiceName
    : 'Kore';

  const safePrompts = (biz.samplePrompts || []).slice(0, 10).map((sp) => ({
    label: clampString(sp.label, 80, 'Sample prompt'),
    channel: VALID_CHANNELS.includes(sp.channel) ? sp.channel : 'voice',
    message: clampString(sp.message, 500, 'How can you help?'),
  }));

  return {
    id: sanitizeId(biz.id, 'biz'),
    ownerId: sanitizeId(ownerId, 'user'),
    name: clampString(biz.name, 160, 'Business'),
    industry: safeIndustry,
    location: clampString(biz.location, 160, 'United States'),
    phone: clampString(biz.phone, 40, '+1 (415) 555-0100'),
    timezone: clampString(biz.timezone, 64, 'America/Los_Angeles'),
    hoursSummary: clampString(biz.hoursSummary, 160, 'Daily · 09:00 – 18:00'),
    voiceName: safeVoice,
    greetingScript: clampString(
      biz.greetingScript,
      1500,
      'Thank you for calling. How can I help you today?'
    ),
    policies: clampString(
      biz.policies,
      4000,
      'Answer customer inquiries accurately and escalate complex requests to staff.'
    ),
    knowledgeBase: sanitizeKnowledgeBase(biz.knowledgeBase),
    samplePrompts: safePrompts,
  };
}

function sanitizeMessagesForFirestore(messages: MessageItem[]): Array<Record<string, unknown>> {
  return (messages || []).slice(-100).map((m, idx) => {
    const clean: Record<string, unknown> = {
      id: sanitizeId(m.id || `msg-${idx}`, 'msg'),
      sender:
        m.sender === 'customer' || m.sender === 'staff' || m.sender === 'ai_agent'
          ? m.sender
          : 'customer',
      text: clampString(m.text, 4000, ' '),
      timestamp: clampString(m.timestamp, 64, new Date().toISOString()),
    };
    if (Array.isArray(m.toolTraces) && m.toolTraces.length > 0) {
      clean.toolTraces = m.toolTraces.slice(0, 10).map((tr, tIdx) => ({
        id: sanitizeId(tr.id || `tr-${tIdx}`, 'tr'),
        toolName: clampString(tr.toolName, 80, 'tool'),
        summary: clampString(tr.summary, 400, ''),
        args: tr.args || {},
        result: tr.result || {},
        timestamp: clampString(tr.timestamp, 64, new Date().toISOString()),
      }));
    }
    return clean;
  });
}

function buildConversationDocFields(thread: ConversationThread, ownerId: string) {
  const safeChannel: InboundChannel = VALID_CHANNELS.includes(thread.channel)
    ? thread.channel
    : 'voice';
  const safeStatus: ConversationStatus = VALID_STATUSES.includes(thread.status)
    ? thread.status
    : 'active';

  const base: Record<string, unknown> = {
    id: sanitizeId(thread.id, 'conv'),
    ownerId: sanitizeId(ownerId, 'user'),
    businessId: sanitizeId(thread.businessId, 'biz'),
    channel: safeChannel,
    customerName: clampString(thread.customerName, 160, 'Inbound Caller'),
    customerContact: clampString(thread.customerContact, 160, 'Live Session'),
    status: safeStatus,
    aiPaused: Boolean(thread.aiPaused),
    messages: sanitizeMessagesForFirestore(thread.messages),
  };

  if (thread.escalationReason !== undefined && thread.escalationReason.trim()) {
    base.escalationReason = clampString(thread.escalationReason, 1000);
  }
  if (thread.topicSummary !== undefined && thread.topicSummary.trim()) {
    base.topicSummary = clampString(thread.topicSummary, 300);
  }

  return base;
}

export async function ensureUserProfile(user: User): Promise<void> {
  const uid = sanitizeId(user.uid, 'user');
  const userPath = `users/${uid}`;
  const privatePath = `users/${uid}/private/info`;

  try {
    const userRef = doc(db, 'users', uid);
    const snap = await getDoc(userRef);
    const displayName = clampString(
      user.displayName || user.email?.split('@')[0],
      120,
      'Deskline Operator'
    );
    const photoUrl = user.photoURL ? clampString(user.photoURL, 500) : undefined;

    if (!snap.exists()) {
      const profilePayload: Record<string, unknown> = {
        uid,
        displayName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (photoUrl) profilePayload.photoUrl = photoUrl;
      await setDoc(userRef, profilePayload);
    } else {
      const updatePayload: Record<string, unknown> = {
        displayName,
        updatedAt: serverTimestamp(),
      };
      if (photoUrl) updatePayload.photoUrl = photoUrl;
      await updateDoc(userRef, updatePayload);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userPath);
  }

  if (user.email) {
    try {
      const privateRef = doc(db, 'users', uid, 'private', 'info');
      const privateSnap = await getDoc(privateRef);
      const safeEmail = clampString(user.email, 254, '');
      if (!privateSnap.exists()) {
        await setDoc(privateRef, {
          uid,
          email: safeEmail,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(privateRef, {
          email: safeEmail,
          updatedAt: serverTimestamp(),
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, privatePath);
    }
  }
}

export async function seedWorkspaceIfEmpty(
  uid: string,
  seedSnapshot: WorkspaceSnapshot
): Promise<void> {
  const ownerId = sanitizeId(uid, 'user');
  const businessesPath = 'businesses';

  try {
    const existingSnap = await getDocs(
      query(collection(db, businessesPath), where('ownerId', '==', ownerId))
    );
    if (!existingSnap.empty) {
      return;
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, businessesPath);
  }

  // Write businesses first so Master Gate exists() succeeds for seeded conversations
  try {
    const bizBatch = writeBatch(db);
    for (const biz of seedSnapshot.businesses) {
      const docId = sanitizeId(`${biz.id}-${ownerId.slice(0, 6)}`, 'biz');
      const mappedBiz: BusinessProfile = { ...biz, id: docId };
      const ref = doc(db, 'businesses', docId);
      bizBatch.set(ref, {
        ...buildBusinessDocFields(mappedBiz, ownerId),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await bizBatch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, businessesPath);
  }

  // Write seeded conversations scoped under each new business
  try {
    const convBatch = writeBatch(db);
    for (const conv of seedSnapshot.conversations) {
      const mappedBizId = sanitizeId(
        `${conv.businessId}-${ownerId.slice(0, 6)}`,
        'biz'
      );
      const convId = sanitizeId(conv.id, 'conv');
      const convRef = doc(db, 'businesses', mappedBizId, 'conversations', convId);
      convBatch.set(
        convRef,
        {
          ...buildConversationDocFields(
            { ...conv, id: convId, businessId: mappedBizId },
            ownerId
          ),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }
      );
    }
    await convBatch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'businesses/*/conversations');
  }
}

export function subscribeUserBusinesses(
  uid: string,
  onData: (businesses: BusinessProfile[]) => void
): Unsubscribe {
  const ownerId = sanitizeId(uid, 'user');
  const path = 'businesses';
  const q = query(collection(db, path), where('ownerId', '==', ownerId));

  return onSnapshot(
    q,
    (snapshot) => {
      const list: BusinessProfile[] = snapshot.docs.map((d) => {
        const raw = d.data();
        return {
          id: d.id,
          name: String(raw.name || 'Business'),
          industry: (raw.industry as IndustryType) || 'company',
          location: String(raw.location || ''),
          phone: String(raw.phone || ''),
          timezone: String(raw.timezone || 'America/Los_Angeles'),
          hoursSummary: String(raw.hoursSummary || ''),
          voiceName: (raw.voiceName as VoiceName) || 'Kore',
          greetingScript: String(raw.greetingScript || ''),
          policies: String(raw.policies || ''),
          knowledgeBase: sanitizeKnowledgeBase(
            raw.knowledgeBase as BusinessKnowledgeBase
          ),
          samplePrompts: Array.isArray(raw.samplePrompts) ? raw.samplePrompts : [],
        };
      });
      onData(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export function subscribeBusinessConversations(
  uid: string,
  businessId: string,
  onData: (threads: ConversationThread[]) => void
): Unsubscribe {
  const ownerId = sanitizeId(uid, 'user');
  const safeBizId = sanitizeId(businessId, 'biz');
  const path = `businesses/${safeBizId}/conversations`;
  const q = query(collection(db, path), where('ownerId', '==', ownerId));

  return onSnapshot(
    q,
    (snapshot) => {
      const threads: ConversationThread[] = snapshot.docs.map((d) => {
        const raw = d.data();
        return {
          id: d.id,
          businessId: safeBizId,
          channel: (raw.channel as InboundChannel) || 'voice',
          customerName: String(raw.customerName || 'Inbound Caller'),
          customerContact: String(raw.customerContact || 'Live Session'),
          status: (raw.status as ConversationStatus) || 'active',
          aiPaused: Boolean(raw.aiPaused),
          escalationReason: raw.escalationReason
            ? String(raw.escalationReason)
            : undefined,
          topicSummary: raw.topicSummary ? String(raw.topicSummary) : undefined,
          updatedAt: timestampToIso(raw.updatedAt),
          messages: Array.isArray(raw.messages)
            ? (raw.messages as MessageItem[])
            : [],
        };
      });
      threads.sort(
        (a, b) =>
          new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
      );
      onData(threads);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function createBusinessInFirestore(
  uid: string,
  input: Omit<BusinessProfile, 'id'>
): Promise<BusinessProfile> {
  const ownerId = sanitizeId(uid, 'user');
  const newId = sanitizeId(
    `biz-${Math.random().toString(36).slice(2, 10)}`,
    'biz'
  );
  const path = `businesses/${newId}`;
  const fullBiz: BusinessProfile = { ...input, id: newId };
  const fields = buildBusinessDocFields(fullBiz, ownerId);

  try {
    await setDoc(doc(db, 'businesses', newId), {
      ...fields,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return fullBiz;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateBusinessInFirestore(
  uid: string,
  businessId: string,
  patch: Partial<BusinessProfile>,
  currentBusiness: BusinessProfile
): Promise<BusinessProfile> {
  const ownerId = sanitizeId(uid, 'user');
  const safeBizId = sanitizeId(businessId, 'biz');
  const path = `businesses/${safeBizId}`;
  const merged: BusinessProfile = {
    ...currentBusiness,
    ...patch,
    id: safeBizId,
  };
  const fields = buildBusinessDocFields(merged, ownerId);

  try {
    await updateDoc(doc(db, 'businesses', safeBizId), {
      name: fields.name,
      industry: fields.industry,
      location: fields.location,
      phone: fields.phone,
      timezone: fields.timezone,
      hoursSummary: fields.hoursSummary,
      voiceName: fields.voiceName,
      greetingScript: fields.greetingScript,
      policies: fields.policies,
      knowledgeBase: fields.knowledgeBase,
      samplePrompts: fields.samplePrompts,
      updatedAt: serverTimestamp(),
    });
    return merged;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function assignPhoneInFirestore(
  businessId: string,
  phone: string
): Promise<void> {
  const safeBizId = sanitizeId(businessId, 'biz');
  const path = `businesses/${safeBizId}`;
  try {
    await updateDoc(doc(db, 'businesses', safeBizId), {
      phone: clampString(phone, 40, '+1 (415) 555-0100'),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function saveThreadToFirestore(
  uid: string,
  thread: ConversationThread,
  isExistingInFirestore: boolean,
  existingStatus?: ConversationStatus
): Promise<void> {
  const ownerId = sanitizeId(uid, 'user');
  const safeBizId = sanitizeId(thread.businessId, 'biz');
  const safeThreadId = sanitizeId(thread.id, 'conv');
  const path = `businesses/${safeBizId}/conversations/${safeThreadId}`;
  const docRef = doc(db, 'businesses', safeBizId, 'conversations', safeThreadId);
  const fields = buildConversationDocFields(
    { ...thread, id: safeThreadId, businessId: safeBizId },
    ownerId
  );

  try {
    if (!isExistingInFirestore) {
      const existingDoc = await getDoc(docRef);
      if (!existingDoc.exists()) {
        await setDoc(docRef, {
          ...fields,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        return;
      }
      if (existingDoc.data()?.status === 'resolved') {
        return;
      }
    } else if (existingStatus === 'resolved') {
      return;
    }

    const updatePayload: Record<string, unknown> = {
      messages: fields.messages,
      status: fields.status,
      aiPaused: fields.aiPaused,
      customerName: fields.customerName,
      customerContact: fields.customerContact,
      updatedAt: serverTimestamp(),
    };
    if (fields.escalationReason !== undefined) {
      updatePayload.escalationReason = fields.escalationReason;
    }
    if (fields.topicSummary !== undefined) {
      updatePayload.topicSummary = fields.topicSummary;
    }

    await updateDoc(docRef, updatePayload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function toggleAiPauseInFirestore(
  businessId: string,
  threadId: string,
  aiPaused: boolean
): Promise<void> {
  const safeBizId = sanitizeId(businessId, 'biz');
  const safeThreadId = sanitizeId(threadId, 'conv');
  const path = `businesses/${safeBizId}/conversations/${safeThreadId}`;
  try {
    await updateDoc(
      doc(db, 'businesses', safeBizId, 'conversations', safeThreadId),
      {
        aiPaused: Boolean(aiPaused),
        updatedAt: serverTimestamp(),
      }
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function resolveThreadInFirestore(
  businessId: string,
  threadId: string
): Promise<void> {
  const safeBizId = sanitizeId(businessId, 'biz');
  const safeThreadId = sanitizeId(threadId, 'conv');
  const path = `businesses/${safeBizId}/conversations/${safeThreadId}`;
  try {
    await updateDoc(
      doc(db, 'businesses', safeBizId, 'conversations', safeThreadId),
      {
        status: 'resolved',
        updatedAt: serverTimestamp(),
      }
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}
