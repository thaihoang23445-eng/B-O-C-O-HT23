# Security Specification — HT23 Cloud Store (Schedule, Orders, Customer Care, Summary Reports & Inventory)

## 1. Data Invariants
1. **Default Deny**: All unspecified Firestore paths deny read and write access (`match /{document=**}`).
2. **Identity Tier Separation**:
   - Customer PII (`store_customer_care_meta`, `store_customer_care_chunks`), admin config (`admins`, `schedule_members`), locked schedule edits, monthly target edits, and deletes strictly require a verified Google account (`request.auth != null && request.auth.token.email_verified == true` + `isAdmin()` or `isStoreMember()`).
- Non-PII store operational collections (`work_schedules` registrations/unlocked shifts, `store_orders_meta`, `store_orders_chunks`, `summary_reports_index`, `summary_reports` sales/trade-in updates without changing `storeMonthTarget`, `store_inventory_state`, `store_inventory_checks`, `store_inventory_extras`, `store_inventory_dataset`) allow store staff sync when `!isSignedIn()` with deterministic `staff_<CODE>` actor UID validation, or when verified Admin/Member is signed in.
   - Cloud account storage (`store_auth_directory`, `store_auth_accounts`): non-sensitive directory is readable by exact `get` on `ht23`; individual account credentials store strictly validated `pbkdf2_v1$<salt>$<hash>` verifiers readable only by exact `get` on employee code (never `list`). Creating admin accounts after initialization, elevating roles, or deleting accounts requires verified `isAdmin()`.
3. **No Blanket List Scraping**: Zero `allow list` rules exist anywhere in the ruleset; all documents are addressed by deterministic validated IDs (`monthId`, `storeId`, `chunkId`, `accountId`).
4. **Bounded Arrays & Strict Schemas**: All arrays are strictly bounded (`items <= 250`, `months <= 120`, `staff <= 60`, `accounts <= 60`), validated with item helpers on index `[0]`, and every string enforces explicit `.size()` bounds.
5. **Atomic Parent-Chunk Guarantee**: Creating any `store_orders_chunks`, `store_customer_care_chunks`, `store_inventory_checks`, `store_inventory_extras`, `store_inventory_dataset`, or `store_auth_accounts` document enforces `existsAfter(...)` on its parent state/meta/directory document to prevent orphaned records.
6. **Immutable & Server-Timestamped Fields**: `createdAt == request.time` on create and immutable on update; `updatedAt == request.time` on every write; `storeId`, `chunkId`, `chunkIndex`, `monthId`, `year`, `month`, `uid`, `code` are immutable after creation.

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Unverified Admin Email Spoof**: Token has admin email but `email_verified: false` reading `/summary_reports/2026-12` or deleting `/store_inventory_state/ht23` or `/store_auth_accounts/HTJ213`.
2. **Non-Member Read of Customer PII**: Verified user not in `/schedule_members` or `/admins` reading `/store_customer_care_chunks/ht23_0`.
3. **Shadow Field Injection on Summary Report**: Actor writes `isAdmin: true` ghost key on `/summary_reports/2026-12` or `/store_inventory_state/ht23` or `/store_auth_accounts/HTJ213`.
4. **Shadow Field Injection on Inventory Item**: Actor writes extra ghost key `hacked: true` inside `store_inventory_checks/ht23_0.items[0]`.
5. **Identity Spoofing**: Signed-in user sets `updatedByUid` to another user's UID or `staff_...`, or unsigned actor uses fake UID not matching `'staff_' + updatedByCode`.
6. **Oversized Array (DoW)**: Actor sends 251 entries in `store_inventory_checks.items`, 121 entries in `summary_reports_index.months`, or 61 entries in `store_auth_directory.accounts`.
7. **ID Poisoning**: Actor tries to write `/summary_reports/2026-13` (invalid month), `/store_inventory_state/other_store`, `/store_auth_directory/other_store`, or a 200-char junk ID.
8. **Orphaned Chunk Write**: Actor creates `/store_inventory_checks/ht23_0` without `/store_inventory_state/ht23`, or `/store_auth_accounts/HTJ999` without `/store_auth_directory/ht23`.
9. **Client Timestamp Forgery**: Actor sends a past `updatedAt` timestamp instead of `serverTimestamp()`.
10. **Immutable Field Tampering**: Actor tries to mutate `createdAt`, `storeId`, `chunkId`, `chunkIndex`, or `code` during update.
11. **Privilege Escalation on Unsigned Update**: Unsigned staff actor tries to alter `storeMonthTarget` on `/summary_reports/{monthId}`, `isLocked` on `/work_schedules/{monthId}`, promote a `staff` account to `admin` on `/store_auth_accounts/{accountId}`, or delete any document.
12. **Collection Scraping (`list`)**: Any user attempts a collection `list` query on `/summary_reports`, `/store_customer_care_chunks`, `/store_inventory_checks`, or `/store_auth_accounts`.

