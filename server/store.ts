import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import type {
  BusinessKnowledgeBase,
  BusinessProfile,
  ConversationStatus,
  ConversationThread,
  InboundChannel,
  MessageItem,
  WorkspaceSnapshot,
} from '../src/types.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_PATH = path.join(DATA_DIR, 'deskline-db.json');

interface DatabaseState {
  businesses: BusinessProfile[];
  conversations: ConversationThread[];
}

export function getTodayDateString(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function createEmptyKnowledgeBase(
  name: string,
  location: string
): BusinessKnowledgeBase {
  return {
    summary: `${name} located in ${location}.`,
    streetAddress: location,
    parkingAndTransit: 'Street parking and nearby public transit available.',
    amenitiesAndAccess: 'Wheelchair accessible entrance and restrooms.',
    pricingAndPayment: 'All major credit cards and contactless payments accepted.',
    websiteUrl: '',
    supportEmail: '',
    teamAndDepartments: '',
    additionalDetails: '',
    catalog: [],
    faqs: [],
  };
}

function createSeedData(): DatabaseState {
  const businesses: BusinessProfile[] = [
    {
      id: 'biz-restaurant',
      name: 'Osteria Sorella',
      industry: 'restaurant',
      location: 'San Francisco, CA',
      phone: '+1 (415) 555-0194',
      timezone: 'America/Los_Angeles',
      hoursSummary: 'Daily · 12:00 – 22:30',
      voiceName: 'Kore',
      greetingScript:
        'Thank you for calling Osteria Sorella. I am your automated AI assistant. I can answer any questions about our menu, dietary options, pricing, parking, or private dining policies. How can I help you today?',
      policies:
        'Walk-in bar seating is open all evening. Dining room tables hold for 15 minutes. Corkage fee is $35 per 750ml bottle (limit 2 bottles). Celebration cake plating fee is $6 per guest. Urgent allergen checks or private buyout requests of 9+ guests should be escalated to our floor manager.',
      knowledgeBase: {
        summary:
          'Osteria Sorella is a seasonal Northern Italian restaurant in Jackson Square, San Francisco, led by Chef Marco Bellini, featuring handmade pasta, wood-fired seafood, and a 220-label Piedmontese wine cellar.',
        streetAddress: '448 Jackson Street, San Francisco, CA 94111',
        parkingAndTransit:
          'Evening valet is available after 17:30 for $18 flat rate right at 448 Jackson St. Embarcadero BART station is a 7-minute walk; street metered parking is free after 18:00.',
        amenitiesAndAccess:
          'Step-free main entrance, ADA restroom, heated covered Garden Patio (dogs welcome on the patio only), high chairs available, smart-casual dress code.',
        pricingAndPayment:
          'Average dinner check is $65–$95 per person. Chef Tasting Menu is $125/guest (+$75 optional wine pairing). Accepts Visa, Mastercard, Amex, and Apple Pay. 20% service charge applies to parties of 6 or more.',
        websiteUrl: 'https://osteriasorella.example.com',
        supportEmail: 'hello@osteriasorella.example.com',
        teamAndDepartments:
          'Executive Chef: Marco Bellini · General Manager: Sofia Conti · Sommelier & Private Dining: Luca Moretti',
        additionalDetails:
          'Walk-in bar seats 14 guests nightly on a first-come basis with full dinner menu available. Kitchen last call is 22:00 Sunday–Thursday and 22:30 Friday–Saturday. Homemade gluten-free rice pasta is prepared in dedicated cookware upon request.',
        catalog: [
          {
            id: 'cat-r1',
            name: 'Tajarin al Tartufo Bianco',
            category: 'Handmade Pasta',
            priceOrRate: '$36',
            details:
              '40-yolk tagliolini, cultured butter, shaved white truffle. Gluten-free rice pasta substitution available (+$4).',
          },
          {
            id: 'cat-r2',
            name: 'Braised Short Rib Agnolotti',
            category: 'Handmade Pasta',
            priceOrRate: '$32',
            details: 'Barolo jus, Parmigiano-Reggiano 36-month, rosemary oil.',
          },
          {
            id: 'cat-r3',
            name: 'Wood-Fired Branzino',
            category: 'Mains',
            priceOrRate: '$44',
            details:
              'Naturally gluten-free and dairy-free. Charred fennel, Meyer lemon, Castelvetrano olives.',
          },
          {
            id: 'cat-r4',
            name: 'Wild Mushroom Risotto (Vegan)',
            category: 'Mains',
            priceOrRate: '$29',
            details:
              'Acquerello carnaroli rice, chanterelles, crispy sage. 100% vegan and gluten-free.',
          },
          {
            id: 'cat-r5',
            name: "Chef's 5-Course Tasting Menu",
            category: 'Tasting Counter',
            priceOrRate: '$125 / guest',
            details:
              'Served at the Chef Counter with optional Piedmont wine pairing (+$75). Dietary adaptations available with 24h notice.',
          },
          {
            id: 'cat-r6',
            name: 'Tiramisu Classico',
            category: 'Dessert',
            priceOrRate: '$15',
            details:
              'Espresso-soaked savoiardi, mascarpone zabaglione, Valrhona cocoa. Nut-free.',
          },
        ],
        faqs: [
          {
            id: 'faq-r1',
            question: 'Do you have gluten-free or vegan dishes?',
            answer:
              'Yes. All risottos and the Wood-Fired Branzino are naturally gluten-free, and we offer gluten-free pasta substitution (+$4) for any pasta dish. Our Wild Mushroom Risotto and charred seasonal vegetables are 100% vegan.',
          },
          {
            id: 'faq-r2',
            question: 'Are dogs allowed on the patio?',
            answer:
              'Well-behaved dogs are welcome on our heated Garden Patio. Service animals are welcome throughout the restaurant.',
          },
          {
            id: 'faq-r3',
            question: 'What is your corkage and cake policy?',
            answer:
              'Corkage is $35 per 750ml bottle (maximum 2 bottles per table). Guests may bring a celebration cake for a $6 per person plating fee.',
          },
        ],
      },
      samplePrompts: [
        {
          label: 'Dietary options & parking',
          channel: 'voice',
          message:
            'Hi, do you have gluten-free or vegan pasta options tonight, and where can I park near your restaurant?',
        },
        {
          label: 'Wine corkage & dogs',
          channel: 'sms',
          message:
            'Quick question — can we bring our own wine bottle and sit on the patio with a small dog?',
        },
        {
          label: 'Private event inquiry',
          channel: 'web',
          message:
            'Hello! We are planning a private buyout for 18 guests next month. Can a manager reach out to discuss options?',
        },
      ],
    },
    {
      id: 'biz-hotel',
      name: 'The Meridian Hotel',
      industry: 'hotel',
      location: 'Chicago, IL',
      phone: '+1 (312) 555-0148',
      timezone: 'America/Chicago',
      hoursSummary: '24/7 Front Desk · Check-in 15:00',
      voiceName: 'Zephyr',
      greetingScript:
        'Good day, you have reached The Meridian Hotel automated concierge. I can answer questions about our rooms, nightly rates, valet parking, pet policies, and spa amenities. How may I assist you?',
      policies:
        'Standard check-in is 15:00 and check-out is 11:00. Early check-in from 12:00 is $50 subject to availability; late check-out until 14:00 is $65. Free cancellation up to 48 hours before arrival. Group inquiries for 4+ rooms or billing disputes escalate to our Duty Manager.',
      knowledgeBase: {
        summary:
          'The Meridian Hotel is a 94-key boutique luxury hotel in River North, Chicago, offering soundproof guest suites, a heated indoor mineral pool, 24-hour fitness studio, rooftop conservatory restaurant, and private chauffeur service.',
        streetAddress: '310 West Superior Street, Chicago, IL 60654',
        parkingAndTransit:
          '24-hour covered valet parking is $58/night with unlimited in-and-out privileges and EV Tesla/J1772 chargers. 25 minutes from O’Hare (ORD) and 20 minutes from Midway (MDW). Brown Line Chicago stop is 2 blocks east.',
        amenitiesAndAccess:
          'Complimentary high-speed gigabit Wi-Fi, heated mineral pool (06:00–22:00), 24/7 Peloton & Technogym studio, pet-friendly up to 45 lbs ($75 one-time cleaning fee), full ADA rooms with roll-in showers.',
        pricingAndPayment:
          'All rates exclude 17.4% Chicago occupancy tax. No resort fees. Requires major credit card at check-in with $150/night refundable incidental hold.',
        websiteUrl: 'https://themeridianhotel.example.com',
        supportEmail: 'concierge@themeridianhotel.example.com',
        teamAndDepartments:
          'Duty Manager: Clara Vance · Head Concierge: Henrik Lindqvist · Spa Director: Nora Kowalski · Group Sales: David Ortiz',
        additionalDetails:
          'Conservatory rooftop dining serves breakfast (06:30–10:30), afternoon tea (14:00–16:30), and dinner cocktails until midnight. Luggage storage is complimentary before check-in and after check-out. Rollaway beds ($40/night) and cribs (complimentary) available in Suites and Lofts.',
        catalog: [
          {
            id: 'cat-h1',
            name: 'Deluxe King Room',
            category: 'Guest Rooms',
            priceOrRate: '$285 / night',
            details:
              '380 sq ft, California King bed, rainfall marble shower, espresso bar, sleeps 2.',
          },
          {
            id: 'cat-h2',
            name: 'Garden Terrace Suite',
            category: 'Suites',
            priceOrRate: '$460 / night',
            details:
              '640 sq ft, private furnished terrace, separate living parlor, soaking tub + shower, sleeps up to 3.',
          },
          {
            id: 'cat-h3',
            name: 'Executive Corner Loft',
            category: 'Suites',
            priceOrRate: '$590 / night',
            details:
              '820 sq ft, floor-to-ceiling skyline views, ergonomic workstation, complimentary breakfast for 2.',
          },
          {
            id: 'cat-h4',
            name: 'Airport Sedan Transfer',
            category: 'Concierge',
            priceOrRate: '$95 each way',
            details:
              'Private Mercedes E-Class sedan with flight tracking from ORD or MDW.',
          },
          {
            id: 'cat-h5',
            name: 'Spa Deep-Tissue Session',
            category: 'Meridian Spa',
            priceOrRate: '$185 (60 min)',
            details:
              'Includes complimentary eucalyptus steam room and heated mineral pool day access.',
          },
        ],
        faqs: [
          {
            id: 'faq-h1',
            question: 'Is breakfast included?',
            answer:
              'Artisanal breakfast is served daily from 06:30 to 10:30 in the Conservatory ($28 per person). It is complimentary for Executive Corner Loft guests.',
          },
          {
            id: 'faq-h2',
            question: 'Are pets allowed?',
            answer:
              'Yes, dogs up to 45 lbs are welcome in all rooms and suites for a $75 flat stay fee, including plush bed and bowls.',
          },
          {
            id: 'faq-h3',
            question: 'Do you offer EV charging and valet?',
            answer:
              'Yes, overnight valet is $58/night with complimentary EV charging included on request.',
          },
        ],
      },
      samplePrompts: [
        {
          label: 'Rates, pets & EV parking',
          channel: 'voice',
          message:
            'Hi, how much is your Garden Terrace Suite per night, do you allow dogs, and do you have EV parking?',
        },
        {
          label: 'Early check-in & pool hours',
          channel: 'sms',
          message:
            'What time is check-in, how much is early check-in, and when does the indoor pool close?',
        },
        {
          label: 'Airport pickup details',
          channel: 'web',
          message:
            'How does your O’Hare airport sedan service work and how much does it cost each way?',
        },
      ],
    },
    {
      id: 'biz-company',
      name: 'Vanguard Advisory Group',
      industry: 'company',
      location: 'New York, NY',
      phone: '+1 (212) 555-0175',
      timezone: 'America/New_York',
      hoursSummary: 'Mon–Fri · 09:00 – 18:00',
      voiceName: 'Charon',
      greetingScript:
        'Thank you for calling Vanguard Advisory Group. I am your automated office assistant. I can answer questions about our advisory services, consultation fees, required documents, or office security and directions. How can I help you?',
      policies:
        'Office hours are Monday through Friday, 09:00 to 18:00 EST. All client documents are covered under mutual NDA prior to upload. Urgent regulatory audit notices, media inquiries, or active litigation matters must be escalated immediately to an on-call partner.',
      knowledgeBase: {
        summary:
          'Vanguard Advisory Group is a boutique corporate strategy, tax compliance, and M&A advisory firm in Midtown Manhattan serving growth-stage companies and family offices.',
        streetAddress: '550 Madison Avenue, Suite 2400, New York, NY 10022',
        parkingAndTransit:
          'Subway E/M at 5th Ave/53rd St (1 block) and 4/5/6 at 59th St. Visitor building security requires a government-issued photo ID at the 55th St lobby desk. Nearby garage at 55 E 55th St.',
        amenitiesAndAccess:
          'Wheelchair accessible elevators, private soundproof Boardroom A with 4K video conferencing, encrypted Zoom consultations available, bilingual support in English and Mandarin.',
        pricingAndPayment:
          'Initial 30-minute discovery fit calls are complimentary for qualified firms. Standard 60-minute Tax & Legal Compliance Review is $350 (credited toward engagement if retained). Accepts ACH, wire transfer, and corporate Amex/Visa.',
        websiteUrl: 'https://vanguardadvisory.example.com',
        supportEmail: 'desk@vanguardadvisory.example.com',
        teamAndDepartments:
          'Managing Partner (Strategy & M&A): Maya Lin · Tax & Compliance Partner: Arthur Pendelton, CPA · Client Onboarding Director: Priya Nair',
        additionalDetails:
          'Deliverables include an executive memo within 5 business days of review. Secure ShareFile upload link is issued after intake. Typical engagement onboarding takes 3–5 business days.',
        catalog: [
          {
            id: 'cat-c1',
            name: 'Executive Strategy Consultation',
            category: 'Advisory (Maya Lin, Partner)',
            priceOrRate: '$450 / 60 min',
            details:
              'M&A readiness, capital structure, and expansion planning. Available in-person or over encrypted Zoom.',
          },
          {
            id: 'cat-c2',
            name: 'Tax & Legal Compliance Review',
            category: 'Tax & Legal (Arthur Pendelton, CPA)',
            priceOrRate: '$350 / 60 min',
            details:
              'Multi-state nexus, corporate filings, and R&D credit review. Bring prior 2 years tax returns.',
          },
          {
            id: 'cat-c3',
            name: 'Client Onboarding Session',
            category: 'Onboarding (Priya Nair, Director)',
            priceOrRate: 'Included with retainer',
            details:
              '45-minute kickoff covering portal access, KYC verification, and reporting cadence.',
          },
        ],
        faqs: [
          {
            id: 'faq-c1',
            question: 'What documents should I bring to a Tax & Legal Review?',
            answer:
              'Please bring your prior 2 years of federal and state corporate tax returns, current cap table or entity formation documents, and any recent IRS or state notices.',
          },
          {
            id: 'faq-c2',
            question: 'Can consultations be held remotely over Zoom?',
            answer:
              'Yes, all strategy, tax, and onboarding sessions can be conducted either via encrypted Zoom link or in person at 550 Madison Ave.',
          },
          {
            id: 'faq-c3',
            question: 'Do I need an ID to visit the New York office?',
            answer:
              'Yes, 550 Madison Avenue building security requires a valid government-issued photo ID at the 55th St lobby desk.',
          },
        ],
      },
      samplePrompts: [
        {
          label: 'Fees & required documents',
          channel: 'voice',
          message:
            'Hi, how much is a Tax & Legal Compliance Review, what documents do I need to bring, and where is your office located?',
        },
        {
          label: 'Zoom & bilingual support',
          channel: 'sms',
          message:
            'Do you support remote Zoom sessions and do you have advisors who speak Mandarin?',
        },
        {
          label: 'Urgent regulatory notice',
          channel: 'web',
          message:
            'We just received an urgent state tax audit notice and need a partner to follow up with us today.',
        },
      ],
    },
  ];

  const conversations: ConversationThread[] = [
    {
      id: 'conv-101',
      businessId: 'biz-restaurant',
      channel: 'voice',
      customerName: 'Elena Rostova',
      customerContact: '+1 (415) 555-0161',
      status: 'resolved',
      aiPaused: false,
      topicSummary: 'Gluten-free pasta & evening valet inquiry',
      updatedAt: new Date(Date.now() - 42 * 60_000).toISOString(),
      messages: [
        {
          id: 'msg-1',
          sender: 'customer',
          text: 'Hi! Do you have gluten-free pasta tonight, and is there valet parking out front?',
          timestamp: new Date(Date.now() - 44 * 60_000).toISOString(),
        },
        {
          id: 'msg-2',
          sender: 'ai_agent',
          text: 'Yes, we offer gluten-free rice pasta as a $4 substitution on any pasta dish, and our Wild Mushroom Risotto and Wood-Fired Branzino are also naturally gluten-free. For parking, evening valet begins at 5:30 PM right outside 448 Jackson Street for an $18 flat rate.',
          timestamp: new Date(Date.now() - 42 * 60_000).toISOString(),
        },
      ],
    },
    {
      id: 'conv-102',
      businessId: 'biz-restaurant',
      channel: 'sms',
      customerName: 'Liam O’Connor',
      customerContact: '+1 (415) 555-0119',
      status: 'active',
      aiPaused: false,
      topicSummary: 'Corkage fee & Garden Patio dog policy',
      updatedAt: new Date(Date.now() - 95 * 60_000).toISOString(),
      messages: [
        {
          id: 'msg-10',
          sender: 'customer',
          text: 'Hey! What is your corkage fee if we bring a bottle of Barolo, and can our small dog sit with us?',
          timestamp: new Date(Date.now() - 96 * 60_000).toISOString(),
        },
        {
          id: 'msg-11',
          sender: 'ai_agent',
          text: 'Our corkage fee is $35 per 750ml bottle with a limit of 2 bottles per table. Well-behaved dogs are welcome on our heated, covered Garden Patio!',
          timestamp: new Date(Date.now() - 95 * 60_000).toISOString(),
        },
      ],
    },
    {
      id: 'conv-103',
      businessId: 'biz-restaurant',
      channel: 'web',
      customerName: 'Victor Chen',
      customerContact: 'victor.chen@pacificcap.com',
      status: 'escalated',
      aiPaused: true,
      escalationReason:
        'Full private buyout request for 24 guests requiring Wine Cellar custom menu pricing from manager.',
      topicSummary: 'Private event buyout inquiry (24 guests)',
      updatedAt: new Date(Date.now() - 18 * 60_000).toISOString(),
      messages: [
        {
          id: 'msg-15',
          sender: 'customer',
          text: 'Hello, we are hosting 24 executives next month and want to inquire about private dining buyout pricing and custom menus.',
          timestamp: new Date(Date.now() - 20 * 60_000).toISOString(),
        },
        {
          id: 'msg-16',
          sender: 'ai_agent',
          text: 'Thank you for reaching out, Victor. Because your event is for 24 guests and requires custom private buyout pricing, I have flagged this inquiry directly for our general manager to follow up with a bespoke proposal.',
          timestamp: new Date(Date.now() - 18 * 60_000).toISOString(),
          toolTraces: [
            {
              id: 'tr-16',
              toolName: 'escalate_to_staff',
              summary:
                'Escalated to staff: Private buyout inquiry for 24 guests requiring manager pricing.',
              args: {
                customerName: 'Victor Chen',
                customerContact: 'victor.chen@pacificcap.com',
                reason:
                  'Full private buyout request for 24 guests requiring Wine Cellar custom menu pricing from manager.',
              },
              result: { escalated: true, staffNotified: true },
              timestamp: new Date(Date.now() - 18 * 60_000).toISOString(),
            },
          ],
        },
      ],
    },
    {
      id: 'conv-201',
      businessId: 'biz-hotel',
      channel: 'voice',
      customerName: 'Marcus Cole',
      customerContact: '+1 (312) 555-0188',
      status: 'resolved',
      aiPaused: false,
      topicSummary: 'EV valet charging & O’Hare sedan fee',
      updatedAt: new Date(Date.now() - 140 * 60_000).toISOString(),
      messages: [
        {
          id: 'msg-20',
          sender: 'customer',
          text: 'Do you have Tesla chargers in your valet garage, and how much is your airport car from O’Hare?',
          timestamp: new Date(Date.now() - 142 * 60_000).toISOString(),
        },
        {
          id: 'msg-21',
          sender: 'ai_agent',
          text: 'Yes, our 24-hour covered valet is $58 per night and includes complimentary Tesla and J1772 EV charging on request. Our private Mercedes E-Class Airport Sedan Transfer from O’Hare with flight tracking is $95 each way.',
          timestamp: new Date(Date.now() - 140 * 60_000).toISOString(),
        },
      ],
    },
    {
      id: 'conv-301',
      businessId: 'biz-company',
      channel: 'web',
      customerName: 'Daniela Ortiz',
      customerContact: 'dortiz@northstar.co',
      status: 'active',
      aiPaused: false,
      topicSummary: 'Tax & Legal Compliance Review scope and fees',
      updatedAt: new Date(Date.now() - 65 * 60_000).toISOString(),
      messages: [
        {
          id: 'msg-30',
          sender: 'customer',
          text: 'How much is a Tax & Legal Compliance Review and can we hold it over Zoom?',
          timestamp: new Date(Date.now() - 66 * 60_000).toISOString(),
        },
        {
          id: 'msg-31',
          sender: 'ai_agent',
          text: 'Our 60-minute Tax & Legal Compliance Review with Arthur Pendelton, CPA is $350, and that fee is credited toward your engagement if you retain us. All sessions are available either via encrypted Zoom or in person at 550 Madison Avenue.',
          timestamp: new Date(Date.now() - 65 * 60_000).toISOString(),
        },
      ],
    },
  ];

  return { businesses, conversations };
}

function loadState(): DatabaseState {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (!fs.existsSync(DB_PATH)) {
      const seed = createSeedData();
      fs.writeFileSync(DB_PATH, JSON.stringify(seed, null, 2), 'utf-8');
      return seed;
    }
    const raw = fs.readFileSync(DB_PATH, 'utf-8');
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const rawBusinesses = Array.isArray(parsed.businesses)
      ? (parsed.businesses as Array<Record<string, unknown>>)
      : [];

    if (!rawBusinesses.length) {
      const seed = createSeedData();
      fs.writeFileSync(DB_PATH, JSON.stringify(seed, null, 2), 'utf-8');
      return seed;
    }

    const seed = createSeedData();
    let changed = 'bookings' in parsed;

    const businesses: BusinessProfile[] = rawBusinesses.map((rawBiz) => {
      const id = String(rawBiz.id || `biz-${crypto.randomUUID().slice(0, 8)}`);
      const name = String(rawBiz.name || 'Business');
      const location = String(rawBiz.location || 'San Francisco, CA');
      const seedMatch = seed.businesses.find((sb) => sb.id === id);

      if (
        'openHour' in rawBiz ||
        'services' in rawBiz ||
        'staffAndResources' in rawBiz ||
        'autoConfirm' in rawBiz
      ) {
        changed = true;
      }

      // Clean legacy booking language in seeded profiles while keeping user edits like custom phone numbers
      const rawGreeting = String(rawBiz.greetingScript || '');
      const hasLegacyGreeting =
        /reservations?|reserve|book a|schedule your|book or update/i.test(
          rawGreeting
        );
      const greetingScript =
        hasLegacyGreeting
          ? seedMatch?.greetingScript ||
            `Thank you for contacting ${name}. I am your AI assistant ready to answer your questions and assist you right away. How can I help?`
          : rawGreeting ||
            seedMatch?.greetingScript ||
            `Thank you for contacting ${name}. How can I help you today?`;

      if (greetingScript !== rawGreeting) changed = true;

      const rawPolicies = String(rawBiz.policies || '');
      const hasLegacyPolicies =
        seedMatch &&
        /reservations for up to|auto-confirm|bookable|rescheduling without fee/i.test(
          rawPolicies
        );
      const policies = hasLegacyPolicies
        ? seedMatch.policies
        : rawPolicies ||
          seedMatch?.policies ||
          'Answer customer inquiries accurately from the knowledge base and escalate complex requests to human staff.';
      if (policies !== rawPolicies) changed = true;

      const rawPrompts = Array.isArray(rawBiz.samplePrompts)
        ? (rawBiz.samplePrompts as BusinessProfile['samplePrompts'])
        : [];
      const hasLegacyBookingPrompts = rawPrompts.some((p) =>
        /book|reserve|schedule|reschedule/i.test(`${p.label} ${p.message}`)
      );

      if (hasLegacyBookingPrompts && seedMatch) {
        changed = true;
      }

      const existingKb = rawBiz.knowledgeBase as
        | BusinessKnowledgeBase
        | undefined;
      let knowledgeBase =
        existingKb ||
        seedMatch?.knowledgeBase ||
        createEmptyKnowledgeBase(name, location);

      if (existingKb && seedMatch && existingKb.additionalDetails === undefined) {
        knowledgeBase = {
          ...existingKb,
          websiteUrl: existingKb.websiteUrl ?? seedMatch.knowledgeBase.websiteUrl,
          supportEmail:
            existingKb.supportEmail ?? seedMatch.knowledgeBase.supportEmail,
          teamAndDepartments:
            existingKb.teamAndDepartments ??
            seedMatch.knowledgeBase.teamAndDepartments,
          additionalDetails:
            existingKb.additionalDetails ??
            seedMatch.knowledgeBase.additionalDetails,
        };
        changed = true;
      }

      return {
        id,
        name,
        industry: (rawBiz.industry as BusinessProfile['industry']) || 'company',
        location,
        phone: String(rawBiz.phone || '+1 (415) 555-0100'),
        timezone: String(rawBiz.timezone || 'America/Los_Angeles'),
        hoursSummary: String(rawBiz.hoursSummary || 'Daily · 09:00 – 18:00'),
        voiceName: (rawBiz.voiceName as BusinessProfile['voiceName']) || 'Kore',
        greetingScript,
        policies,
        knowledgeBase,
        samplePrompts:
          hasLegacyBookingPrompts && seedMatch
            ? seedMatch.samplePrompts
            : rawPrompts.length > 0
            ? rawPrompts
            : seedMatch?.samplePrompts || [],
      };
    });

    const rawConvs = Array.isArray(parsed.conversations)
      ? (parsed.conversations as Array<Record<string, unknown>>)
      : [];

    const hasLegacyBookingThreads =
      'bookings' in parsed ||
      rawConvs.some(
        (c) =>
          c.status === 'booked' ||
          'linkedBookingId' in c ||
          (Array.isArray(c.messages) &&
            c.messages.some(
              (m: Record<string, unknown>) =>
                Array.isArray(m.toolTraces) &&
                m.toolTraces.some(
                  (t: Record<string, unknown>) =>
                    t.toolName === 'create_booking' ||
                    t.toolName === 'check_availability'
                )
            ))
      );

    if (hasLegacyBookingThreads) {
      changed = true;
    }

    const conversations: ConversationThread[] = hasLegacyBookingThreads
      ? seed.conversations
      : rawConvs.map((rawConv) => {
          const legacyStatus = String(rawConv.status || 'active');
          const status: ConversationStatus =
            legacyStatus === 'escalated'
              ? 'escalated'
              : legacyStatus === 'resolved'
              ? 'resolved'
              : 'active';

          return {
            id: String(rawConv.id || `conv-${crypto.randomUUID().slice(0, 8)}`),
            businessId: String(rawConv.businessId || businesses[0].id),
            channel: (rawConv.channel as InboundChannel) || 'voice',
            customerName: String(rawConv.customerName || 'Inbound Caller'),
            customerContact: String(rawConv.customerContact || 'Live Session'),
            status,
            aiPaused: Boolean(rawConv.aiPaused),
            escalationReason: rawConv.escalationReason
              ? String(rawConv.escalationReason)
              : undefined,
            topicSummary: rawConv.topicSummary
              ? String(rawConv.topicSummary)
              : undefined,
            updatedAt: String(rawConv.updatedAt || new Date().toISOString()),
            messages: Array.isArray(rawConv.messages)
              ? (rawConv.messages as MessageItem[])
              : [],
          };
        });

    const cleanState: DatabaseState = { businesses, conversations };
    if (changed) {
      fs.writeFileSync(DB_PATH, JSON.stringify(cleanState, null, 2), 'utf-8');
    }
    return cleanState;
  } catch {
    return createSeedData();
  }
}

