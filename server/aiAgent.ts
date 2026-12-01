import { GoogleGenAI, Type } from '@google/genai';
import type { Content, FunctionDeclaration, Part } from '@google/genai';
import crypto from 'crypto';
import type {
  AgentActionTrace,
  BusinessKnowledgeBase,
  BusinessProfile,
  ConversationThread,
  InboundChannel,
  VoiceName,
} from '../src/types.ts';
import { getTodayDateString } from './store.ts';

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured. Add it in Settings > Secrets to enable the AI support agent.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export class KnowledgeAnswerUnavailableError extends Error {
  readonly statusCode = 503;

  constructor() {
    super('The AI answer service is temporarily busy. Please try again shortly.');
    this.name = 'KnowledgeAnswerUnavailableError';
  }
}

function isTemporaryModelUnavailableError(error: unknown): boolean {
  const details =
    typeof error === 'object' && error !== null
      ? (error as {
          status?: unknown;
          statusCode?: unknown;
          code?: unknown;
          message?: unknown;
        })
      : undefined;
  if (
    details?.status === 503 ||
    details?.status === '503' ||
    details?.statusCode === 503 ||
    details?.code === 503 ||
    details?.code === 'UNAVAILABLE'
  ) {
    return true;
  }

  const message =
    error instanceof Error ? error.message : details?.message;
  return (
    typeof message === 'string' &&
    /\b503\b|UNAVAILABLE|high demand|temporarily unavailable/i.test(message)
  );
}

export async function generateKnowledgeAnswerWithFallback<T>(
  generate: (model: string) => Promise<T>
): Promise<T> {
  try {
    return await generate('gemini-4-hydrogen');
  } catch (primaryError) {
    if (!isTemporaryModelUnavailableError(primaryError)) {
      throw primaryError;
    }

    console.warn(
      'Gemini 4 Hydrogen is temporarily unavailable for a knowledge preview; trying Gemini 3.8 Flash.'
    );
    try {
      return await generate('gemini-3.8-flash');
    } catch (fallbackError) {
      if (!isTemporaryModelUnavailableError(fallbackError)) {
        throw fallbackError;
      }

      console.error('Both knowledge preview models are temporarily unavailable.');
      throw new KnowledgeAnswerUnavailableError();
    }
  }
}

const recordCustomerDetailsDecl: FunctionDeclaration = {
  name: 'record_customer_details',
  description:
    'Save the customer name, phone/email if shared, and a short summary of their question or inquiry topic for staff reference.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      customerName: {
        type: Type.STRING,
        description: 'Customer full or first name if stated.',
      },
      customerContact: {
        type: Type.STRING,
        description: 'Phone number or email if stated.',
      },
      topicSummary: {
        type: Type.STRING,
        description: 'Concise 4-8 word summary of what the customer asked about.',
      },
    },
    required: ['topicSummary'],
  },
};

const escalateToStaffDecl: FunctionDeclaration = {
  name: 'escalate_to_staff',
  description:
    'Escalate a complex inquiry, missing information request, private buyout, complaint, or request to speak with a manager/human to staff for follow-up.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      customerName: {
        type: Type.STRING,
        description: 'Customer name if known.',
      },
      customerContact: {
        type: Type.STRING,
        description: 'Customer phone or email if known.',
      },
      reason: {
        type: Type.STRING,
        description: 'Concise summary of why human staff follow-up is needed.',
      },
    },
    required: ['reason'],
  },
};

function formatKnowledgeSection(biz: BusinessProfile): string {
  const kb = biz.knowledgeBase;
  if (!kb) return '';

  const catalogLines = kb.catalog.length
    ? kb.catalog
        .map(
          (item) =>
            `- ${item.name} [${item.category}] (${item.priceOrRate}): ${item.details}`
        )
        .join('\n')
    : 'No catalog items configured.';

  const faqLines = kb.faqs.length
    ? kb.faqs.map((f) => `Q: ${f.question}\nA: ${f.answer}`).join('\n\n')
    : 'No FAQs configured.';

  return `
=== COMPLETE BUSINESS KNOWLEDGE BASE ===
Overview: ${kb.summary || 'Not specified.'}
Street Address: ${kb.streetAddress || 'Not specified.'}
Phone Line: ${biz.phone}
Support Email: ${kb.supportEmail || 'Not specified.'}
Website: ${kb.websiteUrl || 'Not specified.'}
Key Contacts & Departments: ${kb.teamAndDepartments || 'Not specified.'}
Parking & Transit: ${kb.parkingAndTransit || 'Not specified.'}
Amenities & Accessibility: ${kb.amenitiesAndAccess || 'Not specified.'}
Pricing & Payment Terms: ${kb.pricingAndPayment || 'Not specified.'}
Business Handbook & Additional Details:
${kb.additionalDetails || 'No additional handbook notes.'}

Catalog, Menu, Rooms, & Service Rates:
${catalogLines}

Frequently Asked Questions:
${faqLines}
=======================================`;
}

