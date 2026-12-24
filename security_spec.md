# Firestore Security Specification

## 1. Data Invariants
1. **Teacher Identity**: Only Google-authenticated users with `email_verified == true` and either the bootstrapped teacher email (`nguyenannhan1976@gmail.com`) or an existing `/admins/{uid}` document can create, modify, delete, or list teacher-managed resources (`/worksheets`, `/games`, `/materials`, `/sheetsConfigs`, `/shareCodes`, and all student submissions/sessions).
2. **Student Isolation**: Unauthenticated students opening a link or QR code can ONLY `get` a specific published `/worksheets/{worksheetId}`, `/games/{gameId}`, or `/shareCodes/{shareCode}` by exact ID, and `create` their own `/worksheets/{worksheetId}/submissions/{submissionId}` or `/games/{gameId}/sessions/{sessionId}` attached to an existing parent document. Students can NEVER `list` classmates' submissions, `get` other submissions, `update` scores, or `delete` records.
3. **Referential Integrity**: Every `/worksheets/{worksheetId}/submissions/{submissionId}` write MUST verify `exists(/databases/$(database)/documents/worksheets/$(worksheetId))` and `incoming().worksheetId == worksheetId`. Every `/games/{gameId}/sessions/{sessionId}` write MUST verify `exists(/databases/$(database)/documents/games/$(gameId))` and `incoming().gameId == gameId`.
4. **Immutable Ownership & Timestamps**: `ownerUid`, `id`, `worksheetId`, `gameId`, and `createdAt` (`request.time`) cannot be forged on create or altered on update.
5. **Strict Schema & Bounds**: Every document enforces strict allowed keys (`hasAll` + `hasOnly` on create; `affectedKeys().hasOnly(...)` on update), bounded string lengths, and bounded arrays.

## 2. Adversarial "Dirty Dozen" Payloads
1. **Unverified Email Admin Spoof**: `auth: { token: { email: 'nguyenannhan1976@gmail.com', email_verified: false } }` attempting to `list` `/worksheets/{wsId}/submissions` -> **PERMISSION_DENIED**.
2. **Student Listing Classmates' Submissions**: Unauthenticated or non-teacher user running `list` on `/worksheets/ws-1/submissions` or collectionGroup `submissions` -> **PERMISSION_DENIED**.
3. **Student Updating Own Score**: Student attempting `update` on `/worksheets/ws-1/submissions/sub-1` setting `score: 10, status: 'Đã đánh giá'` -> **PERMISSION_DENIED**.
4. **Student Deleting Submission**: Non-teacher attempting `delete` on `/worksheets/ws-1/submissions/sub-1` -> **PERMISSION_DENIED**.
5. **Orphaned Submission**: Student attempting `create` on `/worksheets/nonexistent-ws/submissions/sub-1` -> **PERMISSION_DENIED**.
6. **Shadow Field Injection on Submission**: Student submitting `{ ..., isTeacherApproved: true, officialScore: 10 }` or unknown key `ghostField: 1` -> **PERMISSION_DENIED**.
7. **ID Poisoning**: Attempting `create` with `submissionId` exceeding 128 chars or containing `../` or `$` -> **PERMISSION_DENIED**.
8. **Payload Size Exhaustion (DoW)**: Student submitting `studentName` with 50,000 characters or `teacherComment` with 100KB -> **PERMISSION_DENIED**.
9. **Spoofed CreatedAt Timestamp**: Student or teacher submitting `createdAt` manually set to `2020-01-01` instead of `request.time` -> **PERMISSION_DENIED**.
10. **Self-Privilege Escalation**: Non-admin authenticated user attempting `create` on `/admins/{uid}` -> **PERMISSION_DENIED**.
11. **PII / Config Exposure**: Unauthenticated user attempting `get` or `list` on `/sheetsConfigs/global` or `/materials/mat-1` -> **PERMISSION_DENIED**.
12. **Blanket Worksheet / Game Scraping**: Unauthenticated user attempting `list` on `/worksheets` or `/games` -> **PERMISSION_DENIED**.
