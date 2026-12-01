/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { Headphones, Lock, Menu } from 'lucide-react';
import { auth, googleProvider } from './firebase';
import {
  assignPhoneInFirestore,
  createBusinessInFirestore,
  ensureUserProfile,
  resolveThreadInFirestore,
  saveThreadToFirestore,
  seedWorkspaceIfEmpty,
  subscribeBusinessConversations,
  subscribeUserBusinesses,
  toggleAiPauseInFirestore,
  updateBusinessInFirestore,
} from './services/firestoreWorkspace';
import type {
  BusinessProfile,
  ConversationThread,
  MessageItem,
  WorkspaceSnapshot,
} from './types';
import { Sidebar, type ActiveTab } from './components/Sidebar';
import { PhoneLineView } from './components/PhoneLineView';
import { InboxView } from './components/InboxView';
import { BusinessSettingsView } from './components/BusinessSettingsView';
import { AgentTestModal } from './components/AgentTestModal';
import { NewBusinessModal } from './components/NewBusinessModal';
import { MobileCallerPage } from './components/MobileCallerPage';

const TAB_LABELS: Record<ActiveTab, string> = {
  inbox: 'Calls & Messages',
  call: 'AI Phone & Chat',
  settings: 'Business Knowledge',
};

export default function App() {
  const initialParams = useMemo(() => {
    if (typeof window === 'undefined') {
      return { mobileMode: false, businessId: '' };
    }
    const qs = new URLSearchParams(window.location.search);
    return {
      mobileMode: qs.get('mode') === 'mobile-call',
      businessId: qs.get('businessId') || '',
    };
  }, []);

  // Firebase Auth readiness
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);

  // Cloud Firestore workspace state
  const [businesses, setBusinesses] = useState<BusinessProfile[]>([]);
  const [threadsByBusiness, setThreadsByBusiness] = useState<
    Record<string, ConversationThread[]>
  >({});
  const [workspaceReady, setWorkspaceReady] = useState(false);
  const [fatalError, setFatalError] = useState<Error | null>(null);

  // Mobile caller snapshot (unauthenticated QR flow)
  const [mobileCallerMode, setMobileCallerMode] = useState(
    initialParams.mobileMode
  );
  const [mobileSnapshot, setMobileSnapshot] = useState<WorkspaceSnapshot | null>(
    null
  );
  const [mobileLoading, setMobileLoading] = useState(initialParams.mobileMode);

  const [activeBusinessId, setActiveBusinessId] = useState<string>(
    initialParams.businessId
  );
  const [activeTab, setActiveTab] = useState<ActiveTab>('inbox');
  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [simulatorOpen, setSimulatorOpen] = useState(false);
  const [newBusinessOpen, setNewBusinessOpen] = useState(false);

  // Session audio cache (keeps WAV blobs playable without exceeding Firestore 1MB doc limit)
  const audioCacheRef = useRef<Record<string, string>>({});

  if (fatalError) {
    throw fatalError;
  }

  // Mobile QR dialer mode uses public Express endpoints directly
  useEffect(() => {
    if (!mobileCallerMode) return;
    setMobileLoading(true);
    fetch('/api/workspace')
      .then((r) => r.json())
      .then((data: WorkspaceSnapshot) => {
        setMobileSnapshot(data);
        setActiveBusinessId((prev) =>
          data.businesses.some((b) => b.id === prev)
            ? prev
            : data.businesses[0]?.id || ''
        );
      })
      .catch(() => {})
      .finally(() => setMobileLoading(false));
  }, [mobileCallerMode]);

  // Listen to Firebase Auth state
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (!nextUser) {
        setBusinesses([]);
        setThreadsByBusiness({});
        setWorkspaceReady(false);
      }
    });
    return () => unsub();
  }, []);

  // Bootstrap operator profile, seed initial workspaces if empty, and attach Firestore businesses listener
  useEffect(() => {
    if (mobileCallerMode || !authReady || !user) return;

    let cancelled = false;
    let unsubBusinesses: (() => void) | null = null;

    (async () => {
      try {
        await ensureUserProfile(user);
        const seedResp = await fetch('/api/workspace');
        if (seedResp.ok) {
          const seedSnapshot = (await seedResp.json()) as WorkspaceSnapshot;
          await seedWorkspaceIfEmpty(user.uid, seedSnapshot);
        }
        if (cancelled) return;

        unsubBusinesses = subscribeUserBusinesses(user.uid, (list) => {
          setBusinesses(list);
          setWorkspaceReady(true);
          setActiveBusinessId((prev) =>
            list.some((b) => b.id === prev) ? prev : list[0]?.id || ''
          );
          if (list.length > 0) {
            fetch('/api/workspace/hydrate', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ businesses: list }),
            }).catch(() => {});
          }
        });
      } catch (err) {
        if (!cancelled) {
          setFatalError(err instanceof Error ? err : new Error(String(err)));
        }
      }
    })();

    return () => {
      cancelled = true;
      if (unsubBusinesses) unsubBusinesses();
    };
  }, [authReady, user, mobileCallerMode]);

  // Subscribe to conversations subcollection per owned business
  const businessIdsKey = useMemo(
    () => businesses.map((b) => b.id).sort().join(','),
    [businesses]
  );

  useEffect(() => {
    if (mobileCallerMode || !authReady || !user || businesses.length === 0) {
      return;
    }

    const unsubs = businesses.map((biz) =>
      subscribeBusinessConversations(user.uid, biz.id, (threads) => {
        setThreadsByBusiness((prev) => ({
          ...prev,
          [biz.id]: threads.map((t) => ({
            ...t,
            messages: t.messages.map((m) =>
              audioCacheRef.current[m.id]
                ? { ...m, audioBase64: audioCacheRef.current[m.id] }
                : m
            ),
          })),
        }));
      })
    );

    return () => {
      unsubs.forEach((fn) => fn());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authReady, user, businessIdsKey, mobileCallerMode]);

  const conversations = useMemo(() => {
    const merged: ConversationThread[] = [];
    for (const list of Object.values(threadsByBusiness)) {
      merged.push(...list);
    }
    merged.sort(
      (a, b) =>
        new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    );
    return merged;
  }, [threadsByBusiness]);

  // Sync any real inbound Twilio PSTN or Mobile QR threads captured on Express into Firestore
  const syncInboundServerThreads = useCallback(async () => {
    if (!user || businesses.length === 0) return;
    try {
      const resp = await fetch('/api/telephony/inbound-threads');
      if (!resp.ok) return;
      const data = (await resp.json()) as { threads?: ConversationThread[] };
      const inbound = data.threads || [];
      for (const srvThread of inbound) {
        const targetBiz =
          businesses.find((b) => b.id === srvThread.businessId) ||
          businesses[0];
        if (!targetBiz) continue;

        const existingList = threadsByBusiness[targetBiz.id] || [];
        const localMatch = existingList.find((t) => t.id === srvThread.id);
        if (localMatch?.status === 'resolved') continue;

        if (
          !localMatch ||
          srvThread.messages.length > localMatch.messages.length
        ) {
          await saveThreadToFirestore(
            user.uid,
            { ...srvThread, businessId: targetBiz.id },
            Boolean(localMatch),
            localMatch?.status
          );
        }
      }
    } catch {
      // Non-fatal background sync
    }
  }, [user, businesses, threadsByBusiness]);

  useEffect(() => {
    if (mobileCallerMode || !user || businesses.length === 0) return;
    syncInboundServerThreads();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        syncInboundServerThreads();
      }
    }, 6000);
    return () => window.clearInterval(timer);
  }, [mobileCallerMode, user, businesses.length, syncInboundServerThreads]);

  const activeBusiness = useMemo(() => {
    if (mobileCallerMode && mobileSnapshot) {
      return (
        mobileSnapshot.businesses.find((b) => b.id === activeBusinessId) ||
        mobileSnapshot.businesses[0] ||
        null
      );
    }
    return (
      businesses.find((b) => b.id === activeBusinessId) ||
      businesses[0] ||
      null
    );
  }, [mobileCallerMode, mobileSnapshot, businesses, activeBusinessId]);

  const activeCount = useMemo(() => {
    if (!activeBusiness) return 0;
    return conversations.filter(
      (c) => c.businessId === activeBusiness.id && c.status === 'active'
    ).length;
  }, [conversations, activeBusiness]);

  const escalatedCount = useMemo(() => {
    if (!activeBusiness) return 0;
    return conversations.filter(
      (c) => c.businessId === activeBusiness.id && c.status === 'escalated'
    ).length;
  }, [conversations, activeBusiness]);

  const handleGoogleSignIn = async () => {
    setSigningIn(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setAuthError((err as Error).message || 'Could not complete Google Sign-In.');
    } finally {
      setSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
  };

  const handlePersistThread = useCallback(
    async (thread: ConversationThread) => {
      if (!user) return;
      for (const msg of thread.messages) {
        if (msg.audioBase64) {
          audioCacheRef.current[msg.id] = msg.audioBase64;
        }
      }
      const existingList = threadsByBusiness[thread.businessId] || [];
      const localMatch = existingList.find((t) => t.id === thread.id);
      await saveThreadToFirestore(
        user.uid,
        thread,
        Boolean(localMatch),
        localMatch?.status
      );
    },
    [user, threadsByBusiness]
  );

  const handleCreateBusiness = useCallback(
    async (payload: Omit<BusinessProfile, 'id'>): Promise<string> => {
      if (!user) throw new Error('Sign in required.');
      const created = await createBusinessInFirestore(user.uid, payload);
      return created.id;
    },
    [user]
  );

  const handleSaveActiveBusiness = useCallback(
    async (patch: Partial<BusinessProfile>): Promise<BusinessProfile> => {
      if (!user || !activeBusiness) {
        throw new Error('No active workspace loaded.');
      }
      const updated = await updateBusinessInFirestore(
        user.uid,
        activeBusiness.id,
        patch,
        activeBusiness
      );
      return updated;
    },
    [user, activeBusiness]
  );

  const handleAssignBusinessNumber = useCallback(
    async (phoneNumber: string): Promise<{ syncMessage: string }> => {
      if (!activeBusiness) throw new Error('No active workspace.');
      const resp = await fetch('/api/telephony/assign-number', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          businessId: activeBusiness.id,
          phoneNumber,
          syncTwilioWebhook: true,
          business: activeBusiness,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Failed to save business phone number.');
      }
      const normalizedPhone = data.business?.phone || phoneNumber;
      await assignPhoneInFirestore(activeBusiness.id, normalizedPhone);
      return {
        syncMessage: data.syncMessage || 'Business phone number saved.',
      };
    },
    [activeBusiness]
  );

  const handleToggleAiPause = useCallback(
    async (thread: ConversationThread) => {
      if (thread.status === 'resolved') return;
      await toggleAiPauseInFirestore(
        thread.businessId,
        thread.id,
        !thread.aiPaused
      );
    },
    []
  );

  const handleResolveThread = useCallback(async (thread: ConversationThread) => {
    if (thread.status === 'resolved') return;
    await resolveThreadInFirestore(thread.businessId, thread.id);
  }, []);

  const handleSendStaffReply = useCallback(
    async (thread: ConversationThread, text: string) => {
      if (!user || thread.status === 'resolved') return;
      if (thread.channel === 'whatsapp') {
        const token = await user.getIdToken();
        const response = await fetch('/api/whatsapp/reply', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            businessId: thread.businessId,
            threadId: thread.id,
            text: text.trim(),
            thread,
          }),
        });
        const data = await response.json();
        if (!response.ok) {
          throw new Error(data.error || 'Could not send WhatsApp reply.');
        }
        await saveThreadToFirestore(
          user.uid,
          data.thread as ConversationThread,
          true,
          thread.status
        );
        return;
      }
      const staffMsg: MessageItem = {
        id: `msg-${Math.random().toString(36).slice(2, 10)}`,
        sender: 'staff',
        text: text.trim(),
        timestamp: new Date().toISOString(),
      };
      const updatedThread: ConversationThread = {
        ...thread,
        aiPaused: true,
        updatedAt: new Date().toISOString(),
        messages: [...thread.messages, staffMsg],
      };
      await saveThreadToFirestore(
        user.uid,
        updatedThread,
        true,
        thread.status
      );
    },
    [user]
  );

  const handleStartWhatsAppCall = useCallback(
    async (thread: ConversationThread): Promise<string> => {
      if (!user) throw new Error('Sign in is required to start a WhatsApp call.');
      const token = await user.getIdToken();
      const response = await fetch('/api/whatsapp/calls/outbound', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          businessId: thread.businessId,
          threadId: thread.id,
          thread,
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'Could not start WhatsApp call.');
      }
      await saveThreadToFirestore(
        user.uid,
        data.thread as ConversationThread,
        false
      );
      return (data.thread as ConversationThread).id;
    },
    [user]
  );

  if (mobileCallerMode) {
    if (mobileLoading || !mobileSnapshot || !activeBusiness) {
      return (
        <div className="min-h-screen bg-neutral-100 flex items-center justify-center p-6">
          <div className="w-full max-w-sm h-64 bg-white border border-neutral-300 rounded-xl animate-pulse" />
        </div>
      );
    }
    return (
      <MobileCallerPage
        business={activeBusiness}
        businesses={mobileSnapshot.businesses}
        onSelectBusiness={setActiveBusinessId}
        onExitMobileMode={() => {
          setMobileCallerMode(false);
          if (typeof window !== 'undefined') {
            window.history.replaceState({}, '', '/');
          }
        }}
      />
    );
  }

  if (!authReady) {
    return (
      <div className="min-h-screen bg-neutral-100 flex items-center justify-center p-6">
        <div className="w-full max-w-4xl space-y-4">
          <div className="h-10 bg-neutral-200 rounded-lg animate-pulse w-64" />
          <div className="h-28 bg-white border border-neutral-300 rounded-xl animate-pulse" />
          <div className="h-80 bg-white border border-neutral-300 rounded-xl animate-pulse" />
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-neutral-100 flex items-center justify-center p-6">
        <div className="w-full max-w-md bg-white border border-neutral-300 rounded-2xl overflow-hidden shadow-lg">
          <div className="px-7 py-6 bg-neutral-950 border-b border-neutral-800 space-y-2">
            <div className="font-display text-2xl font-bold tracking-tight text-yellow-400">
              Deskline
            </div>
            <h1 className="text-base font-semibold text-white">
              Sign in to manage your AI answering desk
            </h1>
            <p className="text-xs text-neutral-400 leading-relaxed">
              Your business profiles, knowledge base, assigned phone lines, and call &amp; SMS logs are stored persistently in Cloud Firestore.
            </p>
          </div>

          <div className="p-7 space-y-4">
            {authError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
                {authError}
              </div>
            )}

            <button
              type="button"
              disabled={signingIn}
              onClick={handleGoogleSignIn}
              className="w-full inline-flex items-center justify-center gap-2.5 px-5 py-3 text-sm font-semibold text-neutral-950 bg-yellow-400 hover:bg-yellow-300 disabled:opacity-60 rounded-xl transition-colors"
            >
              <Lock className="w-4 h-4" />
              <span>{signingIn ? 'Signing in...' : 'Sign in with Google'}</span>
            </button>

            <p className="text-[11px] text-neutral-500 text-center leading-relaxed">
              Protected by verified Google account authentication and strict workspace access rules.
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (!workspaceReady || !activeBusiness) {
    return (
      <div className="min-h-screen bg-neutral-100 flex items-center justify-center p-6">
        <div className="w-full max-w-4xl space-y-4">
          <div className="h-10 bg-neutral-200 rounded-lg animate-pulse w-64" />
          <div className="h-28 bg-white border border-neutral-300 rounded-xl animate-pulse" />
          <div className="h-80 bg-white border border-neutral-300 rounded-xl animate-pulse" />
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex bg-neutral-100 text-neutral-950">
      <Sidebar
        businesses={businesses}
        activeBusiness={activeBusiness}
        onSelectBusiness={(id) => {
          setActiveBusinessId(id);
          setSelectedThreadId(null);
        }}
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        activeCount={activeCount}
        escalatedCount={escalatedCount}
        onOpenSimulator={() => setSimulatorOpen(true)}
        onOpenNewBusiness={() => setNewBusinessOpen(true)}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        userEmail={user.email}
        onSignOut={handleSignOut}
      />

      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar: Matte black bar with breadcrumb and primary yellow CTA */}
        <header className="h-16 bg-neutral-950 border-b border-neutral-800 px-4 sm:px-8 flex items-center justify-between gap-8 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-2 text-neutral-300 hover:text-white rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-yellow-400"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm truncate">
              <span className="font-medium text-neutral-400 truncate">
                {activeBusiness.name}
              </span>
              <span className="text-neutral-600" aria-hidden="true">
                /
              </span>
              <h1 className="font-display font-semibold text-white whitespace-nowrap tracking-wide">
                {TAB_LABELS[activeTab]}
              </h1>
            </div>
          </div>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => setSimulatorOpen(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-neutral-950 bg-yellow-400 hover:bg-yellow-300 rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-yellow-300"
            >
              <Headphones className="w-3.5 h-3.5" />
              <span>Test AI Agent</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-8 max-w-[1440px] w-full mx-auto">
          {activeTab === 'inbox' && (
            <InboxView
              business={activeBusiness}
              conversations={conversations}
              selectedThreadId={selectedThreadId}
              onSelectThread={setSelectedThreadId}
              onRefresh={syncInboundServerThreads}
              onOpenSimulator={() => setSimulatorOpen(true)}
              onToggleAiPause={handleToggleAiPause}
              onResolveThread={handleResolveThread}
              onSendStaffReply={handleSendStaffReply}
              onStartWhatsAppCall={handleStartWhatsAppCall}
            />
          )}

          {activeTab === 'call' && (
            <PhoneLineView
              business={activeBusiness}
              onPersistThread={handlePersistThread}
              onAssignBusinessNumber={handleAssignBusinessNumber}
              onJumpToInbox={() => setActiveTab('inbox')}
              onJumpToKnowledge={() => setActiveTab('settings')}
            />
          )}

          {activeTab === 'settings' && (
            <BusinessSettingsView
              business={activeBusiness}
              onSaveBusiness={handleSaveActiveBusiness}
              onAssignBusinessNumber={async (phone) => {
                await handleAssignBusinessNumber(phone);
              }}
            />
          )}
        </main>
      </div>

      {simulatorOpen && (
        <AgentTestModal
          business={activeBusiness}
          onClose={() => setSimulatorOpen(false)}
          onPersistThread={handlePersistThread}
        />
      )}

      {newBusinessOpen && (
        <NewBusinessModal
          onClose={() => setNewBusinessOpen(false)}
          onCreateBusiness={handleCreateBusiness}
          onCreated={async (newId) => {
            setActiveBusinessId(newId);
            setActiveTab('settings');
          }}
        />
      )}
    </div>
  );
}