function saveState(state: DatabaseState): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  fs.writeFileSync(DB_PATH, JSON.stringify(state, null, 2), 'utf-8');
}

export function getSnapshot(): WorkspaceSnapshot {
  const state = loadState();
  return {
    ...state,
    todayDate: getTodayDateString(),
  };
}

export function getBusinessById(businessId: string): BusinessProfile | undefined {
  const state = loadState();
  return state.businesses.find((b) => b.id === businessId);
}

export function updateBusinessProfile(
  businessId: string,
  patch: Partial<BusinessProfile>
): BusinessProfile | null {
  const state = loadState();
  const idx = state.businesses.findIndex((b) => b.id === businessId);
  if (idx === -1) return null;
  state.businesses[idx] = {
    ...state.businesses[idx],
    ...patch,
    id: state.businesses[idx].id,
  };
  saveState(state);
  return state.businesses[idx];
}

export function createBusinessProfile(
  input: Omit<BusinessProfile, 'id'>
): BusinessProfile {
  const state = loadState();
  const newBiz: BusinessProfile = {
    ...input,
    knowledgeBase:
      input.knowledgeBase ||
      createEmptyKnowledgeBase(input.name, input.location),
    id: `biz-${crypto.randomUUID().slice(0, 8)}`,
  };
  state.businesses.push(newBiz);
  saveState(state);
  return newBiz;
}

