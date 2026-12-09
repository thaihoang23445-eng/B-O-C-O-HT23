# Work Schedule Firestore Security Specification

## Data Invariants
1. Every document under `/work_schedules/{monthId}` must have a `monthId` matching `^[0-9]{4}-[0-9]{2}$` (7 chars) equal to the document ID, `year` in `2024..2035`, and `month` in `1..12`.
2. Every write requires a verified Firebase Auth user (`request.auth != null && request.auth.token.email_verified == true`) whose UID matches `updatedByUid` (or `uid` on `/schedule_members/{memberId}`).
3. Staff roster (`staff`) is bounded (`1..60` entries) and validated for object shape on the first element; `shifts` and `registrations` maps are bounded (`<= 2500` keys) to prevent resource exhaustion.
4. `createdAt`, `monthId`, `year`, and `month` are immutable after document creation; `createdAt` and `updatedAt` must equal `request.time`.
5. Once `isLocked == true` on `/work_schedules/{monthId}`, non-admin members can ONLY update `registrations` (along with `updatedByCode`, `updatedByUid`, `updatedAt`) and cannot alter `shifts`, `staff`, or `isLocked`.
6. No blanket `list` rules exist on `/work_schedules`, `/schedule_members`, or `/admins`; all client reads target exact document IDs.

## Dirty Dozen Adversarial Payloads (Must All Return PERMISSION_DENIED)
1. **Unauthenticated read/write** to `/work_schedules/2026-12` (`request.auth == null`).
2. **Unverified email admin spoof**: `email == 'thaihoang23445@gmail.com'` with `email_verified: false`.
3. **Shadow field injection** on `/work_schedules/2026-12`: adding unknown field `isAdminOverride: true`.
4. **UID spoofing** on create/update: setting `updatedByUid` to another user's UID.
5. **Client timestamp forgery**: passing a backdated `updatedAt` or `createdAt` not equal to `request.time`.
6. **Locked schedule bypass**: non-admin attempting to edit `shifts` or set `isLocked: false` when `existing().isLocked == true`.
7. **Immutable field tampering**: modifying `monthId`, `year`, `month`, or `createdAt` on an existing schedule doc.
8. **ID poisoning**: writing to `/work_schedules/2026-12;DROP` or a 500-char document ID.
9. **Oversized staff array / value poisoning**: sending `staff` with `> 60` entries or non-map element `[123]`.
10. **Self-privilege escalation**: non-admin attempting to write to `/admins/{theirUid}`.
11. **Cross-user member read**: non-admin reading `/schedule_members/{otherUid}`.
12. **Blanket collection list**: querying `collection(db, 'work_schedules')` without permission.