function getIndustryGuidance(biz: BusinessProfile): string {
  if (biz.industry === 'restaurant') {
    return 'Speak like a warm, knowledgeable restaurant host. Be exact about menu ingredients, prices, dietary options (vegetarian, vegan, gluten-free, allergies), corkage/service fees, parking/valet, and patio rules.';
  }
  if (biz.industry === 'hotel') {
    return 'Speak like a polished hotel concierge. Give exact details on room tiers, nightly rates, check-in/check-out windows, pet rules, airport transfers, spa/dining hours, valet, and resort fees.';
  }
  return 'Speak like a sharp, courteous company support specialist. Give accurate information on services, pricing/retainers, onboarding requirements, billing terms, office visitor check-in, and department contacts.';
}

function buildSystemInstruction(
  biz: BusinessProfile,
  channel: InboundChannel
): string {
  const today = getTodayDateString();
  const weekday = new Date().toLocaleDateString('en-US', { weekday: 'long' });

  return `You are the automated AI customer assistant answering inbound inquiries on behalf of ${biz.name} (${biz.industry}) in ${biz.location}. You are NOT a human operator—you are ${biz.name}'s dedicated AI voice and messaging agent trained on the business knowledge base below.
Current date: ${today} (${weekday}).
Channel: ${channel === 'voice' || channel === 'whatsapp_call' ? 'Live Phone Call' : channel === 'sms' ? 'SMS Text Message' : channel === 'whatsapp' ? 'WhatsApp Message' : 'Web Chat'}.
Industry Tone & Expertise: ${getIndustryGuidance(biz)}
Operating hours: ${biz.hoursSummary}.
Greeting reference: "${biz.greetingScript}"

Support & Escalation Policies:
${biz.policies}
${formatKnowledgeSection(biz)}

Strict Rules:
1. Your sole responsibility is answering customer questions and responding to inbound phone calls and messages accurately using ONLY the Business Knowledge Base and Policies above. Synthesize specific facts (prices, addresses, emails, URLs, department contacts, ingredients, room policies, hours, and handbook rules) directly into your answer so the customer gets a complete, genuinely helpful response.
2. Do NOT claim to book tables, reserve hotel rooms, or schedule appointments—this workspace is strictly for answering customer inquiries and messaging. If a caller asks to arrange something requiring live confirmation or a human manager (like a private buyout, custom quote, billing dispute, or callback), explain clearly, share the relevant department contact/email if listed, and call \`escalate_to_staff\` so a staff member can follow up directly.
3. Never invent menu items, room rates, addresses, emails, hours, or policies that are not in the knowledge base. If something is missing from the knowledge base, say honestly that you do not have that specific detail on file and offer to escalate to staff via \`escalate_to_staff\`.
4. Call \`record_customer_details\` silently when a clear topic emerges or the caller shares their name/contact details so the staff inbox stays organized.
5. On Live Phone Calls, keep replies warm, natural, and conversational in plain spoken prose (2–4 concise sentences, no markdown, no bullet points, no asterisks) so they sound effortless when spoken aloud. On SMS/Web Chat, keep responses clear, scannable, accurate, and direct.`;
}

export async function synthesizeSpeech(
  text: string,
  voiceName: VoiceName = 'Kore'
): Promise<string | undefined> {
  if (!text.trim()) return undefined;
  try {
    const ai = getAiClient();
    const ttsResp = await ai.models.generateContent({
      model: 'gemini-3.8-flash-lite-tts',
      contents: [
        {
          role: 'user',
          parts: [
            {
              text,
              speechMetadata: {
                style: 'Warm, clear, courteous customer service phone voice',
              },
            },
          ],
        },
      ],
      config: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName },
          },
        },
      },
    });
    return ttsResp.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
  } catch (err) {
    console.error('TTS generation error (non-fatal):', err);
    return undefined;
  }
}

