# Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. Every document under `/users/{userId}/private/profile` and `/users/{userId}/progress/state` belongs strictly to a single authenticated, email-verified user (`request.auth.uid == userId && request.auth.token.email_verified == true`).
2. `userId` and `docId` must match `^[a-zA-Z0-9_\-]+$` and be at most 128 characters.
3. Collection-wide listing (`allow list`) is explicitly denied (`false`).
4. `uid` and `createdAt` are immutable once created; `createdAt` and `updatedAt` must equal `request.time`.
5. No arbitrary fields (`hasOnly(...)`) and all numbers/strings/lists/maps are strictly bounded.

## 2. Dirty Dozen Adversarial Payloads (Expected: PERMISSION_DENIED)
1. Unauthenticated read of `/users/u1/progress/state`.
2. Unverified email (`email_verified: false`) writing `/users/u1/progress/state`.
3. Cross-user read: User `u2` reading `/users/u1/private/profile`.
4. Cross-user write: User `u1` creating `/users/u2/progress/state` with `uid: 'u1'`.
5. UID spoofing inside payload: User `u1` writing `/users/u1/progress/state` with `uid: 'u2'`.
6. Ghost/shadow field injection: adding `isAdmin: true` or `role: 'admin'` to create/update payload.
7. Oversized path ID (> 128 chars) or invalid path chars (`/users/u1$bad/progress/state`).
8. Invalid `currentLevel: 'Z9'` or `currentTab: 'admin'`.
9. Negative or unbounded `xp: -50` or `xp: 999999999`.
10. Client-forged `createdAt` / `updatedAt` timestamp not equal to `request.time`.
11. Mutating immutable `uid` or `createdAt` during update.
12. Deleting `/users/u1/progress/state` or `/users/u1/private/profile`.
