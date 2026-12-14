# Coaching, wave 2: implementation plan for #33 and #34

Planned 2026-12-12 against main at eb98207 (wave 1 merged: #32, #31, #30).

## Rules that carry over

- Migrations: both branches will generate `0007`. Merge order is #33 → #34. #34 rebases, deletes its
  generated migration, re-runs `drizzle-kit generate --name …` to get `0008`. Never hand-edit meta.
- Shared files: `src/db/schema.ts`, `src/lib/coaching/index.ts` (#33 adds functions, #34 reads),
  `src/app/app/students/page.tsx` (#33 adds a Requests section, #34 links rows), `app-nav.tsx` (#33).
- Every stale CI preview branch (`preview/pr-N`) must be deleted before re-running CI after a
  migration renumber.

## #33 Coaching requests by email (merge first)

Schema: `coaching_request_status` enum; `coaching_requests` (uuid id, student_id fk cascade,
trainer_email text lowercased with a check, status default pending, created_at, decided_at; partial
unique index on student_id where status = 'pending'; index on trainer_email; index (student_id,
created_at); check `(status = 'pending') = (decided_at is null)`).

Notifier hook `src/lib/coaching/notifier.ts`: a `CoachingNotifier` interface with `requestSent`,
`requestAccepted`, `requestDeclined`, a no-op default, and `getNotifier()`. The module calls it after
each write inside try/catch so a failing sender never breaks the action. #37 only replaces the body
of `getNotifier()`.

Module functions, acting user first: `normalizeEmail`, `REQUEST_DAILY_LIMIT = 5`,
`requestTrainer(studentId, email)` with reasons `own_email | has_trainer | rate_limited |
already_pending` (count all statuses in the last 24 h so cancel + re-request does not bypass the
limit; 23505 → already_pending; never look up the target user), `pendingRequestOf`,
`cancelRequest(studentId, id)` as one scoped UPDATE, `requestsFor(trainerUserId)` matching
`trainer_email = (select lower(email) from users where id = ?)` at view time so unregistered emails
appear after signup, `acceptRequest(trainerId, id)` as a CTE mirroring `acceptInvite` (23505 →
already_coached with the request left pending), `declineRequest`.

Actions: `sendCoachingRequest` always answers "Request sent" except for the four reasons above and
invalid format, none of which reveal whether an account exists; `cancelCoachingRequest`,
`acceptCoachingRequest`, `declineCoachingRequest`; all revalidate the `/app` layout so the badge updates.

UI: request form in Settings → Trainer only when there is no active trainer, pending card with Cancel;
Requests section above the students list with Accept/Decline; nav shows Students when the user has
students or pending requests, with a count badge that survives icon-only mode at 375px.

Tests: integration for the addressed user only can accept/decline, only the sender can cancel,
unregistered email appears after signup (uppercase variant proves lowercasing), rate limit with a
backdated row freeing a slot, race with an invite acceptance, DB rejects uppercase and two pending;
e2e desktop+mobile request → badge → accept, and cancel/decline paths.

Docs: amend the glossary (request goes to an email address) and add a line to the ADR.

## #34 Trainer plans a student's calendar (merge second, security-critical)

Migration: `workouts.created_by` text fk users set null, index, then a backfill statement appended to
the generated SQL: `UPDATE workouts SET created_by = user_id WHERE created_by IS NULL`.

Repo stays owner-scoped and dumb: `create` requires `createdBy`; `update`, `delete`, `findById` take
an optional `WorkoutScope = { createdBy?: string }` that lands in the WHERE clause. `setDone`,
`setExerciseDone`, `setFeedback` and check-ins never take a scope: owner-only by construction.

Authorization layer `src/lib/calendar/`: `resolveCalendar(viewerId, ownerId)` returns
`{ viewerId, ownerId, access }` or null (null reads as not found, never forbidden), and
`calendarWorkouts.{list,create,update,delete}(scope, …)` encode the permission table once: trainer
writes pass `{ createdBy: viewerId }`.

Actions: `createWorkout`/`updateWorkout` read a hidden `owner` field defaulting to the viewer;
`deleteWorkout(id, ownerId?)`; a `revalidateCalendar(scope)` helper also revalidates
`/app/students/{id}` and its stats when the viewer is a trainer. Owner-only actions keep their
signatures.

UI: a `CalendarProvider` context `{ ownerId, basePath, viewerId, access, creators }` with a default
equal to today's behaviour; `monthHref(basePath, …)`; `CalendarView` and `StatsView` extracted from
the pages; card shows "from {name}" on assigned workouts and hides the done checkbox for trainers;
dialog is read-only for a trainer on student-created workouts, hides mark-done and exercise ticks for
any trainer, passes `readOnly` to the feedback section; trainer check-in dots are non-interactive and
use the weight-free read. Routes `/app/students/[id]` and `[id]/stats` with the banner
"Viewing {name}'s calendar · Back to mine" and Calendar/Stats tabs; `notFound()` unless access is
trainer. Students list rows link there.

Tests: integration test for every cell of the table with users A (trainer), B (student), C
(bystander), D (another trainer) and E (D's student), including a crafted-id attempt by A on a
B-created workout, ended relationship, and A on E; repo-level `createdBy` scope test; e2e
desktop+mobile for trainer adds → student sees "from {trainer}" and marks done → trainer sees done
with no toggle, trainer gets no Save on a student-created workout, bystander gets 404. Existing suites
must pass unchanged.

Expose for #35: `plansRepo.applyToCalendar(planOwnerId, planId, startMonday, { targetUserId, createdBy })`
and `resolveCalendar`.