export function getThreadById(threadId: string): ConversationThread | undefined {
  const state = loadState();
  return state.conversations.find((c) => c.id === threadId);
}

export function createOrGetThread(params: {
  threadId?: string;
  businessId: string;
  channel: InboundChannel;
  customerName?: string;
  customerContact?: string;
  idPrefix?: string;
}): ConversationThread {
  const state = loadState();
  if (params.threadId) {
    const existing = state.conversations.find((c) => c.id === params.threadId);
    if (existing) return existing;
  }

  const prefix = params.idPrefix || 'conv';
  const thread: ConversationThread = {
    id:
      params.threadId && /^[a-zA-Z0-9_-]{3,128}$/.test(params.threadId)
        ? params.threadId
        : `${prefix}-${crypto.randomUUID().slice(0, 8)}`,
    businessId: params.businessId,
    channel: params.channel,
    customerName: params.customerName?.trim() || 'Inbound Caller',
    customerContact: params.customerContact?.trim() || 'Live Session',
    status: 'active',
    aiPaused: false,
    updatedAt: new Date().toISOString(),
    messages: [],
  };

  state.conversations.unshift(thread);
  saveState(state);
  return thread;
}

export function hydrateWorkspaceBusinesses(businesses: BusinessProfile[]): void {
  if (!Array.isArray(businesses) || businesses.length === 0) return;
  const state = loadState();
  state.businesses = businesses;
  saveState(state);
}

