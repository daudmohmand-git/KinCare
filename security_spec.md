# KinCare Security Specification (Phase 0)

## 1. Data Invariants
1. **Strict Multi-Family Isolation**: No signed-in user can read or write any `careCircles/{circleId}` document or subcollection (`medications`, `medicalEvents`, `vitals`, `careContacts`, `appointments`, `members`) unless a membership document exists at `/careCircles/{circleId}/members/{request.auth.uid}`.
2. **Email Verification Required**: All writes and sensitive invite lookups require `request.auth.token.email_verified == true`.
3. **Zero Self-Promotion**: Users cannot create or update their own `members/{uid}` document directly to `'admin'` unless they are atomically creating a brand-new `careCircles/{circleId}` they own (`ownerId == request.auth.uid`), OR atomically accepting an existing `'pending'` invite whose `invitedEmail` matches `request.auth.token.email.lower()`.
4. **PII Isolation**: User emails are stored only in `/users/{userId}/private/info` (owner-only read/write) and `/invites/{inviteId}` (readable only by circle admins or the matching verified recipient). Member docs under `/careCircles/{circleId}/members/{uid}` omit email addresses.
5. **Immutable Provenance & Server Timestamps**: `ownerId`, `createdBy`, `recordedByUid`, and `createdAt` cannot be forged or altered after creation; all `createdAt`, `updatedAt`, and `joinedAt` timestamps must equal `request.time`.
6. **Terminal State Locking**: Completed/revoked/accepted invites cannot be reopened; cancelled appointments cannot be reopened by non-admins, and completed appointments restrict non-admin edits strictly to `visitNotes`.
7. **Atomic Cross-Document Sync**: Creating a Care Circle atomically creates `/careCircles/{circleId}`, `/careCircles/{circleId}/members/{uid}`, and `/users/{uid}/memberships/{circleId}`. Accepting an invite atomically transitions `/invites/{inviteId}` to `'accepted'` while creating both `/careCircles/{circleId}/members/{uid}` and `/users/{uid}/memberships/{circleId}`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Read/Write**: Read `/careCircles/c1/medications` with `auth == null` -> `PERMISSION_DENIED`.
2. **Cross-Family Snooping**: Signed-in user `outsider` reads `/careCircles/c1/medications/m1` -> `PERMISSION_DENIED`.
3. **Unverified Email Write**: Signed-in user with `email_verified: false` attempts to create a Care Circle or medication -> `PERMISSION_DENIED`.
4. **Shadow Field Injection**: Member writes a medication with extra ghost key `{ ..., isAdminOverride: true }` -> `PERMISSION_DENIED`.
5. **Self-Assigned Admin Escalation**: Viewer updates `/careCircles/c1/members/viewerUid` setting `role: 'admin'` -> `PERMISSION_DENIED`.
6. **Orphaned Membership Creation**: User creates `/careCircles/c1/members/attackerUid` without an invite or new circle creation -> `PERMISSION_DENIED`.
7. **Email Spoofing on Invite Acceptance**: User with `email: 'other@example.com'` attempts to accept invite addressed to `'sister@example.com'` -> `PERMISSION_DENIED`.
8. **Viewer Mutating Medical Records**: Circle member with `role: 'viewer'` tries to add or edit a medication or allergy -> `PERMISSION_DENIED`.
9. **ID Poisoning / Resource Exhaustion**: Attacker writes to `/careCircles/c1/medications/<1500-char-id>` or injects a 50KB `instructions` string -> `PERMISSION_DENIED`.
10. **PII Leak Attempt**: Member of circle reads `/users/otherUid/private/info` -> `PERMISSION_DENIED`.
11. **Timestamp & Author Spoofing**: Caregiver creates a `vitals` reading with `recordedByUid: 'someoneElse'` or backdated `createdAt` -> `PERMISSION_DENIED`.
12. **Blanket Query Scraping**: Signed-in user queries `/invites` without filtering by their own verified email or an administered circle -> `PERMISSION_DENIED`.