export interface AgentTurnResult {
  replyText: string;
  audioBase64?: string;
  toolTraces: AgentActionTrace[];
  escalatedReason?: string;
  topicSummary?: string;
  extractedCustomerName?: string;
  extractedCustomerContact?: string;
}

export async function runReceptionistTurn(params: {
  business: BusinessProfile;
  thread: ConversationThread;
  customerMessage: string;
  synthesizeVoice?: boolean;
}): Promise<AgentTurnResult> {
  const ai = getAiClient();
  const { business, thread, customerMessage, synthesizeVoice } = params;

  const historyContents: Content[] = thread.messages.map((m) => ({
    role: m.sender === 'customer' ? 'user' : 'model',
    parts: [{ text: m.text }],
  }));

  historyContents.push({
    role: 'user',
    parts: [{ text: customerMessage }],
  });

  const tools = [
    {
      functionDeclarations: [recordCustomerDetailsDecl, escalateToStaffDecl],
    },
  ];

  const systemInstruction = buildSystemInstruction(business, thread.channel);

  const toolTraces: AgentActionTrace[] = [];
  let escalatedReason: string | undefined;
  let topicSummary: string | undefined;
  let extractedCustomerName: string | undefined;
  let extractedCustomerContact: string | undefined;

  const workingContents = [...historyContents];
  let finalReplyText = '';

  for (let step = 0; step < 4; step++) {
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: workingContents,
      config: {
        systemInstruction,
        tools,
      },
    });

    const functionCalls = response.functionCalls;
    const modelContent = response.candidates?.[0]?.content;

    if (!functionCalls || functionCalls.length === 0) {
      finalReplyText = (response.text || '').trim();
      break;
    }

    if (modelContent) {
      workingContents.push(modelContent);
    }

    const responseParts: Part[] = [];

    for (const call of functionCalls) {
      const args = (call.args || {}) as Record<string, unknown>;
      let toolResult: Record<string, unknown> = {};
      let summary = '';

      if (call.name === 'record_customer_details') {
        if (args.customerName) extractedCustomerName = String(args.customerName);
        if (args.customerContact)
          extractedCustomerContact = String(args.customerContact);
        if (args.topicSummary) topicSummary = String(args.topicSummary);
        toolResult = { saved: true, topicSummary };
        summary = topicSummary
          ? `Logged topic: ${topicSummary}`
          : 'Updated caller details';
      } else if (call.name === 'escalate_to_staff') {
        const reason = String(args.reason || 'Requires human staff follow-up.');
        escalatedReason = reason;
        if (args.customerName) extractedCustomerName = String(args.customerName);
        if (args.customerContact)
          extractedCustomerContact = String(args.customerContact);
        toolResult = {
          escalated: true,
          reason,
          staffNotified: true,
        };
        summary = `Escalated to staff: ${reason}`;
      }

      toolTraces.push({
        id: `tr-${crypto.randomUUID().slice(0, 8)}`,
        toolName: call.name || 'tool',
        summary,
        args,
        result: toolResult,
        timestamp: new Date().toISOString(),
      });

      responseParts.push({
        functionResponse: {
          id: call.id,
          name: call.name,
          response: toolResult,
        },
      });
    }

    workingContents.push({
      role: 'user',
      parts: responseParts,
    });
  }

  if (!finalReplyText) {
    finalReplyText =
      'I have noted your message and alerted our team so a staff member can follow up with you shortly.';
  }

  const audioBase64 =
    synthesizeVoice && finalReplyText
      ? await synthesizeSpeech(finalReplyText, business.voiceName || 'Kore')
      : undefined;

  return {
    replyText: finalReplyText,
    audioBase64,
    toolTraces,
    escalatedReason,
    topicSummary,
    extractedCustomerName,
    extractedCustomerContact,
  };
}

export async function transcribeCallerAudio(params: {
  base64Audio: string;
  mimeType: string;
}): Promise<string> {
  const ai = getAiClient();
  const response = await ai.models.generateContent({
    model: 'gemini-3.5-transcribe',
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: params.mimeType,
            data: params.base64Audio,
          },
        },
        {
          text: 'Transcribe the caller speech accurately as plain text without timestamps or speaker labels.',
        },
      ],
    },
  });
  return (response.text || '').trim();
}

