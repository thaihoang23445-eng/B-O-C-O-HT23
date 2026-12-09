# Security Specification — HT23 Cloud Store (Schedule, Orders, Customer Care & Summary Reports)

## 1. Data Invariants
1. **Default Deny**: All unspecified Firestore paths deny read and write access (`match /{document=**}`).
2. **Verified Identity**: Every operation requires `request.auth != null && request.auth.token.email_verified == true`.
3. **Store Membership Gate**: Reading or writing `work_schedules`, `store_orders_meta`, `store_orders_chunks`, `store_customer_care_meta`, `store_customer_care_chunks`, `summary_reports_index`, or `summary_reports` requires verified store membership (`/schedule_members/{uid}` or `/admins/{uid}` or bootstrapped admin email).
4. **No Blanket List Scraping**: Zero `allow list` rules exist anywhere in the ruleset; all documents are addressed by deterministic validated IDs (`monthId`, `storeId`, `chunkId`).
5. **Bounded Arrays & Strict Schemas**: All arrays are strictly bounded (`items <= 250`, `months <= 120`, `staff <= 40`, `dailySales <= 31`, `weeklyTargets <= 6`, `kpiChecklist <= 50`), validated with item helpers on index `[0]`, and every string enforces explicit `.size()` bounds.
6. **Atomic Parent-Chunk Guarantee**: Creating or updating any `store_orders_chunks` or `store_customer_care_chunks` document enforces `existsAfter(...)` on its parent `meta` document to prevent orphaned chunks.
7. **Immutable & Server-Timestamped Fields**: `createdAt == request.time` on create and immutable on update; `updatedAt == request.time` on every write; `storeId`, `chunkId`, `chunkIndex`, `monthId`, `year`, `month`, `uid` are immutable after creation.

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Unverified Admin Email Spoof**: Token has admin email but `email_verified: false` reading `/summary_reports/2026-12`.
2. **Non-Member Read of Store Data**: Verified user not in `/schedule_members` or `/admins` reading `/summary_reports/2026-12` or `/store_customer_care_chunks/ht23_0`.
3. **Shadow Field Injection on Summary Report**: Verified member writes `isAdmin: true` ghost key on `/summary_reports/2026-12`.
4. **Shadow Field Injection on Weekly Target**: Verified member writes a weekly target object with extra ghost key `hacked: true` inside `weeklyTargets[0]`.
5. **Identity Spoofing**: Verified member sets `updatedByUid` to another user's UID on `/summary_reports/2026-12`.
6. **Oversized Array (DoW)**: Verified member sends 32 entries in `dailySales` or 121 entries in `summary_reports_index.months`.
7. **ID Poisoning**: Verified member tries to write `/summary_reports/2026-13` (invalid month) or a 200-char junk ID.
8. **Orphaned Chunk Write**: Verified member creates `/store_orders_chunks/orphan_0` without creating `/store_orders_meta/orphan` in the same batch.
9. **Client Timestamp Forgery**: Verified member sends a past `updatedAt` timestamp instead of `serverTimestamp()`.
10. **Immutable Field Tampering**: Verified member tries to mutate `createdAt`, `monthId`, `year`, or `month` during an update on `/summary_reports/2026-12`.
11. **Value Poisoning on Whitelisted Update Key**: Verified member updates `weeklyTargets` with `startDay: 99` or negative `storeMonthTarget: -500`.
12. **Collection Scraping (`list`)**: Any authenticated user attempts a collection `list` query on `/summary_reports` or `/store_customer_care_chunks`.