export function upsertBusinessFromClient(business: BusinessProfile): BusinessProfile {
  const state = loadState();
  const idx = state.businesses.findIndex((b) => b.id === business.id);
  if (idx === -1) {
    state.businesses.push(business);
  } else {
    state.businesses[idx] = business;
  }
  saveState(state);
  return business;
}

export function upsertThreadFromClient(
  thread: ConversationThread
): ConversationThread {
  const state = loadState();
  const idx = state.conversations.findIndex((c) => c.id === thread.id);
  if (idx === -1) {
    state.conversations.unshift(thread);
  } else {
    state.conversations[idx] = thread;
  }
  saveState(state);
  return thread;
}

export function getInboundCapturedThreads(): ConversationThread[] {
  const state = loadState();
  return state.conversations.filter(
    (c) =>
      c.id.startsWith('conv-twilio-') ||
      c.id.startsWith('conv-mobile-') ||
      c.channel === 'whatsapp' ||
      c.channel === 'whatsapp_call'
  );
}

export function appendMessageToThread(
  threadId: string,
  message: MessageItem,
  updates?: {
    status?: ConversationStatus;
    escalationReason?: string;
    topicSummary?: string;
    customerName?: string;
    customerContact?: string;
    aiPaused?: boolean;
  }
): ConversationThread | null {
  const state = loadState();
  const thread = state.conversations.find((c) => c.id === threadId);
  if (!thread) return null;

  thread.messages.push(message);
  thread.updatedAt = new Date().toISOString();

  if (updates?.status) thread.status = updates.status;
  if (updates?.escalationReason !== undefined) {
    thread.escalationReason = updates.escalationReason;
  }
  if (updates?.topicSummary) {
    thread.topicSummary = updates.topicSummary;
  }
  if (updates?.customerName && thread.customerName === 'Inbound Caller') {
    thread.customerName = updates.customerName;
  }
  if (
    updates?.customerContact &&
    (thread.customerContact === 'Live Session' ||
      thread.customerContact === 'Direct Inbound Call' ||
      thread.customerContact === 'Mobile Browser Call')
  ) {
    thread.customerContact = updates.customerContact;
  }
  if (updates?.aiPaused !== undefined) {
    thread.aiPaused = updates.aiPaused;
  }

  state.conversations = [
    thread,
    ...state.conversations.filter((c) => c.id !== threadId),
  ];

  saveState(state);
  return thread;
}

export function updateThreadMeta(
  threadId: string,
  patch: Partial<
    Pick<
      ConversationThread,
      | 'aiPaused'
      | 'status'
      | 'escalationReason'
      | 'topicSummary'
      | 'customerName'
      | 'customerContact'
    >
  >
): ConversationThread | null {
  const state = loadState();
  const thread = state.conversations.find((c) => c.id === threadId);
  if (!thread) return null;
  Object.assign(thread, patch, { updatedAt: new Date().toISOString() });
  saveState(state);
  return thread;
}
