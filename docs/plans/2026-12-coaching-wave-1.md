# Coaching, wave 1: implementation plan for #30, #31, #32

Scope-checked against the code on 2026-12-11. Tickets #33–#37 wait on these.

## Scope findings that change how we build

1. **Migrations collide.** `npm run db:generate` writes `drizzle/0004_*.sql`, `meta/0004_snapshot.json`
   and a journal entry. Three parallel branches would all produce `0004` with incompatible snapshots.
   Rule: merge in the order #32 → #31 → #30. Each later branch rebases on main, deletes its own
   generated `0004`/`0005` files, and re-runs `db:generate` before opening for review. Never hand-edit
   the journal or snapshots.
2. **No transactions on neon-http.** `db.transaction` throws. `acceptInvite` must claim the invite and
   insert the relationship in one SQL statement (data-modifying CTE) and map unique-violation 23505 to
   `already_coached`.
3. **Shared files across all three:** `src/db/schema.ts`, `src/app/app/actions.ts`,
   `src/app/app/page.tsx` (header is inline there), `src/components/calendar/{day-cell,month-grid,workout-card}.tsx`,
   `src/app/app/stats/page.tsx`, `e2e/test-user.ts`. Expect small conflicts; the merge order above
   keeps them one-at-a-time.
4. **No `Switch` component.** #31 needs one: `npx shadcn add switch`. #36 will reuse it.
5. **`users.name` is nullable** (Google). Every "{trainer}" / "{name}" needs an email fallback. Add one
   `displayName(user)` helper in #30 and reuse it.
6. **E2E has one user.** #30 adds `createSecondUserSession()` and `clearTestCoaching()` to
   `e2e/test-user.ts`, and uses `browser.newContext({ storageState })` for user 2. Playwright runs with
   `workers: 1`, so tests must clean relationships between runs.
7. **#31 changes #25's behaviour.** Marking done from the dialog currently closes it. For the "done"
   direction only, keep it open and show the feedback section expanded. Un-marking still closes.
8. **#36 prerequisites that #31/#32 must leave behind:** load and readiness charts as components taking
   data as props (not page-local code); a checkins read that can omit weight server-side; a read-only
   mode for the feedback section. These are cheap now and expensive later.
9. **Docs to amend when #36 lands:** ADR says trainers "see everything", but weight is opt-in. Glossary
   says a coaching request goes "to another user", but #33 sends to an email with no account yet.

## #30 Coaching relationships (merge last)

Schema: `coaching_relationships` (uuid id, trainer_id/student_id text fk users cascade, started_at,
ended_at null; partial unique index on student_id where ended_at is null; check trainer <> student;
index on trainer_id). `coaching_invites` (uuid id, trainer_id fk cascade, token_hash unique, expires_at,
used_at, used_by fk set null, created_at).

Module `src/lib/coaching/index.ts`, acting user id first everywhere:

- `createInvite(trainerId) -> { token, expiresAt }`: 32 random bytes base64url, store sha256 only.
- `previewInvite(viewerId, token)`: not in the ticket, needed so the invite page can show the trainer
  and errors without consuming the token.
- `acceptInvite(userId, token) -> { ok } | { ok: false, reason: not_found|expired|used|own_link|already_coached }`.
- `activeTrainerOf`, `studentsOf`, `endRelationship(userId, relId)` (UPDATE … WHERE ended_at IS NULL
  AND (trainer_id = ? OR student_id = ?)), `history(userId)`, `calendarAccess(viewerId, ownerId)`.

Actions: `src/app/app/settings/actions.ts` (`createInviteLink` builds the URL from `AUTH_URL` only,
never from request headers, and throws if unset; `endCoaching`),
`src/app/invite/[token]/actions.ts` (`acceptInvite`, redirects to settings).

UI: `/app/settings` (Trainer section, past trainers, Create invite link with copy + expiry),
`/app/students` (empty state, not 404, when no students), `/invite/[token]` outside `/app` so the
proxy matcher does not apply; signed-out users get `SignInButton callbackUrl`. Decline is navigation
only, no write. `AppNav`: add `settings` and `students` sections; make it a small async server wrapper
that computes `hasStudents` itself so the four existing pages don't each need a new query.