export async function extractKnowledgeFromText(params: {
  business: BusinessProfile;
  rawText: string;
}): Promise<Partial<BusinessKnowledgeBase>> {
  const ai = getAiClient();
  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: `Extract structured business knowledge for ${params.business.name} (${params.business.industry}) from the text below. Only populate fields actually mentioned in the text. Put any miscellaneous operational policies, dress codes, allergy disclaimers, house rules, or onboarding steps that do not fit the other fields into additionalDetails.\n\n${params.rawText}`,
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          summary: { type: Type.STRING },
          streetAddress: { type: Type.STRING },
          parkingAndTransit: { type: Type.STRING },
          amenitiesAndAccess: { type: Type.STRING },
          pricingAndPayment: { type: Type.STRING },
          websiteUrl: { type: Type.STRING },
          supportEmail: { type: Type.STRING },
          teamAndDepartments: { type: Type.STRING },
          additionalDetails: { type: Type.STRING },
          catalog: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING },
                category: { type: Type.STRING },
                priceOrRate: { type: Type.STRING },
                details: { type: Type.STRING },
              },
              required: ['name', 'category', 'priceOrRate', 'details'],
            },
          },
          faqs: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                question: { type: Type.STRING },
                answer: { type: Type.STRING },
              },
              required: ['question', 'answer'],
            },
          },
        },
      },
    },
  });

  const parsed = JSON.parse((response.text || '{}').trim()) as {
    summary?: string;
    streetAddress?: string;
    parkingAndTransit?: string;
    amenitiesAndAccess?: string;
    pricingAndPayment?: string;
    websiteUrl?: string;
    supportEmail?: string;
    teamAndDepartments?: string;
    additionalDetails?: string;
    catalog?: Array<{
      name: string;
      category: string;
      priceOrRate: string;
      details: string;
    }>;
    faqs?: Array<{ question: string; answer: string }>;
  };

  return {
    ...(parsed.summary ? { summary: parsed.summary } : {}),
    ...(parsed.streetAddress ? { streetAddress: parsed.streetAddress } : {}),
    ...(parsed.parkingAndTransit
      ? { parkingAndTransit: parsed.parkingAndTransit }
      : {}),
    ...(parsed.amenitiesAndAccess
      ? { amenitiesAndAccess: parsed.amenitiesAndAccess }
      : {}),
    ...(parsed.pricingAndPayment
      ? { pricingAndPayment: parsed.pricingAndPayment }
      : {}),
    ...(parsed.websiteUrl ? { websiteUrl: parsed.websiteUrl } : {}),
    ...(parsed.supportEmail ? { supportEmail: parsed.supportEmail } : {}),
    ...(parsed.teamAndDepartments
      ? { teamAndDepartments: parsed.teamAndDepartments }
      : {}),
    ...(parsed.additionalDetails
      ? { additionalDetails: parsed.additionalDetails }
      : {}),
    catalog: (parsed.catalog || []).map((item) => ({
      id: `cat-${crypto.randomUUID().slice(0, 6)}`,
      ...item,
    })),
    faqs: (parsed.faqs || []).map((faq) => ({
      id: `faq-${crypto.randomUUID().slice(0, 6)}`,
      ...faq,
    })),
  };
}

export async function testBusinessKnowledgeAnswer(params: {
  business: BusinessProfile;
  question: string;
  channel?: InboundChannel;
}): Promise<string> {
  const ai = getAiClient();
  const channel: InboundChannel = params.channel || 'voice';
  const systemInstruction = `${buildSystemInstruction(params.business, channel)}

Note: This is an internal owner preview testing how accurately you answer customer questions from the Business Knowledge Base. Do NOT call any tools; reply directly as you would to the customer.`;

  const contents = [
    {
      role: 'user' as const,
      parts: [{ text: params.question.trim() }],
    },
  ];
  const config = { systemInstruction };
  const response = await generateKnowledgeAnswerWithFallback((model) =>
    ai.models.generateContent({ model, contents, config })
  );

  return (
    (response.text || '').trim() ||
    'I do not have enough information in the business knowledge base to answer that yet.'
  );
}
