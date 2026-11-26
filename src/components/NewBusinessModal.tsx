import React, { useState } from 'react';
import { X } from 'lucide-react';
import type { BusinessProfile, IndustryType } from '../types';

interface NewBusinessModalProps {
  onClose: () => void;
  onCreateBusiness: (payload: Omit<BusinessProfile, 'id'>) => Promise<string>;
  onCreated: (newId: string) => Promise<void>;
}

const DEFAULTS_BY_INDUSTRY: Record<
  IndustryType,
  {
    hoursSummary: string;
    policies: string;
    promptLabel: string;
    promptMessage: string;
  }
> = {
  restaurant: {
    hoursSummary: 'Daily · 11:30 – 22:30',
    policies:
      'Answer menu, allergy, parking, and patio questions from our knowledge base. Escalate private event buyouts or urgent food allergen issues to our manager.',
    promptLabel: 'Ask menu & parking',
    promptMessage:
      'Hi! What vegetarian or gluten-free dishes do you recommend and is parking available nearby?',
  },
  hotel: {
    hoursSummary: '24/7 Front Desk · Check-in 15:00',
    policies:
      'Answer room rate, check-in/out, amenity, pet, and airport shuttle questions from our knowledge base. Escalate group requests or billing issues to the Duty Manager.',
    promptLabel: 'Ask amenities & check-in',
    promptMessage:
      'Hello, what time is check-in, do you allow pets, and is overnight parking available?',
  },
  company: {
    hoursSummary: 'Mon–Fri · 09:00 – 18:00',
    policies:
      'Answer service, fee, office location, and support questions accurately from our knowledge base. Escalate urgent executive or legal inquiries to staff.',
    promptLabel: 'Ask services & hours',
    promptMessage:
      'Hi, what services do you offer, what are your office hours, and how do visitors check in?',
  },
};

export const NewBusinessModal: React.FC<NewBusinessModalProps> = ({
  onClose,
  onCreateBusiness,
  onCreated,
}) => {
  const [name, setName] = useState('');
  const [industry, setIndustry] = useState<IndustryType>('restaurant');
  const [location, setLocation] = useState('');
  const [phone, setPhone] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Business name is required.');
      return;
    }
    setSubmitting(true);
    setError(null);
    const preset = DEFAULTS_BY_INDUSTRY[industry];
    const cleanName = name.trim();
    const cleanLocation = location.trim() || 'San Francisco, CA';

    const payload: Omit<BusinessProfile, 'id'> = {
      name: cleanName,
      industry,
      location: cleanLocation,
      phone: phone.trim() || '+1 (415) 555-0100',
      timezone: 'America/Los_Angeles',
      hoursSummary: preset.hoursSummary,
      voiceName: 'Kore',
      greetingScript: `Thank you for contacting ${cleanName}. I am your automated AI assistant and can answer any questions about our services, pricing, hours, or policies. How can I help you today?`,
      policies: preset.policies,
      knowledgeBase: {
        summary: `${cleanName} located in ${cleanLocation}.`,
        streetAddress: cleanLocation,
        parkingAndTransit: 'Street parking and nearby public transit available.',
        amenitiesAndAccess: 'Wheelchair accessible entrance.',
        pricingAndPayment: 'Major credit cards and digital payments accepted.',
        catalog: [],
        faqs: [],
      },
      samplePrompts: [
        {
          label: preset.promptLabel,
          channel: 'voice',
          message: preset.promptMessage,
        },
      ],
    };

    try {
      const newId = await onCreateBusiness(payload);
      await onCreated(newId);
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-biz-title"
        className="w-full max-w-md bg-white border border-neutral-300 rounded-xl shadow-xl overflow-hidden"
      >
        <div className="px-6 py-4 bg-neutral-950 border-b border-neutral-800 flex items-center justify-between">
          <h2 id="new-biz-title" className="text-base font-semibold text-white">
            Add Business Profile
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-neutral-400 hover:text-white rounded-md"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {error && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
              {error}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-neutral-700 mb-1">
              Business Name
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Harbor Bistro or Apex Support"
              className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:border-neutral-950"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-neutral-700 mb-1">
              Industry Type
            </label>
            <select
              value={industry}
              onChange={(e) => setIndustry(e.target.value as IndustryType)}
              className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg bg-white focus:outline-none focus:border-neutral-950"
            >
              <option value="restaurant">Restaurant / Dining</option>
              <option value="hotel">Hotel / Hospitality</option>
              <option value="company">Company / Office</option>
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-neutral-700 mb-1">
                City &amp; State
              </label>
              <input
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="Austin, TX"
                className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:border-neutral-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-neutral-700 mb-1">
                Phone Number
              </label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+1 (512) 555-0144"
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-neutral-300 rounded-lg focus:outline-none focus:border-neutral-950"
              />
            </div>
          </div>

          <div className="pt-3 flex items-center justify-end gap-3 border-t border-neutral-200">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-100 rounded-lg"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 text-sm font-semibold text-neutral-950 bg-yellow-400 hover:bg-yellow-300 rounded-lg disabled:opacity-50 transition-colors"
            >
              {submitting ? 'Creating...' : 'Create Business'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
