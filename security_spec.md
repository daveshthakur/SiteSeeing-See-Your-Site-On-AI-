# Sightline Phase 2 — Security Specification & Dirty Dozen Payloads

## 1. Data Invariants & Relationship Mapping
- **Master Source of Truth**: Every user document (`/users/{userId}`) is keyed by `request.auth.uid` and stores `ownerUid == userId`. Every project (`/projects/{projectId}`), prompt (`/prompts/{promptId}`), and answer (`/answers/{answerId}`) carries an immutable `ownerUid` matching `request.auth.uid`.
- **Relational Integrity**:
  - A `prompt` cannot be created unless its `projectId` references an existing `/projects/{projectId}` whose `ownerUid == request.auth.uid`.
  - An `answer` cannot be created unless its `projectId` references an existing `/projects/{projectId}` whose `ownerUid == request.auth.uid`.
  - Every `list` query on `projects`, `prompts`, and `answers` enforces `resource.data.ownerUid == request.auth.uid` directly in the rule (never delegating filtering to the client). `users` denies `list` completely to prevent user enumeration and PII scraping.
- **Temporal & Immutability Integrity**:
  - `createdAt` MUST equal `request.time` on create and MUST remain immutable on update.
  - `updatedAt` MUST equal `request.time` on create and update.
  - `ownerUid` and `projectId` (and `promptId` on answers) are immutable after creation.
- **Verified Identity**:
  - Every write operation requires `request.auth != null && request.auth.token.email_verified == true`.
- **Default Deny**:
  - Catch-all `match /{document=**} { allow read, write: if false; }` is placed first; any unknown collection is denied.

## 2. The "Dirty Dozen" Attack Payloads (All MUST Return PERMISSION_DENIED)

1. **Signed-Out Read (`projects`)**: Unauthenticated `get`/`list` on `/projects/proj_1`.
2. **Signed-Out Write (`projects`)**: Unauthenticated `create` on `/projects/proj_1`.
3. **Cross-Tenant Read (`projects`)**: User B (`uid_b`) attempting `get` or `list` on User A's (`uid_a`) project.
4. **Cross-Tenant Write/Delete (`projects`)**: User B attempting `update` or `delete` on User A's project.
5. **Cross-Tenant PII Leak (`users`)**: User B attempting `get` or `list` on `/users/uid_a`.
6. **Identity Spoofing on Create**: User B creating `/projects/proj_spoof` with `ownerUid: "uid_a"`.
7. **Shadow / Ghost Field Injection**: User A creating or updating `/projects/proj_1` with an undocumented field (`isAdmin: true` or `role: "superadmin"`).
8. **Unverified Email Write**: Authenticated user with `email_verified: false` attempting `create` on `/projects/proj_unverified`.
9. **Orphan / Cross-Owner Child Creation (`prompts` / `answers`)**: User B creating a prompt or answer with `ownerUid: "uid_b"` pointing to User A's `projectId: "proj_a"`.
10. **ID Poisoning & Payload Exhaustion**: User A writing to `/projects/bad$id/..` or submitting a 200-char `brandName` or 7 `keyFacts` (exceeding `maxLength: 120` / `size <= 6`).
11. **Immutable Field Tampering**: User A updating `/projects/proj_1` to change `ownerUid` or backdate `createdAt`.
12. **Client-Forged Timestamp**: User A creating `/answers/ans_1` with a client-forged `createdAt` not equal to `request.time`, or an invalid `mode: "fake_mode"`.

## 3. Feature D Subcollections (`featureQuota`, `pageChecks`, `advisorTurns`)
- **`/users/{userId}/featureQuota/{dateKey}`**:
  - Owner-only `get`, `create`, and monotonic non-decreasing `update` (`pageChecksUsed`, `psiChecksUsed`, `advisorMessagesUsed` may never decrease). `list` and `delete` are denied.
- **`/projects/{projectId}/pageChecks/{checkId}`**:
  - Owner-only `get` and `list` (`existing().ownerUid == request.auth.uid`), verified `create` requiring `ownsProject(projectId)` and `incoming().createdAt == request.time`, immutable (`update: if false`), owner-only `delete`.
  - Strict field bounds on URLs (<= 2048), findings list (<= 25), JSON-LD types (<= 20), and optional `lighthouse` lab data map.
- **`/projects/{projectId}/advisorTurns/{turnId}`**:
  - Owner-only `get` and `list` (`existing().ownerUid == request.auth.uid`), verified `create` requiring `ownsProject(projectId)`, `source in ['gemini', 'fallback']`, and `incoming().createdAt == request.time`, immutable (`update: if false`), owner-only `delete` (used for trimming history to last 4 turns and Clear chat).
- **Additional Feature D Attack Payloads**:
  13. **Quota Rollback**: User A decrementing `advisorMessagesUsed` or `pageChecksUsed` on `/users/uid_a/featureQuota/2026-11-29`.
  14. **Cross-Tenant Page Check / Advisor Read or Create**: User B reading or writing `/projects/proj_a/pageChecks/pchk_1` or `/projects/proj_a/advisorTurns/adv_1`.
  15. **Immutable Audit Tampering**: User A attempting `update` on `/projects/proj_a/pageChecks/pchk_1` or `/projects/proj_a/advisorTurns/adv_1`.
  16. **Oversized or Unvalidated Finding / Turn Payload**: Creating a `pageCheck` with > 25 findings or `advisorTurn` with invalid `source: "injected"` or ghost fields.
