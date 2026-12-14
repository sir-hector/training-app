# Coaching, wave 3: implementation plan for #35 and #36

Planned 2026-12-14 against main at 1b28a33 (wave 2 merged: #33, #34).

## Rules that carry over

- Only #36 has a migration; it will generate `0009_share_weight`. #35 has none, so merge order is
  #35 → #36 and no renumbering should be needed. If #36 still has to rebase over a migration, it
  deletes its generated SQL + snapshot + journal entry and re-runs `drizzle-kit generate --name …`.
- Shared files kept small: `CONTEXT.md` (both add glossary lines), `docs/adr/0001` (#36 adds
  weight-sharing line), `src/app/app/students/page.tsx` (#36 only), `src/lib/coaching/index.ts`
  (#36 only: `shareWeight`), `src/components/workouts/*` dialog (#36 only).
- Worktrees: `apply-plan` (feat/apply-plan, port 3201, Neon `dev/agent-apply-plan`), `insights`
  (feat/insights, port 3202, Neon `dev/agent-insights`). This network intercepts TLS, so node needs
  `NODE_EXTRA_CA_CERTS=/Users/karolkraus/projects/training-app-worktrees/ca-bundle.pem`.
- Delete any stale `preview/pr-N` Neon branch before re-running CI after a migration change.

## #35 Apply a plan to a student's calendar (merge first)

`plansRepo.previewApply/applyToCalendar` already take a target (`ApplyTarget = { targetUserId,
createdBy }`, landed with #34). Remaining work is authorization, actions and UI:

- Actions `previewApplyPlan(planId, startMonday, targetUserId?)` / `applyPlan(...)`: target defaults
  to the caller; otherwise `resolveCalendar(caller, target)` from `lib/calendar` must return a scope
  (owner or trainer), else "Plan not found." style answer that reveals nothing. Repo gets
  `{ targetUserId: scope.ownerId, createdBy: caller }`. Revalidate the student's calendar + stats
  routes when the target is a student (reuse `revalidateCalendar`).
- Plans page passes the active students (`coaching.studentsOf`) to `ApplyPlanDialog`; the dialog
  shows a "Whose calendar" select ("Me" + each student) only when there are students. Success copy
  names the student and links to `/app/students/{id}?month=…`; own calendar unchanged.
- Tests: integration for trainer→student (rows have `user_id = student`, `created_by = trainer`,
  duplicates matched against the student's calendar), non-student, ended student, another user's
  plan, crafted target id → nothing written. Unit for any new pure helper. E2E desktop + mobile:
  trainer applies a 1-week plan to a student, student sees assigned workouts "from {trainer}".

## #36 Trainer insights (merge second)

- Migration `coaching_relationships.share_weight boolean not null default false`. Module:
  `coaching.setShareWeight(studentId, relationshipId, value)` scoped to the student of an active
  relationship; `activeTrainerOf`/`studentsOf` views expose `shareWeight`.
- Settings → Trainer: Switch "Share body weight with {trainer}" (student side only).
- `src/lib/student-flags/` pure, unit-tested: `painReported` (pain in last 7 days),
  `readinessDropping` (avg of sleep + energy − soreness over last 3 check-ins vs previous 14-day
  average; threshold constant with a comment), `noCheckinFor5Days` (only if ≥ 1 prior check-in).
  Students list rows show this week's done/planned, last workout done, and the flags. Data loaded
  through the weight-free readiness read; one query per list, not per student, where practical.
- Student Stats tab: LoadChart (#31) + readiness trends (#32); weight chart only when
  `share_weight`. Weight must be filtered server-side: `checkinsRepo` read for a trainer returns
  `weightKg` only when the relationship shares it (integration test proves the data layer, not UI).
- Workout dialog: trainer sees feedback read-only (readOnly prop exists since #31/#34); verify no
  action path lets a trainer write feedback (already owner-only by signature; add a test).
- E2E desktop + mobile: seeded data makes each flag appear/disappear; weight hidden then shown after
  the student toggles sharing.
