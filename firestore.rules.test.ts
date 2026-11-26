/**
 * Security Rules Dirty Dozen Verification Harness (Phase 0 TDD)
 *
 * Verifies the 12 adversarial payloads defined in `security_spec.md`
 * against the Firestore security invariants and validation constraints.
 */

export interface AdversarialTestCase {
  id: number;
  name: string;
  path: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  auth: {
    uid: string;
    email_verified: boolean;
  } | null;
  payload: Record<string, unknown>;
  expectedResult: 'PERMISSION_DENIED';
  enforcedByRule: string;
}

export const DIRTY_DOZEN_PAYLOADS: AdversarialTestCase[] = [
  {
    id: 1,
    name: 'Identity Spoofing on Business Create',
    path: '/businesses/biz-evil',
    operation: 'create',
    auth: { uid: 'user-A', email_verified: true },
    payload: {
      id: 'biz-evil',
      ownerId: 'user-B',
      name: 'Hijacked Business',
    },
    expectedResult: 'PERMISSION_DENIED',
    enforcedByRule: 'isValidBusiness: data.ownerId == request.auth.uid',
  },
  {
    id: 2,
    name: 'Orphaned Conversation Create',
    path: '/businesses/missing-biz/conversations/conv-1',
    operation: 'create',
    auth: { uid: 'user-A', email_verified: true },
    payload: {
      id: 'conv-1',
      ownerId: 'user-A',
      businessId: 'missing-biz',
      channel: 'voice',
      status: 'active',
    },
    expectedResult: 'PERMISSION_DENIED',
    enforcedByRule: 'Master Gate: exists(/databases/$(database)/documents/businesses/$(businessId))',
  },
  {
    id: 3,
    name: 'Cross-Tenant Conversation Hijack',
    path: '/businesses/biz-owned-by-B/conversations/conv-1',
    operation: 'create',
    auth: { uid: 'user-A', email_verified: true },
    payload: {
      id: 'conv-1',
      ownerId: 'user-A',
      businessId: 'biz-owned-by-B',
    },
    expectedResult: 'PERMISSION_DENIED',
    enforcedByRule: 'Master Gate: get(.../businesses/$(businessId)).data.ownerId == request.auth.uid',
  },
  {
    id: 4,
    name: 'Shadow Field Injection (Ghost Field)',
    path: '/businesses/biz-1',
    operation: 'update',
    auth: { uid: 'user-A', email_verified: true },
    payload: {
      name: 'Updated Name',
      isAdminVerified: true,
    },
    expectedResult: 'PERMISSION_DENIED',
    enforcedByRule: 'isValidBusiness: data.keys().hasOnly([...]) && affectedKeys().hasOnly([...])',
  },
  {
    id: 5,
    name: 'Unverified Email Bypass',
    path: '/businesses/biz-1',
    operation: 'create',
    auth: { uid: 'user-A', email_verified: false },
    payload: { id: 'biz-1', ownerId: 'user-A', name: 'Test Biz' },
    expectedResult: 'PERMISSION_DENIED',
    enforcedByRule: 'isVerified: request.auth.token.email_verified == true',
  },
  {
    id: 6,
    name: 'Path ID Poisoning',
    path: `/businesses/${'x'.repeat(200)}`,
    operation: 'create',
    auth: { uid: 'user-A', email_verified: true },
    payload: { id: 'x'.repeat(200), ownerId: 'user-A' },
    expectedResult: 'PERMISSION_DENIED',
    enforcedByRule: 'isValidId: id.size() <= 128 && id.matches("^[a-zA-Z0-9_\\\\-]+$")',
  },
  {
    id: 7,
    name: 'Timestamp Forgery',
    path: '/businesses/biz-1',
    operation: 'create',
    auth: { uid: 'user-A', email_verified: true },
    payload: {
      id: 'biz-1',
      ownerId: 'user-A',
      createdAt: '2020-01-01T00:00:00Z',
      updatedAt: '2020-01-01T00:00:00Z',
    },
    expectedResult: 'PERMISSION_DENIED',
    enforcedByRule: 'Temporal Integrity: incoming().createdAt == request.time && incoming().updatedAt == request.time',
  },
  {
    id: 8,
    name: 'Immutable Field Mutation',
    path: '/businesses/biz-1',
    operation: 'update',
    auth: { uid: 'user-A', email_verified: true },
    payload: {
      ownerId: 'user-B',
      createdAt: '2024-01-01T00:00:00Z',
    },
    expectedResult: 'PERMISSION_DENIED',
    enforcedByRule: 'Immortal Fields: incoming().ownerId == existing().ownerId && incoming().createdAt == existing().createdAt',
  },
  {
    id: 9,
    name: 'Terminal State Violation',
    path: '/businesses/biz-1/conversations/conv-resolved',
    operation: 'update',
    auth: { uid: 'user-A', email_verified: true },
    payload: {
      status: 'active',
    },
    expectedResult: 'PERMISSION_DENIED',
    enforcedByRule: 'Terminal State Locking: existing().status != "resolved"',
  },
  {
    id: 10,
    name: 'PII Cross-User Read / Blanket List',
    path: '/users/user-A/private/info',
    operation: 'get',
    auth: { uid: 'user-B', email_verified: true },
    payload: {},
    expectedResult: 'PERMISSION_DENIED',
    enforcedByRule: 'PII Isolation: isOwner(userId) && allow list: if false',
  },
  {
    id: 11,
    name: 'Denial-of-Wallet Oversized String',
    path: '/businesses/biz-1',
    operation: 'update',
    auth: { uid: 'user-A', email_verified: true },
    payload: {
      greetingScript: 'A'.repeat(2000),
    },
    expectedResult: 'PERMISSION_DENIED',
    enforcedByRule: 'Boundary Limits: data.greetingScript.size() <= 1500',
  },
  {
    id: 12,
    name: 'Unbounded Array / Invalid Element Type',
    path: '/businesses/biz-1/conversations/conv-1',
    operation: 'update',
    auth: { uid: 'user-A', email_verified: true },
    payload: {
      messages: ['not-a-map'],
    },
    expectedResult: 'PERMISSION_DENIED',
    enforcedByRule: 'Total Array Guarding: data.messages.size() <= 100 && (data.messages.size() == 0 || data.messages[0] is map)',
  },
];