Tests: unit for token generation/hash; integration with users A, B, C covering every error reason,
both sides ending, history, `calendarAccess` before/during/after, and C unable to end or read A↔B;
e2e `coaching.spec.ts` on desktop + mobile: invite → accept → both pages show it → end → gone.

## #31 Workout feedback (merge second)

Schema: nullable `effort`, `actual_duration_min`, `pain` (not null default false), `pain_location`,
`feedback_note` on `workouts`; checks `effort between 1 and 10`, `actual_duration_min between 1 and 1440`.

Pure module `src/lib/workout-feedback/`: zod schema, `EMPTY_FEEDBACK`, `parseFeedbackForm`; pain
off forces location null.

Repo: `setFeedback(userId, id, feedback)` as a single UPDATE with `user_id = ? AND id = ? AND done = true`,
returns null for both "not yours" and "not done". Un-marking done keeps feedback.

Action: `saveWorkoutFeedback(prev, formData)` with `useActionState`. UI: new
`workout-feedback-section.tsx` inside the existing dialog form using per-button `formAction` to avoid
nested forms. Effort as a radiogroup of ten buttons with "easy"/"max" labels, duration input, Switch
revealing location, note, own Save button, inline "Saved". Card: effort badge and red pain dot with
accessible labels, also appended to the edit button's aria-label.

Stats: `weeklyTrainingLoad(workouts, range)` returning `load: number | null` per week (null = gap) and
`loadSpike(weeks, { threshold: 1.3 })` where the baseline is the mean of the previous four non-null
weeks. `LoadChart` component cloned from `weekly-chart.tsx`, gaps draw nothing and show "–" in the
table; warning as `role="status"` above it.

Tests: unit for load buckets, gaps, spike at 1.4× / none at 1.2× / null baseline; integration for
round-trip, clear, not-done, other user, DB check on effort 11; e2e mark done → section expanded → save
→ reload shows badge; extend `stats.spec.ts` seed to assert the "100%" warning.

## #32 Daily check-in (merge first)

Schema: `daily_checkins` (uuid id, user_id fk cascade, date, weight_kg numeric(5,1) mode number,
sleep/energy/soreness smallint, created_at, updated_at with `$onUpdate`); unique (user_id, date);
range checks; check at least one value not null.

Repo `src/lib/checkins-repo/`: `upsert` via `onConflictDoUpdate` writing all four columns so edits can
clear a value; `get`, `listByDateRange` (asc), `delete`. Add a `select` option or a second read that
omits `weight_kg`, for #36.

Pure `src/lib/checkin-form/` (zod, `SCALE_LABELS`, `parseCheckinForm`) and `src/lib/checkin-stats/`
(`rollingAverage` calendar-day window of 7, `trend` last 7 vs previous 7 with ±0.25 flat band,
`seriesOf`).

Actions in `src/app/app/actions.ts`: `saveCheckin` (rejects dates after `getToday()`), `deleteCheckin`.

UI: `checkin-button.tsx` in the calendar header (icon-only below `sm`), `checkin-dialog.tsx` with
a date input (defaults to today, `max` = today, so past days can be recorded or edited from the
header), three radiogroups of five labelled buttons and a weight input, "Remove check-in" when editing;
changing the date reloads that day's values (server action `getCheckin(date)` or prefetch the grid range);
`day-cell.tsx` renders a dot button with `stopPropagation` that opens that day's check-in, and appends
", checked in" to the gridcell label. Stats: `weight-chart.tsx` (points + 7-day average, table
alternative) and `readiness-chart.tsx` ×3 with trend text, shared `line-path.ts`; empty state links
to the calendar.

Tests: unit for both pure modules; integration for upsert/update/clear, range, delete, DB checks,
cross-user get/list/delete/upsert isolation, cascade; e2e `checkins.spec.ts` on both projects: check in
→ dot → reload prefilled → edit; seeded 10 days → stats chart labels and table.

## Decisions (Karol, 2026-12-11)

- #31: feedback survives un-marking done. Unticking one exercise un-marks a strength workout, so a
  wipe would lose data on a mis-tap. Hidden feedback has no visible effect until re-marked done.
- #32: past days are editable via a date field in the check-in dialog, capped at today.
- #30: invite URLs come from `AUTH_URL`, never request headers (host-header injection).
