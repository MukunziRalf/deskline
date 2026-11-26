# Deskline Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants

1. **Workspace Ownership Invariant**: Every `/businesses/{businessId}` document MUST have `ownerId == request.auth.uid`, and only the verified owner (`request.auth.token.email_verified == true`) can read, list (via `resource.data.ownerId == request.auth.uid`), create, update, or delete it.
2. **Master Gate & Subcollection Scoping**: Every `/businesses/{businessId}/conversations/{threadId}` document MUST belong to an existing parent `/businesses/{businessId}` whose `ownerId == request.auth.uid`, and `incoming().businessId == businessId` and `incoming().ownerId == request.auth.uid`.
3. **Path ID Hardening**: All path IDs (`userId`, `businessId`, `threadId`, `docId`) MUST match `^[a-zA-Z0-9_\-]+$` and be 1..128 characters.
4. **PII Isolation**: User email is isolated into `/users/{userId}/private/info` readable and writable exclusively by `isOwner(userId)`. Customer contact info inside `conversations` is readable exclusively by the owning business operator (zero blanket reads or public list access).
5. **Immutable Ownership & Timestamps**: `ownerId`, `businessId`, `id`, `uid`, and `createdAt` are immutable after creation; `createdAt` on create and `updatedAt` on create/update MUST equal `request.time`.
6. **Terminal State Locking**: Once a conversation thread reaches `status == 'resolved'`, subsequent updates are rejected.
7. **Strict Schema & Bounded Arrays**: Shadow/ghost keys are rejected via `keys().hasAll(...) && keys().hasOnly(...)` on create and `affectedKeys().hasOnly(...)` per action on update. Arrays (`samplePrompts` <= 10, `catalog` <= 100, `faqs` <= 100, `messages` <= 100) have hard upper bounds and element type guards.

## 2. The "Dirty Dozen" Adversarial Payloads (Expected: PERMISSION_DENIED)

1. **Identity Spoofing on Business Create**: Signed-in User A creates `/businesses/biz-evil` with `ownerId: "user-B-uid"`.
2. **Orphaned Conversation Create**: User A creates `/businesses/nonexistent-biz/conversations/conv-1` pointing to a missing parent business.
3. **Cross-Tenant Conversation Hijack**: User A creates `/businesses/biz-owned-by-B/conversations/conv-1` with `ownerId: "user-A-uid"` under User B's business.
4. **Shadow Field Injection (Ghost Field)**: User A adds `isVerified: true` or `adminOverride: true` to `/businesses/biz-1` on create or update.
5. **Unverified Email Bypass**: Authenticated request where `request.auth.token.email_verified == false` attempts to create or update a business.
6. **Path ID Poisoning**: User A writes to `/businesses/` + 200-character junk ID or ID containing `.` / `$` characters.
7. **Timestamp Forgery**: Client sends backdated `createdAt: "2020-01-01T00:00:00Z"` or client `Date()` instead of `request.time`.
8. **Immutable Field Mutation**: User A updates `/businesses/biz-1` attempting to transfer `ownerId` or mutate `createdAt`.
9. **Terminal State Violation**: User A attempts to send a message or change `status` back to `'active'` on a `'resolved'` conversation thread.
10. **PII Cross-User Read / Blanket List**: User B attempts `get` on `/users/userA/private/info` or unfiltered `list` on `/businesses`.
11. **Denial-of-Wallet Oversized String**: User A writes a 500 KB `greetingScript` (> 1500 chars) or 50 KB `summary` (> 3000 chars).
12. **Unbounded Array / Invalid Element Type**: User A writes 150 `messages` (> 100) or `messages: ["not-a-map"]` to a conversation thread.
