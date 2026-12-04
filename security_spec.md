# Security Specification — Cross Yapı Tasarım ERP & Production CRM

## 1. Data Invariants
1. **Default Deny**: Every document path not explicitly matched is denied for all reads and writes.
2. **Verified Identity**: No write operation is permitted without `request.auth != null && request.auth.token.email_verified == true`.
3. **No Self-Assigned Admin/Privilege Escalation**: Users creating their own `/users/{userId}` document cannot assign themselves `admin`, `muhasebe`, or `ik` roles unless they already satisfy `isAdmin()`.
4. **PII Isolation**:
   - User email and phone reside strictly under `/users/{userId}/private/info` and are accessible only by the owner (`request.auth.uid == userId`) or `isAdmin()`.
   - Payroll salary data resides in `/payrollRecords/{payrollId}` and is accessible only to `isAdmin()` or verified users with `role in ['admin', 'muhasebe', 'ik']` (on single doc gets; `list` requires `createdBy == request.auth.uid` or admin/finance verification).
5. **Relational Integrity & Immutability**:
   - `createdBy` must equal `request.auth.uid` on `create`, and must never change on `update`.
   - `createdAt` must equal `request.time` on `create`, and must never change on `update`.
   - `updatedAt` must equal `request.time` on both `create` and `update`.
   - `workOrders` must reference an existing `projectId` in `/projects/{projectId}` on creation.
   - `stockMovements` are append-only ledger records (`update` and `delete` forbidden except admin audit cleanup).
6. **Terminal State Locking**:
   - Once an `invoice` reaches `status == 'odendi'` or a `workOrder` reaches `currentStation == 'tamamlandi'`, non-admin users cannot mutate it.
7. **Strict Key & Size Enforcement**:
   - Every string field has explicit `.size()` bounds; every document enforces `keys().hasAll(...)` and `keys().hasOnly(...)` on create, and `affectedKeys().hasOnly(...)` on update.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Read/Write**: Read `/projects` or write `/workOrders` with `auth == null` -> `PERMISSION_DENIED`.
2. **Unverified Email Spoof**: Write `/brands` with `auth.token.email == 'ozkanakyol.1@gmail.com'` and `email_verified == false` -> `PERMISSION_DENIED`.
3. **Self-Privilege Escalation on Signup**: User creates `/users/{uid}` with `role: 'admin'` when not bootstrapped admin -> `PERMISSION_DENIED`.
4. **Role Tampering on Update**: Non-admin user updates their `/users/{uid}` changing `role` from `'personel'` to `'admin'` -> `PERMISSION_DENIED`.
5. **PII Cross-User Read**: User A reads `/users/{userB}/private/info` -> `PERMISSION_DENIED`.
6. **Payroll Unauthorized Access**: Shop-floor operator (`role: 'uretim'`) reads `/payrollRecords/{id}` -> `PERMISSION_DENIED`.
7. **Shadow Field Injection**: Create `/materials` with extra ghost field `isApproved: true` -> `PERMISSION_DENIED`.
8. **ID Poisoning**: Create `/projects/{1500_char_id}` -> `PERMISSION_DENIED`.
9. **Identity Spoofing**: Create `/projects` with `createdBy: 'other_uid'` -> `PERMISSION_DENIED`.
10. **Client Timestamp Forgery**: Create `/workOrders` with backdated `createdAt` (`!= request.time`) -> `PERMISSION_DENIED`.
11. **Terminal State Bypass**: Non-admin updates an `invoice` whose existing `status` is `'odendi'` -> `PERMISSION_DENIED`.
12. **Orphan WorkOrder Creation**: Create `/workOrders` referencing a nonexistent `projectId` -> `PERMISSION_DENIED`.
