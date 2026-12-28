# Security Specification — HT23 Cloud Store (Seamless Store Cloud Sync)

## 1. Data Invariants
1. **Default Deny**: All unspecified Firestore paths deny read and write access (`match /{document=**}`).
2. **Unified Store Sync Without Google Sign-In**:
   - Store operational collections (`work_schedules`, `store_orders_meta`, `store_orders_chunks`, `store_customer_care_meta`, `store_customer_care_chunks`, `summary_reports_index`, `summary_reports`, `store_inventory_state`, `store_inventory_checks`, `store_inventory_extras`, `store_inventory_dataset`, `store_auth_directory`, `store_auth_accounts`, `store_activity_feed`, `store_push_subscriptions`) permit validated reads, writes, and bounded maintenance deletes directly by authenticated store app accounts (`!isSignedIn()` using deterministic `staff_<CODE>` actor UIDs, or verified Admin/Member sessions).
   - Admin system collections (`admins`, `schedule_members`) remain restricted to verified Google Admin/Member tokens.
3. **No Blanket List Scraping**: Zero `allow list` rules exist anywhere in the ruleset; all documents are addressed by deterministic validated IDs (`monthId`, `storeId`, `chunkId`, `accountId`).
4. **Bounded Arrays & Strict Schemas**: All arrays are strictly bounded (`items <= 250`, `months <= 120`, `staff <= 60`, `accounts <= 60`, `store_activity_feed.items <= 60`, `store_push_subscriptions.items <= 80`), validated with item helpers on index `[0]`, and every string enforces explicit `.size()` bounds.
5. **Atomic Parent-Chunk Guarantee**: Creating any `store_orders_chunks`, `store_customer_care_chunks`, `store_inventory_checks`, `store_inventory_extras`, `store_inventory_dataset`, or `store_auth_accounts` document enforces `existsAfter(...)` on its parent state/meta/directory document to prevent orphaned records.
6. **Immutable & Server-Timestamped Fields**: `createdAt == request.time` on create and immutable on update; `updatedAt == request.time` on every write; `storeId`, `chunkId`, `chunkIndex`, `monthId`, `year`, `month`, `uid`, `code` are immutable after creation.
7. **Admin-Only Permission Matrix Governance**: `/store_account_permissions/ht23` enforces bounded map sizing (`overrides.size() <= 60`), strict allowlisted keys, and requires either verified Firebase `isAdmin()` or a verified `admin` role record in `/store_auth_accounts/{updatedByCode}` on create and update.

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Unverified Admin Email Spoof**: Token with `email_verified: false` attempting to read/write `/admins/{uid}` or write any store document while `request.auth != null`.
2. **Shadow Field Injection on Summary Report**: Actor writes `isAdmin: true` ghost key on `/summary_reports/2026-12` or `/store_inventory_state/ht23` or `/store_auth_accounts/HTJ213`.
3. **Shadow Field Injection on Inventory Item**: Actor writes extra ghost key `hacked: true` inside `store_inventory_checks/ht23_0.items[0]`.
4. **Shadow Field Injection on Customer Care**: Actor writes extra ghost key inside `store_customer_care_chunks/ht23_0.items[0]`.
5. **Identity Spoofing**: Signed-in user sets `updatedByUid` to another user's UID or `staff_...`, or unsigned actor uses fake UID not matching `'staff_' + updatedByCode`.
6. **Oversized Array (DoW)**: Actor sends 251 entries in `store_inventory_checks.items` or `store_customer_care_chunks.items`, 121 entries in `summary_reports_index.months`, or 61 entries in `store_auth_directory.accounts`.
7. **ID Poisoning**: Actor tries to write `/summary_reports/2026-13` (invalid month), `/store_inventory_state/other_store`, `/store_customer_care_meta/other_store`, `/store_auth_directory/other_store`, or a 200-char junk ID.
8. **Orphaned Chunk Write**: Actor creates `/store_orders_chunks/ht23_0`, `/store_customer_care_chunks/ht23_0`, `/store_inventory_checks/ht23_0` without its parent doc, or `/store_auth_accounts/HTJ999` without `/store_auth_directory/ht23`.
9. **Client Timestamp Forgery**: Actor sends a past `updatedAt` timestamp instead of `serverTimestamp()`.
10. **Immutable Field Tampering**: Actor tries to mutate `createdAt`, `storeId`, `chunkId`, `chunkIndex`, `monthId`, or `code` during update.
11. **Malformed Password Hash**: Actor writes plaintext password instead of `^pbkdf2_v1$[0-9a-f]{32}$[0-9a-f]{64}$` in `/store_auth_accounts/{accountId}`.
12. **Collection Scraping (`list`)**: Any user attempts a collection `list` query on `/summary_reports`, `/store_customer_care_chunks`, `/store_inventory_checks`, or `/store_auth_accounts`.
