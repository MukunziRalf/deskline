export type IndustryType = 'restaurant' | 'hotel' | 'company';

export type InboundChannel = 'voice' | 'sms' | 'web' | 'whatsapp' | 'whatsapp_call';

export type ConversationStatus = 'active' | 'escalated' | 'resolved';

export type VoiceName = 'Puck' | 'Charon' | 'Kore' | 'Fenrir' | 'Zephyr';

export interface SamplePrompt {
  label: string;
  channel: InboundChannel;
  message: string;
}

export interface KnowledgeCatalogItem {
  id: string;
  name: string;
  category: string;
  priceOrRate: string;
  details: string;
}

export interface KnowledgeFaqItem {
  id: string;
  question: string;
  answer: string;
}

export interface BusinessKnowledgeBase {
  summary: string;
  streetAddress: string;
  parkingAndTransit: string;
  amenitiesAndAccess: string;
  pricingAndPayment: string;
  websiteUrl?: string;
  supportEmail?: string;
  teamAndDepartments?: string;
  additionalDetails?: string;
  catalog: KnowledgeCatalogItem[];
  faqs: KnowledgeFaqItem[];
}

export interface BusinessProfile {
  id: string;
  name: string;
  industry: IndustryType;
  location: string;
  phone: string;
  timezone: string;
  hoursSummary: string;
  voiceName: VoiceName;
  greetingScript: string;
  policies: string;
  knowledgeBase: BusinessKnowledgeBase;
  samplePrompts: SamplePrompt[];
}

export interface AgentActionTrace {
  id: string;
  toolName: string;
  summary: string;
  args: Record<string, unknown>;
  result: Record<string, unknown>;
  timestamp: string;
}

export interface MessageItem {
  id: string;
  sender: 'customer' | 'ai_agent' | 'staff';
  text: string;
  timestamp: string;
  audioBase64?: string;
  toolTraces?: AgentActionTrace[];
}

export interface ConversationThread {
  id: string;
  businessId: string;
  channel: InboundChannel;
  customerName: string;
  customerContact: string;
  status: ConversationStatus;
  aiPaused: boolean;
  escalationReason?: string;
  topicSummary?: string;
  updatedAt: string;
  messages: MessageItem[];
}

export interface WorkspaceSnapshot {
  businesses: BusinessProfile[];
  conversations: ConversationThread[];
  todayDate: string;
}
