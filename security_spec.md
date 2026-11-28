# Security Specification — CraneNote Firestore Rules

## 1. Data Invariants
1. Every `/stores/{storeId}` document must have an `ownerId` matching `request.auth.uid`, a verified email (`request.auth.token.email_verified == true`), and server timestamps (`createdAt == request.time` on create, `updatedAt == request.time` on create/update).
2. Every subcollection document (`machines`, `purchases`, `dailyLedgers`) under `/stores/{storeId}` must carry `ownerId == request.auth.uid` and verify parent ownership via `get(/databases/$(database)/documents/stores/$(storeId)).data.ownerId == request.auth.uid` for single-document operations (`get`, `create`, `update`, `delete`).
3. All `list` queries strictly enforce `resource.data.ownerId == request.auth.uid` without issuing `get()` or `exists()` lookups.
4. Machine `slots` arrays are strictly bounded (`<= 40`) and `dailyLedgers` `supplyLogs` arrays are strictly bounded (`<= 100`).
5. All string fields enforce explicit `.size()` bounds and ID path variables enforce `^[a-zA-Z0-9_\-]+$` (`<= 128` chars).
6. Immutable fields (`ownerId`, `createdAt`, `machineId`, `date`) cannot be altered after creation.

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Unauthenticated Store Read**: `GET /stores/user123` with `auth == null`.
2. **Unverified Email Write**: `CREATE /stores/user123` with `auth.token.email_verified == false`.
3. **Identity Spoofing on Store Create**: `CREATE /stores/user123` with `ownerId: "attacker_uid"` when `auth.uid == "user123"`.
4. **Shadow/Ghost Field Injection on Store**: `CREATE /stores/user123` with extra `"isAdmin": true` field.
5. **Client-Forged Timestamp on Store**: `CREATE /stores/user123` with `createdAt` set to a past client timestamp instead of `request.time`.
6. **Cross-Tenant Machine Write**: `CREATE /stores/victim_uid/machines/1` with `auth.uid == "attacker_uid"`.
7. **Oversized ID Poisoning**: `CREATE /stores/user123/purchases/<200-char-invalid-id!>` failing `isValidId`.
8. **Unbounded Array Bomb on Machine**: `UPDATE /stores/user123/machines/1` with 41 elements in `slots` (`> 40`).
9. **Invalid Machine Type Enum**: `UPDATE /stores/user123/machines/1` with `type: "unlimited"`.
10. **Negative Quantity / Invalid Date on Purchase**: `CREATE /stores/user123/purchases/p1` with `quantity: -5` or `date: "2026/11/18"`.
11. **Immutable Owner Change on Update**: `UPDATE /stores/user123/dailyLedgers/2026-11-18` attempting to change `ownerId`.
12. **Unfiltered Collection List Scraping**: `LIST /stores/victim_uid/purchases` without matching `ownerId == request.auth.uid`.
