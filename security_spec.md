# NexChat Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. **Default-Deny Safety Net**: Every path not explicitly matched is rejected (`allow read, write: if false`).
2. **PII Isolation (Split Collections)**: Email addresses live solely in `usersPrivate/{userId}` and are readable/writable strictly by `request.auth.uid == userId`. Public contact discovery uses `uidIndex/{nxUid}` + `usersPublic/{userId}` with zero PII.
3. **Immutable UID Mapping**: A user's shareable `NX-XXXX-XXXX` UID cannot be hijacked, overwritten, or reassigned (`uidIndex/{nxUid}` allows `create` only when `!exists`, and forbids `update`/`delete`).
4. **Deterministic 1-on-1 Chat Gate**: Every `chats/{chatId}` document ID must equal the sorted underscore join of two distinct existing `usersPublic` IDs (`participantA < participantB`), and subcollection `/chats/{chatId}/messages/{messageId}` enforces the Master Gate `get(/databases/$(database)/documents/chats/$(chatId))` confirming `request.auth.uid in participants`.
5. **Atomic Message + Thread Sync**: Creating a message in `/chats/{chatId}/messages/{messageId}` verifies `getAfter(/databases/$(database)/documents/chats/$(chatId)).data.updatedAt == request.time`, ensuring message creation and chat thread metadata update atomically.
6. **Temporal & Schema Integrity**: Every create stamps `createdAt == request.time && updatedAt == request.time`; updates lock immutable keys (`id`, `createdAt`, `senderId`, `callerId`, `uid`) and require `updatedAt == request.time`. Every string and list enforces explicit `.size()` bounds.
7. **Call Terminal State Locking**: Once a WebRTC call in `/calls/{callId}` transitions to `ended` or `rejected`, no further updates are accepted.
8. **Zero Client Query Trust**: Every `allow list` rule inspects `resource.data` against `request.auth.uid` (`in resource.data.participants`, `in resource.data.allowedViewerIds`, or bound owner path `userId == request.auth.uid`).

## 2. The "Dirty Dozen" Attack Payloads
1. **Identity Spoofing on Public Profile (`usersPublic/{victimId}`)**: Attacker `userA` tries `create` on `/usersPublic/userB` with `{ id: "userB", ... }`. -> `PERMISSION_DENIED`.
2. **Shadow Field Injection on Profile (`usersPublic/{userA}`)**: Attacker sends valid fields plus ghost field `{ role: "admin" }`. -> `PERMISSION_DENIED` (`hasOnly`).
3. **PII Read Leak (`usersPrivate/{victimId}`)**: Attacker `userA` calls `get` on `/usersPrivate/userB`. -> `PERMISSION_DENIED`.
4. **UID Hijack (`uidIndex/NX-2222-3333`)**: Attacker attempts `update` or overwriting `create` on an existing UID doc pointing to `userA`. -> `PERMISSION_DENIED`.
5. **Path ID Poisoning (`chats/{2KB_junk}`)**: Attacker attempts `create` on `/chats/` with a 1500-char ID or unsorted ID. -> `PERMISSION_DENIED`.
6. **Non-Participant Message Read (`chats/{A_B}/messages/{m1}`)**: Third party `userC` attempts `get` or `list` on messages between `userA` and `userB`. -> `PERMISSION_DENIED`.
7. **Timestamp Forgery (`chats/{A_B}/messages/{m2}`)**: Participant `userA` submits `{ createdAt: "2020-01-01T00:00:00Z" }` instead of `request.time`. -> `PERMISSION_DENIED`.
8. **Orphan Message Without Atomic Thread Update (`chats/{A_B}/messages/{m3}`)**: Participant creates a message without updating parent `/chats/{A_B}` in the same atomic batch (`getAfter`). -> `PERMISSION_DENIED`.
9. **Unauthorized Delete-for-Everyone (`chats/{A_B}/messages/{m1}`)**: Receiver `userB` tries to update `deletedForEveryone: true` on a message sent by `userA`. -> `PERMISSION_DENIED`.
10. **Blanket Status Scraping (`statuses`)**: Attacker runs `list` on `/statuses` without matching `allowedViewerIds`. -> `PERMISSION_DENIED`.
11. **Call Terminal State Bypass (`calls/{c1}`)**: Participant tries to flip a `status: "ended"` call back to `"answered"` or `"ringing"`. -> `PERMISSION_DENIED`.
12. **Array Exhaustion / Wrong Element Type (`statuses/{s1}`)**: User submits `allowedViewerIds` with 60 entries (`> 50`) or integer element `[12345]` instead of string UIDs. -> `PERMISSION_DENIED`.
