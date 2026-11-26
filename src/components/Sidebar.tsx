import React from 'react';
import {
  BookOpen,
  Building2,
  ChevronDown,
  Headphones,
  Hotel,
  LogOut,
  MessageSquare,
  PhoneCall,
  Plus,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import type { BusinessProfile, IndustryType } from '../types';

export type ActiveTab = 'inbox' | 'call' | 'settings';

interface SidebarProps {
  businesses: BusinessProfile[];
  activeBusiness: BusinessProfile;
  onSelectBusiness: (id: string) => void;
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  activeCount: number;
  escalatedCount: number;
  onOpenSimulator: () => void;
  onOpenNewBusiness: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  userEmail?: string | null;
  onSignOut?: () => void;
}

function IndustryIcon({ industry }: { industry: IndustryType }) {
  if (industry === 'restaurant') {
    return <UtensilsCrossed className="w-4 h-4 text-yellow-400 shrink-0" />;
  }
  if (industry === 'hotel') {
    return <Hotel className="w-4 h-4 text-yellow-400 shrink-0" />;
  }
  return <Building2 className="w-4 h-4 text-yellow-400 shrink-0" />;
}

function formatIndustry(industry: IndustryType): string {
  if (industry === 'restaurant') return 'Restaurant';
  if (industry === 'hotel') return 'Hotel';
  return 'Company';
}

export const Sidebar: React.FC<SidebarProps> = ({
  businesses,
  activeBusiness,
  onSelectBusiness,
  activeTab,
  onSelectTab,
  activeCount,
  escalatedCount,
  onOpenSimulator,
  onOpenNewBusiness,
  mobileOpen,
  onCloseMobile,
  userEmail,
  onSignOut,
}) => {
  const navItems: Array<{
    id: ActiveTab;
    label: string;
    icon: React.ReactNode;
    count?: number;
    alert?: boolean;
  }> = [
    {
      id: 'inbox',
      label: 'Calls & Messages',
      icon: <MessageSquare className="w-4 h-4 shrink-0" />,
      count:
        escalatedCount > 0
          ? escalatedCount
          : activeCount > 0
          ? activeCount
          : undefined,
      alert: escalatedCount > 0,
    },
    {
      id: 'call',
      label: 'AI Phone & Chat',
      icon: <PhoneCall className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'settings',
      label: 'Business Knowledge',
      icon: <BookOpen className="w-4 h-4 shrink-0" />,
    },
  ];

  const content = (
    <div className="flex flex-col h-full bg-neutral-950 border-r border-neutral-800 text-neutral-100 w-64">
      <div className="h-16 px-5 flex items-center justify-between border-b border-neutral-800 shrink-0">
        <span className="font-display text-lg font-bold tracking-tight text-yellow-400 whitespace-nowrap shrink-0">
          Deskline
        </span>
        <button
          type="button"
          onClick={onCloseMobile}
          className="lg:hidden p-1.5 text-neutral-400 hover:text-white rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-yellow-400"
          aria-label="Close navigation"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Business Workspace Switcher */}
      <div className="px-4 pt-5 pb-4 border-b border-neutral-800">
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs font-medium text-neutral-400">Business</span>
          <button
            type="button"
            onClick={onOpenNewBusiness}
            className="inline-flex items-center gap-1 text-xs font-medium text-yellow-400 hover:text-yellow-300 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-yellow-400 rounded"
          >
            <Plus className="w-3.5 h-3.5" />
            Add
          </button>
        </div>

        <div className="relative">
          <select
            aria-label="Select business workspace"
            value={activeBusiness.id}
            onChange={(e) => onSelectBusiness(e.target.value)}
            className="w-full appearance-none bg-neutral-900 border border-neutral-700 rounded-lg pl-3 pr-8 py-2 text-sm font-medium text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-yellow-400/40 focus:border-yellow-400 cursor-pointer"
          >
            {businesses.map((biz) => (
              <option key={biz.id} value={biz.id} className="bg-neutral-900 text-white">
                {biz.name}
              </option>
            ))}
          </select>
          <ChevronDown className="w-4 h-4 text-neutral-400 pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2" />
        </div>

        <div className="mt-2.5 flex items-center gap-2 text-xs text-neutral-400">
          <IndustryIcon industry={activeBusiness.industry} />
          <span className="truncate">
            {formatIndustry(activeBusiness.industry)} · {activeBusiness.location}
          </span>
        </div>
        <div className="mt-1 text-xs text-neutral-300 font-mono tabular-nums">
          {activeBusiness.phone}
        </div>
      </div>

      {/* Primary Navigation */}
      <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto" aria-label="Primary">
        {navItems.map((item) => {
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectTab(item.id);
                onCloseMobile();
              }}
              className={`w-full flex items-center justify-between px-3 py-2.5 text-sm rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-yellow-400 ${
                isActive
                  ? 'bg-yellow-400 text-neutral-950 font-semibold'
                  : 'text-neutral-300 hover:text-white hover:bg-neutral-900 font-medium'
              }`}
            >
              <span className="flex items-center gap-2.5">
                {item.icon}
                <span>{item.label}</span>
              </span>
              {item.count !== undefined && (
                <span
                  className={`text-xs font-mono tabular-nums ${
                    isActive
                      ? 'text-neutral-950 font-semibold'
                      : item.alert
                      ? 'text-red-400 font-semibold'
                      : 'text-yellow-400 font-semibold'
                  }`}
                >
                  {item.count}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Quick Test Trigger */}
      <div className="p-4 border-t border-neutral-800 space-y-2.5">
        <div className="text-xs text-neutral-400 leading-relaxed">
          Test how AI answers calls, SMS, and web messages for {activeBusiness.name}.
        </div>
        <button
          type="button"
          onClick={() => {
            onOpenSimulator();
            onCloseMobile();
          }}
          className="w-full flex items-center justify-center gap-2 px-3 py-2.5 bg-neutral-900 hover:bg-neutral-800 border border-neutral-700 text-yellow-400 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-yellow-400"
        >
          <Headphones className="w-4 h-4" />
          <span>Quick Test Agent</span>
        </button>

        {onSignOut && (
          <div className="pt-2 border-t border-neutral-800 flex items-center justify-between gap-2 text-xs">
            <span className="text-neutral-400 truncate" title={userEmail || ''}>
              {userEmail || 'Signed in'}
            </span>
            <button
              type="button"
              onClick={onSignOut}
              className="inline-flex items-center gap-1 text-neutral-400 hover:text-yellow-400 whitespace-nowrap shrink-0 transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign out</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block shrink-0">{content}</aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/60"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-10 h-full">{content}</div>
        </div>
      )}
    </>
  );
};
