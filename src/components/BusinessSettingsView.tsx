import React, { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  MessageSquareText,
  PhoneCall,
  Plus,
  Send,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  BusinessKnowledgeBase,
  BusinessProfile,
  InboundChannel,
  KnowledgeCatalogItem,
  KnowledgeFaqItem,
  VoiceName,
} from '../types';

interface BusinessSettingsViewProps {
  business: BusinessProfile;
  onSaveBusiness: (patch: Partial<BusinessProfile>) => Promise<BusinessProfile>;
  onAssignBusinessNumber: (phoneNumber: string) => Promise<void>;
}

const VOICES: Array<{ id: VoiceName; label: string }> = [
  { id: 'Kore', label: 'Kore — Warm & Poised' },
  { id: 'Zephyr', label: 'Zephyr — Bright & Welcoming' },
  { id: 'Charon', label: 'Charon — Calm & Authoritative' },
  { id: 'Puck', label: 'Puck — Friendly & Crisp' },
  { id: 'Fenrir', label: 'Fenrir — Deep & Measured' },
];

export const BusinessSettingsView: React.FC<BusinessSettingsViewProps> = ({
  business,
  onSaveBusiness,
  onAssignBusinessNumber,
}) => {
  const [name, setName] = useState(business.name);
  const [location, setLocation] = useState(business.location);
  const [phone, setPhone] = useState(business.phone);
  const [hoursSummary, setHoursSummary] = useState(business.hoursSummary);
  const [voiceName, setVoiceName] = useState<VoiceName>(business.voiceName);
  const [greetingScript, setGreetingScript] = useState(business.greetingScript);
  const [policies, setPolicies] = useState(business.policies);

  // Knowledge base state
  const [kbSummary, setKbSummary] = useState(business.knowledgeBase?.summary || '');
  const [kbAddress, setKbAddress] = useState(
    business.knowledgeBase?.streetAddress || ''
  );
  const [kbParking, setKbParking] = useState(
    business.knowledgeBase?.parkingAndTransit || ''
  );
  const [kbAmenities, setKbAmenities] = useState(
    business.knowledgeBase?.amenitiesAndAccess || ''
  );
  const [kbPricing, setKbPricing] = useState(
    business.knowledgeBase?.pricingAndPayment || ''
  );
  const [kbWebsite, setKbWebsite] = useState(
    business.knowledgeBase?.websiteUrl || ''
  );
  const [kbEmail, setKbEmail] = useState(
    business.knowledgeBase?.supportEmail || ''
  );
  const [kbTeam, setKbTeam] = useState(
    business.knowledgeBase?.teamAndDepartments || ''
  );
  const [kbAdditional, setKbAdditional] = useState(
    business.knowledgeBase?.additionalDetails || ''
  );
  const [catalog, setCatalog] = useState<KnowledgeCatalogItem[]>(
    business.knowledgeBase?.catalog || []
  );
  const [faqs, setFaqs] = useState<KnowledgeFaqItem[]>(
    business.knowledgeBase?.faqs || []
  );

  // New catalog item inputs
  const [newCatName, setNewCatName] = useState('');
  const [newCatCategory, setNewCatCategory] = useState('');
  const [newCatPrice, setNewCatPrice] = useState('');
  const [newCatDetails, setNewCatDetails] = useState('');

  // New FAQ inputs
  const [newFaqQ, setNewFaqQ] = useState('');
  const [newFaqA, setNewFaqA] = useState('');

  // Raw knowledge importer
  const [rawImportText, setRawImportText] = useState('');
  const [importing, setImporting] = useState(false);
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Inline AI Knowledge Verifier
  const [testQuestion, setTestQuestion] = useState('');
  const [testChannel, setTestChannel] = useState<InboundChannel>('voice');
  const [testingKnowledge, setTestingKnowledge] = useState(false);
  const [testAnswer, setTestAnswer] = useState<string | null>(null);
  const [testError, setTestError] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    setName(business.name);
    setLocation(business.location);
    setPhone(business.phone);
    setHoursSummary(business.hoursSummary);
    setVoiceName(business.voiceName);
    setGreetingScript(business.greetingScript);
    setPolicies(business.policies);

    setKbSummary(business.knowledgeBase?.summary || '');
    setKbAddress(business.knowledgeBase?.streetAddress || '');
    setKbParking(business.knowledgeBase?.parkingAndTransit || '');
    setKbAmenities(business.knowledgeBase?.amenitiesAndAccess || '');
    setKbPricing(business.knowledgeBase?.pricingAndPayment || '');
    setKbWebsite(business.knowledgeBase?.websiteUrl || '');
    setKbEmail(business.knowledgeBase?.supportEmail || '');
    setKbTeam(business.knowledgeBase?.teamAndDepartments || '');
    setKbAdditional(business.knowledgeBase?.additionalDetails || '');
    setCatalog(business.knowledgeBase?.catalog || []);
    setFaqs(business.knowledgeBase?.faqs || []);
    setSavedNotice(false);
    setImportNotice(null);
    setTestAnswer(null);
    setTestError(null);
    setTestQuestion(business.samplePrompts?.[0]?.message || '');
  }, [business]);

  const handleAddCatalogItem = () => {
    if (!newCatName.trim()) return;
    setCatalog((prev) => [
      ...prev,
      {
        id: `cat-${Date.now()}`,
        name: newCatName.trim(),
        category: newCatCategory.trim() || 'General',
        priceOrRate: newCatPrice.trim() || 'Ask staff',
        details: newCatDetails.trim() || '',
      },
    ]);
    setNewCatName('');
    setNewCatCategory('');
    setNewCatPrice('');
    setNewCatDetails('');
  };

  const handleAddFaq = () => {
    if (!newFaqQ.trim() || !newFaqA.trim()) return;
    setFaqs((prev) => [
      ...prev,
      {
        id: `faq-${Date.now()}`,
        question: newFaqQ.trim(),
        answer: newFaqA.trim(),
      },
    ]);
    setNewFaqQ('');
    setNewFaqA('');
  };

  const handleExtractKnowledge = async () => {
    if (!rawImportText.trim()) return;
    setImporting(true);
    setImportNotice(null);
    try {
      const currentBusiness = await persistCurrentSettings();
      const resp = await fetch(
        `/api/businesses/${business.id}/extract-knowledge`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            rawText: rawImportText,
            business: currentBusiness,
          }),
        }
      );
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Knowledge extraction failed');
      }
      if (data.business?.knowledgeBase) {
        await onSaveBusiness({ knowledgeBase: data.business.knowledgeBase });
      }
      setRawImportText('');
      setImportNotice(
        `Added ${data.addedCatalogCount} catalog items and ${data.addedFaqCount} FAQs to ${business.name}.`
      );
    } catch (err) {
      setImportNotice((err as Error).message);
    } finally {
      setImporting(false);
    }
  };

  const buildKnowledgeBasePayload = (): BusinessKnowledgeBase => ({
    summary: kbSummary,
    streetAddress: kbAddress,
    parkingAndTransit: kbParking,
    amenitiesAndAccess: kbAmenities,
    pricingAndPayment: kbPricing,
    websiteUrl: kbWebsite,
    supportEmail: kbEmail,
    teamAndDepartments: kbTeam,
    additionalDetails: kbAdditional,
    catalog,
    faqs,
  });

  const persistCurrentSettings = async (): Promise<BusinessProfile> => {
    const knowledgeBase = buildKnowledgeBasePayload();
    const updated = await onSaveBusiness({
      name,
      location,
      phone,
      hoursSummary,
      voiceName,
      greetingScript,
      policies,
      knowledgeBase,
    });
    if (phone.trim() && phone.trim() !== business.phone) {
      await onAssignBusinessNumber(phone.trim()).catch(() => {});
    }
    return updated;
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedNotice(false);
    try {
      await persistCurrentSettings();
      setSavedNotice(true);
    } finally {
      setSaving(false);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const content = await file.text();
      setRawImportText((prev) =>
        prev.trim() ? `${prev.trim()}\n\n--- ${file.name} ---\n${content}` : content
      );
      setImportNotice(`Loaded "${file.name}". Click Extract & Add to import it.`);
    } catch {
      setImportNotice('Could not read the selected file.');
    } finally {
      e.target.value = '';
    }
  };

  const handleTestKnowledge = async () => {
    if (!testQuestion.trim()) return;
    setTestingKnowledge(true);
    setTestError(null);
    setTestAnswer(null);
    try {
      const latestBiz = await persistCurrentSettings();
      const resp = await fetch(`/api/businesses/${business.id}/test-knowledge`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: testQuestion.trim(),
          channel: testChannel,
          business: latestBiz,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Could not test AI answer');
      }
      setTestAnswer(data.answer);
    } catch (err) {
      setTestError((err as Error).message);
    } finally {
      setTestingKnowledge(false);
    }
  };

  const filledCoreFieldsCount = [
    kbSummary,
    kbAddress,
    kbParking,
    kbAmenities,
    kbPricing,
    kbWebsite,
    kbEmail,
    kbTeam,
    kbAdditional,
  ].filter((v) => v.trim().length > 0).length;

  return (
    <form onSubmit={handleSave} className="max-w-5xl space-y-6">
      {/* Unboxed Knowledge Coverage Summary Strip */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-neutral-300 pb-4">
        <div className="flex flex-wrap items-center gap-6 text-xs text-neutral-600">
          <div>
            <span className="font-semibold text-neutral-950 tabular-nums">
              {filledCoreFieldsCount}/9
            </span>{' '}
            profile sections completed
          </div>
          <div>
            <span className="font-semibold text-neutral-950 tabular-nums">
              {catalog.length}
            </span>{' '}
            {business.industry === 'restaurant'
              ? 'menu items'
              : business.industry === 'hotel'
              ? 'room & amenity rates'
              : 'services & fees'}
          </div>
          <div>
            <span className="font-semibold text-neutral-950 tabular-nums">
              {faqs.length}
            </span>{' '}
            FAQs indexed
          </div>
        </div>
        {savedNotice && (
          <span className="inline-flex items-center gap-1 text-xs font-semibold text-neutral-950 underline decoration-yellow-400 decoration-2 underline-offset-4 shrink-0">
            <Check className="w-3.5 h-3.5 text-amber-700" />
            All details saved &amp; active for calls and messages
          </span>
        )}
      </div>

      {/* Smart Knowledge Importer */}
      <div className="bg-white border border-neutral-300 rounded-xl overflow-hidden">
        <div className="px-6 py-4 bg-neutral-950 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-yellow-400 shrink-0" />
              <h2 className="text-base font-semibold text-white">
                Teach AI Everything About {business.name}
              </h2>
            </div>
            <p className="text-xs text-neutral-400 mt-1">
              Paste or upload your restaurant menu, hotel handbook, service fee sheet, team directory, or FAQs to populate structured details automatically.
            </p>
          </div>
          <div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".txt,.md,.csv,.json"
              onChange={handleFileUpload}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-neutral-100 bg-neutral-900 hover:bg-neutral-800 border border-neutral-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Upload className="w-3.5 h-3.5 text-yellow-400" />
              <span>Load Text / Menu File</span>
            </button>
          </div>
        </div>

        <div className="p-6 space-y-3">
          <textarea
            rows={4}
            value={rawImportText}
            onChange={(e) => setRawImportText(e.target.value)}
            placeholder="Paste menu items with prices, room tiers & check-in rules, service fees, support emails, staff extensions, or company FAQs..."
            className="w-full px-3 py-2 text-sm bg-neutral-50 border border-neutral-300 rounded-lg resize-y focus:outline-none focus:border-neutral-950 focus-visible:ring-2 focus-visible:ring-yellow-400"
          />

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs text-neutral-600">
              {importNotice && <span>{importNotice}</span>}
            </div>
            <button
              type="button"
              disabled={importing || !rawImportText.trim()}
              onClick={handleExtractKnowledge}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-yellow-400 bg-neutral-950 hover:bg-neutral-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 self-end"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>
                {importing
                  ? 'Extracting Knowledge...'
                  : 'Extract & Add to Knowledge Base'}
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* Business Knowledge Details */}
      <div className="bg-white border border-neutral-300 rounded-xl p-6 space-y-4">
        <div className="border-b border-neutral-200 pb-3">
          <h3 className="text-sm font-semibold text-neutral-950">
            Company / Venue Knowledge Profile
          </h3>
          <p className="text-xs text-neutral-500 mt-0.5">
            The AI agent reads these exact details before answering any phone call or message.
          </p>
        </div>

        <div>
          <label className="block text-xs font-medium text-neutral-700 mb-1">
            About &amp; Overview
          </label>
          <textarea
            rows={2}
            value={kbSummary}
            onChange={(e) => setKbSummary(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg resize-none focus:outline-none focus:border-neutral-950 focus-visible:ring-2 focus-visible:ring-yellow-400"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-neutral-700 mb-1">
              Street Address
            </label>
            <input
              type="text"
              value={kbAddress}
              onChange={(e) => setKbAddress(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:border-neutral-950 focus-visible:ring-2 focus-visible:ring-yellow-400"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-neutral-700 mb-1">
              Pricing &amp; Payment Terms
            </label>
            <input
              type="text"
              value={kbPricing}
              onChange={(e) => setKbPricing(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:border-neutral-950 focus-visible:ring-2 focus-visible:ring-yellow-400"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-neutral-700 mb-1">
              Parking, Valet &amp; Transit
            </label>
            <textarea
              rows={2}
              value={kbParking}
              onChange={(e) => setKbParking(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg resize-none focus:outline-none focus:border-neutral-950 focus-visible:ring-2 focus-visible:ring-yellow-400"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-neutral-700 mb-1">
              Amenities, Pets &amp; Accessibility
            </label>
            <textarea
              rows={2}
              value={kbAmenities}
              onChange={(e) => setKbAmenities(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg resize-none focus:outline-none focus:border-neutral-950 focus-visible:ring-2 focus-visible:ring-yellow-400"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-neutral-700 mb-1">
              Official Website
            </label>
            <input
              type="text"
              value={kbWebsite}
              onChange={(e) => setKbWebsite(e.target.value)}
              placeholder="https://www.example.com"
              className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:border-neutral-950 focus-visible:ring-2 focus-visible:ring-yellow-400"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-neutral-700 mb-1">
              Customer Support / Inquiry Email
            </label>
            <input
              type="email"
              value={kbEmail}
              onChange={(e) => setKbEmail(e.target.value)}
              placeholder="hello@example.com"
              className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:border-neutral-950 focus-visible:ring-2 focus-visible:ring-yellow-400"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-neutral-700 mb-1">
            Team Directory &amp; Department Contacts
          </label>
          <input
            type="text"
            value={kbTeam}
            onChange={(e) => setKbTeam(e.target.value)}
            placeholder="e.g. Front Desk (Ext 100), Events Manager Sarah (events@venue.com), Billing Desk..."
            className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:border-neutral-950 focus-visible:ring-2 focus-visible:ring-yellow-400"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-neutral-700 mb-1">
            Complete Business Handbook &amp; Additional Details
          </label>
          <textarea
            rows={4}
            value={kbAdditional}
            onChange={(e) => setKbAdditional(e.target.value)}
            placeholder="Add every operational detail the AI should know: dress codes, allergy kitchens, private group rules, shuttle pickups, seasonal closures, warranties, or client onboarding steps..."
            className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg resize-y focus:outline-none focus:border-neutral-950 focus-visible:ring-2 focus-visible:ring-yellow-400"
          />
        </div>
      </div>

      {/* Catalog / Menu / Services */}
      <div className="bg-white border border-neutral-300 rounded-xl p-6 space-y-4">
        <div className="border-b border-neutral-200 pb-3 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-neutral-950">
              {business.industry === 'restaurant'
                ? 'Menu Dishes & Prices'
                : business.industry === 'hotel'
                ? 'Rooms, Suites & Amenity Rates'
                : 'Services & Fee Schedule'}
            </h3>
            <p className="text-xs text-neutral-500 mt-0.5">
              {catalog.length} items loaded for instant customer answers.
            </p>
          </div>
        </div>

        <div className="divide-y divide-neutral-200 border border-neutral-300 rounded-lg">
          {catalog.length === 0 ? (
            <div className="p-4 text-xs text-neutral-500 text-center">
              No catalog items yet. Add one below or paste text in the importer above.
            </div>
          ) : (
            catalog.map((item) => (
              <div
                key={item.id}
                className="p-3 flex items-start justify-between gap-4 text-sm"
              >
                <div className="min-w-0">
                  <div className="font-medium text-neutral-950">
                    {item.name}{' '}
                    <span className="text-xs font-normal text-neutral-500">
                      · {item.category} ·{' '}
                      <span className="font-mono tabular-nums text-neutral-900 font-medium">
                        {item.priceOrRate}
                      </span>
                    </span>
                  </div>
                  {item.details && (
                    <p className="text-xs text-neutral-600 mt-0.5">{item.details}</p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setCatalog((prev) => prev.filter((c) => c.id !== item.id))
                  }
                  className="p-1 text-neutral-400 hover:text-red-600 shrink-0"
                  aria-label={`Remove ${item.name}`}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 pt-1">
          <input
            type="text"
            value={newCatName}
            onChange={(e) => setNewCatName(e.target.value)}
            placeholder="Item name"
            className="sm:col-span-3 px-2.5 py-1.5 text-xs border border-neutral-300 rounded-lg focus:outline-none focus:border-neutral-950"
          />
          <input
            type="text"
            value={newCatCategory}
            onChange={(e) => setNewCatCategory(e.target.value)}
            placeholder="Category"
            className="sm:col-span-2 px-2.5 py-1.5 text-xs border border-neutral-300 rounded-lg focus:outline-none focus:border-neutral-950"
          />
          <input
            type="text"
            value={newCatPrice}
            onChange={(e) => setNewCatPrice(e.target.value)}
            placeholder="Price / Rate"
            className="sm:col-span-2 px-2.5 py-1.5 text-xs border border-neutral-300 rounded-lg focus:outline-none focus:border-neutral-950"
          />
          <input
            type="text"
            value={newCatDetails}
            onChange={(e) => setNewCatDetails(e.target.value)}
            placeholder="Ingredients, specs, or details..."
            className="sm:col-span-4 px-2.5 py-1.5 text-xs border border-neutral-300 rounded-lg focus:outline-none focus:border-neutral-950"
          />
          <button
            type="button"
            onClick={handleAddCatalogItem}
            className="sm:col-span-1 inline-flex items-center justify-center p-1.5 bg-neutral-950 text-yellow-400 rounded-lg hover:bg-neutral-800 transition-colors"
            aria-label="Add catalog item"
          >
            <Plus className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* FAQs */}
      <div className="bg-white border border-neutral-300 rounded-xl p-6 space-y-4">
        <div className="border-b border-neutral-200 pb-3">
          <h3 className="text-sm font-semibold text-neutral-950">
            Frequently Asked Questions
          </h3>
          <p className="text-xs text-neutral-500 mt-0.5">
            Direct answers for common customer calls and messages.
          </p>
        </div>

        <div className="space-y-2.5">
          {faqs.map((faq) => (
            <div
              key={faq.id}
              className="p-3 bg-neutral-50 border border-neutral-200 rounded-lg flex items-start justify-between gap-3 text-xs"
            >
              <div>
                <div className="font-semibold text-neutral-950">{faq.question}</div>
                <div className="text-neutral-600 mt-0.5 leading-relaxed">
                  {faq.answer}
                </div>
              </div>
              <button
                type="button"
                onClick={() =>
                  setFaqs((prev) => prev.filter((item) => item.id !== faq.id))
                }
                className="p-1 text-neutral-400 hover:text-red-600 shrink-0"
                aria-label="Remove FAQ"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 pt-1">
          <input
            type="text"
            value={newFaqQ}
            onChange={(e) => setNewFaqQ(e.target.value)}
            placeholder="Customer question..."
            className="sm:col-span-5 px-2.5 py-1.5 text-xs border border-neutral-300 rounded-lg focus:outline-none focus:border-neutral-950"
          />
          <input
            type="text"
            value={newFaqA}
            onChange={(e) => setNewFaqA(e.target.value)}
            placeholder="Accurate answer..."
            className="sm:col-span-6 px-2.5 py-1.5 text-xs border border-neutral-300 rounded-lg focus:outline-none focus:border-neutral-950"
          />
          <button
            type="button"
            onClick={handleAddFaq}
            className="sm:col-span-1 inline-flex items-center justify-center p-1.5 bg-neutral-950 text-yellow-400 rounded-lg hover:bg-neutral-800 transition-colors"
            aria-label="Add FAQ"
          >
            <Plus className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* AI Voice Persona & Support Escalation Policies */}
      <div className="bg-white border border-neutral-300 rounded-xl p-6 space-y-5">
        <div className="border-b border-neutral-200 pb-3">
          <h3 className="text-sm font-semibold text-neutral-950">
            Phone Line, AI Voice Persona &amp; Support Rules
          </h3>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-medium text-neutral-700 mb-1">
              Business Name
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:border-neutral-950"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-neutral-700 mb-1">
              City / Market
            </label>
            <input
              type="text"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:border-neutral-950"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-neutral-700 mb-1">
              Inbound Phone Line
            </label>
            <input
              type="text"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-neutral-300 rounded-lg focus:outline-none focus:border-neutral-950"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-neutral-700 mb-1">
              Display Hours Summary
            </label>
            <input
              type="text"
              value={hoursSummary}
              onChange={(e) => setHoursSummary(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:border-neutral-950"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-neutral-700 mb-1">
              AI Phone Voice
            </label>
            <select
              value={voiceName}
              onChange={(e) => setVoiceName(e.target.value as VoiceName)}
              className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg bg-white focus:outline-none focus:border-neutral-950"
            >
              {VOICES.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-neutral-700 mb-1">
            AI Spoken Greeting Script
          </label>
          <textarea
            rows={2}
            value={greetingScript}
            onChange={(e) => setGreetingScript(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg resize-none focus:outline-none focus:border-neutral-950"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-neutral-700 mb-1">
            Support Policies &amp; Staff Escalation Guidelines
          </label>
          <textarea
            rows={3}
            value={policies}
            onChange={(e) => setPolicies(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg resize-none focus:outline-none focus:border-neutral-950"
          />
        </div>
      </div>

      {/* Inline AI Knowledge Verification */}
      <div className="bg-white border border-neutral-300 rounded-xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-neutral-200 pb-3">
          <div>
            <h3 className="text-sm font-semibold text-neutral-950">
              Verify What the AI Answers
            </h3>
            <p className="text-xs text-neutral-500 mt-0.5">
              Ask any customer question to check how your AI responds using your current business details (automatically saves edits first).
            </p>
          </div>
          <div className="inline-flex rounded-lg border border-neutral-300 p-0.5 bg-neutral-200/70 shrink-0 self-start">
            <button
              type="button"
              onClick={() => setTestChannel('voice')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-md transition-colors whitespace-nowrap shrink-0 ${
                testChannel === 'voice'
                  ? 'bg-neutral-950 text-yellow-400 font-semibold shadow-xs'
                  : 'text-neutral-700 hover:text-neutral-950 font-medium'
              }`}
            >
              <PhoneCall className="w-3 h-3" />
              <span>Phone Call</span>
            </button>
            <button
              type="button"
              onClick={() => setTestChannel('sms')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-md transition-colors whitespace-nowrap shrink-0 ${
                testChannel === 'sms'
                  ? 'bg-neutral-950 text-yellow-400 font-semibold shadow-xs'
                  : 'text-neutral-700 hover:text-neutral-950 font-medium'
              }`}
            >
              <MessageSquareText className="w-3 h-3" />
              <span>Message</span>
            </button>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            value={testQuestion}
            onChange={(e) => setTestQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleTestKnowledge();
              }
            }}
            placeholder="Ask a customer question, e.g. 'What vegan options do you have and is valet available?'"
            className="flex-1 px-3 py-2 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:border-neutral-950 focus-visible:ring-2 focus-visible:ring-yellow-400"
          />
          <button
            type="button"
            disabled={testingKnowledge || !testQuestion.trim()}
            onClick={handleTestKnowledge}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-neutral-950 bg-yellow-400 hover:bg-yellow-300 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Send className="w-3.5 h-3.5" />
            <span>{testingKnowledge ? 'Checking...' : 'Test AI Answer'}</span>
          </button>
        </div>

        {testError && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
            {testError}
          </div>
        )}

        {testAnswer && (
          <div className="p-4 bg-neutral-950 text-neutral-100 rounded-lg space-y-1">
            <div className="text-[11px] font-medium uppercase tracking-wider text-yellow-400">
              AI {testChannel === 'voice' ? 'Spoken Phone' : 'Text Message'} Response
            </div>
            <p className="text-sm text-neutral-100 leading-relaxed whitespace-pre-wrap">
              {testAnswer}
            </p>
          </div>
        )}
      </div>

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={saving}
          className="px-5 py-2.5 text-sm font-semibold text-neutral-950 bg-yellow-400 hover:bg-yellow-300 rounded-lg disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
        >
          {saving ? 'Saving Knowledge...' : 'Save Business Knowledge'}
        </button>
      </div>
    </form>
  );
};
