<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/brand/logo-mark-on-dark.svg">
  <img src="docs/brand/logo-mark.svg" alt="" width="72" height="72">
</picture>

# Inlane

[![CI](https://github.com/sir-hector/training-app/actions/workflows/ci.yml/badge.svg)](https://github.com/sir-hector/training-app/actions/workflows/ci.yml)
[![Deploy](https://github.com/sir-hector/training-app/actions/workflows/deploy.yml/badge.svg)](https://github.com/sir-hector/training-app/actions/workflows/deploy.yml)
[![E2E on Neon branch](https://github.com/sir-hector/training-app/actions/workflows/neon-branch.yml/badge.svg)](https://github.com/sir-hector/training-app/actions/workflows/neon-branch.yml)

Inlane is a private, calendar-based training planner. Plan workouts on a month grid, tick them off as you do them, and check your plan from any device.

**Try it live: [training-app-hector.fly.dev](https://training-app-hector.fly.dev)** (sign in with Google; your calendar is private to your account).

![Calendar with a two-week training block](docs/screenshots/calendar-populated.png)

| Dark mode follows your OS                        | Editing a workout                                | On a phone                                      |
| ------------------------------------------------ | ------------------------------------------------ | ----------------------------------------------- |
| ![Dark mode](docs/screenshots/calendar-dark.png) | ![Edit dialog](docs/screenshots/edit-dialog.png) | ![Mobile](docs/screenshots/calendar-mobile.png) |

<details>
<summary>Empty month and sign-in screen</summary>

![Empty month](docs/screenshots/calendar-empty.png)
![Sign in](docs/screenshots/sign-in.png)

</details>

## Features

- **Month calendar** with Monday-first weeks, today highlighted, and prev/next navigation (`/app?month=YYYY-MM`, so months are bookmarkable)
- **Add workouts** to any day: nine types (gym, run, bike, intervals, tempo, long run, strength, mobility, other) plus free-text notes
- **Structured workouts** (optional): exercises with sets, reps and weight for gym/strength; repeats with distance, time, pace and rest for intervals/tempo; target distance, duration or pace for runs and rides. Cards show a short summary such as `3 ex · 12 sets`, `6×800m` or `18 km`
- **Plan templates** (`/app/plans`): build a reusable multi-week program (1–26 weeks) on a week-by-week grid, with the same type, notes and structure fields as calendar workouts and several workouts per day if you like. **Apply to calendar** picks a start date (snapped to that week's Monday), or **ends on an event**: pick an upcoming event (a trainer picks from their student's, read-only) and the plan's last week is the event's week, leaving out workouts after it; a plan longer than the time left is refused unless you start this Monday instead, dropping its first weeks. It previews the date range and workout count, then adds every workout in one atomic insert and links to that month
- **Mark done** straight from the calendar; done workouts fade and strike through, and the completion time is recorded
- **Tick off exercises** in gym/strength workouts: the edit dialog lists each exercise with a compact set summary (`3 × 5 @ 80 kg`) and a checkbox that saves at once. Ticking the last exercise marks the workout done; unticking one reopens it (marking the whole workout done or not done leaves the ticks alone). Cards show progress such as `2/3 ex · 9 sets`. Ticks belong to calendar workouts only: plan templates never carry them and applied plans start unticked
- **Edit and delete**, including moving a workout to another date; delete asks for confirmation
- **Stats** (`/app/stats`): this week's done / planned, the last 4 weeks' completion rate, your current weekly streak, a 12-week planned-vs-done chart (inline SVG with a table view) and a breakdown by workout type. Workouts from today on never count as missed
- **Calendar subscription** (Settings): a private iCal URL (`/api/calendar/<token>`) for Google Calendar, Apple Calendar or Outlook, with your workouts from 90 days back to a year ahead as all-day events, assigned workouts included. The URL is shown once (the database keeps only its SHA-256), can be reset (the old URL 404s at once) or turned off, and never carries workout feedback or check-ins
- **Training profile** (`/app/training-profile`): a short step-by-step questionnaire after the first sign-in (goal, current state, weekly availability), skippable at any point; until it's finished the calendar shows a dismissible reminder. Editable from Settings; an active trainer sees it read-only on the student's page
- **Draft a plan with AI** (`/app/plans/draft`, optional, see [AI plan drafts](#ai-plan-drafts)): from your training profile, an AI drafts a multi-week plan (up to 16 weeks; a race goal's plan ends in the race's week). After a one-time consent screen that says what is sent and to whom, the draft streams its progress and opens in the plan editor marked "Drafted by AI — review before applying"; you edit it and apply it like any plan. Five drafts a day; nothing reaches the calendar on its own
- **Optimistic UI**: changes appear instantly and reconcile with the server
- **Google sign-in** with database sessions; every query is scoped to the signed-in user
- **Strava** (optional, see [Strava](#strava)): connect in Settings to import your last 30 days of activities and keep them in sync. Visible only to you, never to your trainer. A matching activity shows up on your workout as a **Strava suggestion**: **Use this** marks it done and fills duration and distance (keeping anything you already entered); an activity with no matching workout gets a quiet chip on its day to **Add as done workout**

See [`PRD.md`](./PRD.md) for the full design record and the reasoning behind each choice.

## Stack

| Layer         | Choice                                                                           |
| ------------- | -------------------------------------------------------------------------------- |
| Framework     | **Next.js 16** (App Router, Server Actions) + **React 19** + **TypeScript**      |
| UI            | **Tailwind CSS v4** + **shadcn/ui** on Base UI; **Bricolage Grotesque** typeface |
| Auth          | **Auth.js v5**, Google OAuth, database sessions                                  |
| Database      | **Neon Postgres** (serverless) + **Drizzle ORM**, migrations checked in          |
| Testing       | **Vitest** (unit + integration against a real Neon branch), **Playwright** (e2e) |
| Hosting       | **Fly.io** (Docker, standalone Next.js output)                                   |
| CI/CD         | **GitHub Actions**: checks on every PR, a Neon branch per PR, deploy on merge    |
| Observability | **Sentry**                                                                       |

### How the code is organised

- **`src/lib/calendar-grid`**: pure function that builds the 6×7 month grid. No I/O, fully unit-tested.
- **`src/lib/workout-stats`**: pure stats over a list of workouts: Monday-start weekly buckets, totals, completion rate and streak. "Today" is passed in, never read from the clock. Fully unit-tested.
- **`src/lib/workout-types`**: the single source of truth for workout types: DB enum, validation, labels, colors (cards and charts) and icons.
- **`src/lib/workout-structure`**: Zod schema, limits, `summarize()` and form-draft helpers for workout structure. Pure, so plan templates can reuse it; the matching editor is `src/components/workout-structure/structure-editor.tsx`.
- **`src/lib/plan-dates`**: pure date math for plans: Monday validation and snapping, `start + weekIndex × 7 + dayOfWeek`, and the covered range. UTC arithmetic, fully unit-tested.
- **`src/lib/workout-form`**: pure server-side parsing of a workout form (type, notes, structure JSON), shared by the calendar and plan-day actions.
- **`src/lib/plans-repo`**: the only module that touches `plans` and `plan_days`. Same rule as `workouts-repo`: **every method takes `userId` first**; plan days are scoped through their plan, and someone else's plan behaves as missing. `applyToCalendar` writes all workouts in a single multi-row `INSERT`, so it's all or nothing (the `neon-http` driver has no interactive transactions; shrinking a plan uses `db.batch`, which runs in one transaction).
- **`src/lib/ical`**: a small, dependency-free RFC 5545 writer (escaping, 75-octet folding on UTF-8 boundaries, all-day events) and the workout-to-event mapping. Pure, fully unit-tested. **`src/lib/calendar-feed`** stores feed tokens (hashed) and builds a user's feed; `src/app/api/calendar/[token]/route.ts` serves it without a session.
- **`src/lib/workouts-repo`**: the only module that touches the `workouts` table. **Every method takes `userId` first**, so no code path can read or change another user's data. Integration tests guard this.
- **`src/lib/ai`**: provider-agnostic plan drafting. `draftPlan(profile, race, options)` builds a request of training data only (`request.ts`), a prompt (`prompt.ts`), asks a `PlanDraftProvider`, and checks the reply in code (`validate.ts`: the workout-structure schemas, available weekdays, sessions per sport, minutes per day), retrying once with the problems fed back. Providers: Gemini (`gemini.ts`, the only file that imports the Google SDK) and a deterministic fake (`fake.ts`). **`src/lib/plan-drafts`** adds consent, the daily limit and saving the draft as a plan; `src/app/app/api/plan-drafts/route.ts` streams a draft's progress.
- **`src/lib/training-profile`**: the training profile's Zod schema, choices and limits (`schema.ts`, pure and the input for plan drafting), questionnaire draft helpers (`form.ts`), and its data access (`index.ts`): owner writes, active trainer reads.
- **`src/app/app/actions.ts`** and **`src/app/app/plans/actions.ts`**: server actions. Each resolves `auth()` first, validates with Zod, then calls the repo.
- **`src/components/calendar`**: `MonthGrid`, `DayCell`, `WorkoutCard`, `WorkoutDialog`. Display and interaction only.
- **`src/components/plans`**: `PlanGrid` (week-by-week editor), `PlanDayDialog`, `PlanSettings`, `ApplyPlanDialog`, `CreatePlanForm`. `src/components/workout-form` holds the type/notes/structure fields both dialogs share; `src/components/app-nav.tsx` is the header navigation.
- **`src/components/stats`**: `StatTile`, `WeeklyChart` (server-rendered SVG, no chart library), `TypeBreakdown`.

## Local development

Requirements: **Node.js 22**, **npm 10**, a free [Neon](https://neon.tech) project, and a Google OAuth client.

```bash
npm install
cp .env.example .env.local   # fill it in, see below
npm run db:migrate           # create tables on your Neon branch
npm run dev                  # http://localhost:3000
```

### One-time setup

1. **Neon**: create a project, then copy the **pooled** connection string for the `neondb_owner` role into `DATABASE_URL`. (The Data API's `authenticator` role can't create tables.) A personal branch like `dev/<you>` keeps local data separate from production.
2. **Google OAuth**: in Google Cloud Console create an OAuth 2.0 Client ID (Web application) with the redirect URI `http://localhost:3000/api/auth/callback/google`. Put the ID and secret in `AUTH_GOOGLE_ID` / `AUTH_GOOGLE_SECRET`.
3. **Auth secret**: `npx auth secret` writes a random `AUTH_SECRET` into `.env.local`.

### Database changes

Edit `src/db/schema.ts`, then:

```bash
npm run db:generate   # writes a new SQL migration under drizzle/
npm run db:migrate    # applies pending migrations to DATABASE_URL
npm run db:studio     # browse the DB in Drizzle Studio
```

Commit the generated migration. CI applies it to a throwaway Neon branch for every PR, and the deploy workflow applies it to production before the new image goes live.

### Scripts

| Command                    | What it does                                                   |
| -------------------------- | -------------------------------------------------------------- |
| `npm run dev`              | Next.js dev server (Turbopack)                                 |
| `npm run build` / `start`  | Production build / serve it                                    |
| `npm run typecheck`        | `tsc --noEmit`                                                 |
| `npm run lint`             | ESLint                                                         |
| `npm run format[:check]`   | Prettier write / verify                                        |
| `npm test`                 | Vitest unit tests (pure modules, no DB)                        |
| `npm run test:integration` | Vitest integration tests against `DATABASE_URL`                |
| `npm run test:e2e`         | Playwright golden path (desktop + phone) against a running app |
| `npm run screenshots`      | Regenerate the README screenshots with a throwaway demo user   |
| `npm run db:generate`      | Drizzle: generate a migration from the schema                  |
| `npm run db:migrate`       | Drizzle: apply migrations to `DATABASE_URL`                    |
| `npm run db:studio`        | Drizzle Studio                                                 |

## Testing

- **Unit** (`npm test`): the calendar grid (padding days, Monday-start months, leap years, year boundaries) workout stats (week bucketing across month and year boundaries, completion rate, future workouts never missed, streaks), plan date math (Monday snapping, leap days, DST weeks) and workout form parsing.
- **Integration** (`npm run test:integration`): `workouts-repo` against a real Postgres. Round-trips, done/undone timestamps, and **cross-user isolation**: user A can never list, update, toggle or delete user B's workouts. `plans-repo`: plan CRUD, shrinking a plan, several workouts per day, `applyToCalendar` creating the right dates, types, notes and structures, and cross-user refusal for every method, including applying someone else's plan (nothing is inserted).
- **End-to-end** (`npm run test:e2e`): Playwright drives the golden path on desktop and a phone viewport. It opens the calendar, adds a workout through the dialog, marks it done, reloads, and checks it's still done. A second spec seeds done and not-done workouts and checks the stats tiles, weekly table and type breakdown. The plans spec builds a 2-week plan with three workouts, applies it from a Wednesday (snapped to Monday 2 Feb 2032) and checks each workout landed on the right calendar day. Both check that anonymous visitors are redirected.

  Google's consent screen can't run in CI, so the test creates a user and a database session directly and sets the session cookie. That's exactly the state Auth.js produces after a real Google callback, so no test-only code ships to production. See `e2e/test-user.ts`.

Every PR runs all three: unit tests in `ci.yml`, and integration + e2e in `neon-branch.yml` against a fresh Neon branch (`preview/pr-<n>`) that is deleted when the PR closes.

## Deployment

Prod deploys are triggered by pushes to `main` via [`.github/workflows/deploy.yml`](./.github/workflows/deploy.yml). The workflow uses `flyctl deploy --remote-only`, so no Docker daemon is needed on GitHub runners.

### GitHub Actions secrets required for deploy

Set these under **Settings → Secrets and variables → Actions** on the repo:

| Secret                   | Where to get it                                                          |
| ------------------------ | ------------------------------------------------------------------------ |
| `FLY_API_TOKEN`          | `flyctl auth token` after `flyctl auth login`                            |
| `NEXT_PUBLIC_SENTRY_DSN` | Sentry → Settings → Projects → training-app → Client Keys (DSN)          |
| `SENTRY_AUTH_TOKEN`      | Sentry → Settings → Auth Tokens (scopes: `project:releases`, `org:read`) |
| `SENTRY_ORG`             | Your Sentry org slug                                                     |
| `SENTRY_PROJECT`         | `training-app`                                                           |
| `DATABASE_URL`           | Neon → `main` branch → pooled connection string (used to migrate prod)   |
| `NEON_API_KEY`           | Neon → Account settings → API keys (used for per-PR branches)            |

And one **repository variable** (not secret): `NEON_PROJECT_ID` — Neon → project → Settings → General.

### Fly.io runtime secrets

The app reads these at runtime (not build time), so set them once with `flyctl secrets set`:

```bash
flyctl secrets set -a training-app-hector \
  DATABASE_URL=<neon main pooled url> \
  AUTH_SECRET=<openssl rand -base64 32> \
  AUTH_GOOGLE_ID=<google client id> \
  AUTH_GOOGLE_SECRET=<google client secret> \
  AUTH_TRUST_HOST=true
```

`AUTH_URL` is not a secret and lives in `fly.toml` under `[env]`.

The Google OAuth client also needs `https://training-app-hector.fly.dev/api/auth/callback/google` as an authorised redirect URI.

### First-time Fly.io setup

Once, from your local machine after `flyctl auth login`:

```bash
# Reserve the app name in your Fly account (uses the checked-in fly.toml)
flyctl launch --no-deploy --copy-config --name training-app-hector

# Optional: set runtime secrets that don't need to be build args
flyctl secrets set NEXT_PUBLIC_APP_ENV=production

# Deploy the first time manually to prove the pipeline works end-to-end
flyctl deploy --remote-only \
  --build-arg NEXT_PUBLIC_SENTRY_DSN=<your-dsn> \
  --build-arg SENTRY_AUTH_TOKEN=<your-token> \
  --build-arg SENTRY_ORG=<your-org-slug> \
  --build-arg SENTRY_PROJECT=training-app
```

After that, `git push origin main` triggers deploys via GitHub Actions.

## Strava

Users can connect their Strava account in **Settings** to keep a private copy of their recent
activities (Garmin and other devices reach the app by syncing to Strava first). Strava's API
agreement allows showing a user's Strava data **only to that user**, so nothing a trainer sees
reads the Strava tables, and everything stored is deleted when the user disconnects or removes the
app on Strava. The code is in `src/lib/strava` (owner-only by construction) and the routes in
`src/app/api/strava/`.

The Strava card stays hidden, and the Strava routes refuse every request, until `STRAVA_CLIENT_ID`
(and, for the webhook check, `STRAVA_WEBHOOK_VERIFY_TOKEN`) is set, so the app runs fine without
any of this.

| Variable                      | What it is                                                                                   |
| ----------------------------- | -------------------------------------------------------------------------------------------- |
| `STRAVA_CLIENT_ID`            | Client ID of the Strava API app (strava.com/settings/api). Turns the integration on.         |
| `STRAVA_CLIENT_SECRET`        | Client Secret of that app.                                                                   |
| `STRAVA_TOKEN_KEY`            | 32 random bytes, base64 (`openssl rand -base64 32`). Encrypts stored tokens (AES-256-GCM).   |
| `STRAVA_WEBHOOK_VERIFY_TOKEN` | Any random string (`openssl rand -hex 16`). Strava echoes it when the webhook is subscribed. |
| `STRAVA_API_BASE`             | Optional, default `https://www.strava.com`. Tests point it at a stub.                        |

The OAuth state is signed with `AUTH_SECRET`; the callback URL is `${AUTH_URL}/api/strava/callback`,
so the Strava app's **Authorization Callback Domain** must be the production host
(`training-app-hector.fly.dev`; `localhost` also works for local testing).

```bash
flyctl secrets set -a training-app-hector \
  STRAVA_CLIENT_ID=<client id> \
  STRAVA_CLIENT_SECRET=<client secret> \
  STRAVA_TOKEN_KEY="$(openssl rand -base64 32)" \
  STRAVA_WEBHOOK_VERIFY_TOKEN="$(openssl rand -hex 16)"
```

Once the app is deployed with those set, create the webhook subscription (one per Strava app,
once). Strava immediately calls `GET /api/strava/webhook` to check the verify token, so the
deployed app must already have the same `STRAVA_WEBHOOK_VERIFY_TOKEN`:

```bash
curl -X POST https://www.strava.com/api/v3/push_subscriptions \
  -F client_id=$STRAVA_CLIENT_ID \
  -F client_secret=$STRAVA_CLIENT_SECRET \
  -F callback_url=https://training-app-hector.fly.dev/api/strava/webhook \
  -F verify_token=$STRAVA_WEBHOOK_VERIFY_TOKEN

# Check it (or find its id to delete it with DELETE .../push_subscriptions/<id>):
curl -G https://www.strava.com/api/v3/push_subscriptions \
  -d client_id=$STRAVA_CLIENT_ID -d client_secret=$STRAVA_CLIENT_SECRET
```

Webhook events are acted on only after re-reading Strava with the athlete's own token (Strava
doesn't sign events): a created or updated activity is fetched and stored, one Strava no longer has
is deleted, and an `athlete` event with `authorized: "false"` deletes the connection and its
activities once Strava rejects the stored token. "Sync now" re-imports the last 30 days.

**Suggestions** (`src/lib/strava/match`, `src/lib/strava/suggestions`): an unlinked activity
matches a workout on the same local day whose type its sport maps to (runs → run, long run, tempo,
intervals; rides → bike; weight training, CrossFit, workout → gym, strength; yoga, Pilates →
mobility; anything else → other). Only the owner's calendar page loads them, and every query puts
"viewer is the owner" in its WHERE clause. Confirming one links the activity
(`strava_activities.workout_id`), so it is never suggested again, and turns its moving time and
distance into the workout's own feedback: the trainer sees those values like any other feedback,
never the activity.

Tests never reach Strava: integration tests stub `fetch` with an in-memory Strava
(`src/lib/strava/fake-strava.ts`), and the e2e suite starts a second server with fake `STRAVA_*`
values (see `e2e/strava-server.ts`) and seeds a connection straight into the database.

## Email

Coaching requests send short emails through [Resend](https://resend.com): to the addressee when a
request arrives (link to Students), and to the student when it is accepted or declined (link to
Settings). The sender is in `src/lib/email`, the messages in `src/lib/coaching/emails.ts`. Emails
go out after the response (Next's `after`), so a slow or failing send never delays or fails the
action; failures are logged and reported to Sentry.

Without `RESEND_API_KEY` nothing is sent: each would-be email is logged as
`[email] not sent (RESEND_API_KEY is unset): to=… subject=…`. Local dev, CI and e2e run like this,
so keep the key out of `.env.local` unless you mean to send real mail, and out of GitHub secrets.

| Variable         | What it is                                                                                      |
| ---------------- | ----------------------------------------------------------------------------------------------- |
| `RESEND_API_KEY` | Resend → API Keys, "Sending access" for the verified domain. Turns sending on.                  |
| `EMAIL_FROM`     | Sender on the verified domain, e.g. `Inlane <noreply@mail.example.com>`. Required with the key. |

Links in emails are built from `AUTH_URL`.

```bash
flyctl secrets set -a training-app-hector \
  RESEND_API_KEY=<resend api key> \
  EMAIL_FROM="Inlane <noreply@mail.example.com>"
```

## AI plan drafts

"Draft a plan with AI" turns the user's training profile into a plan through Google's Gemini API on
its free tier, with the official [Google Gen AI SDK](https://www.npmjs.com/package/@google/genai)
(`src/lib/ai/gemini.ts`). The provider sits behind one interface, so another one (Claude, say) is a
new file in `src/lib/ai` and a value of `AI_PROVIDER`.

**Privacy.** The prompt holds training data only: goal kind and target, experience, running numbers,
lifts, limitations text, available days and minutes, sessions per sport, equipment, and for a race
goal its distance and weekday. Never the user's name, email or id, and never event names or dates.
`src/lib/ai/prompt.test.ts` guards this. Google may use free-tier prompts to improve its products,
which the one-time consent screen says before the first draft.

**Checks.** The reply must parse with the plan-day and workout-structure Zod schemas, put sessions
only on available weekdays, match the profile's sessions per sport every week (a race week may hold
fewer, none on or after race day), and keep each day within its minutes. A bad reply is sent back
once with the problems listed; a second bad one is an error. Each user gets 5 drafts a day (their
calendar day); a draft Google couldn't answer (quota, outage) doesn't count, and a rate limit shows
as "The AI's free quota is used up for the moment".

Without `GEMINI_API_KEY` a deterministic fake drafts instead (`src/lib/ai/fake.ts`), so dev, CI and
e2e never call Google. In production (`NEXT_PUBLIC_APP_ENV=production`) drafting stays hidden until
the key is set, rather than passing a fake plan off as an AI one.

| Variable         | What it is                                                                                        |
| ---------------- | ------------------------------------------------------------------------------------------------- |
| `GEMINI_API_KEY` | Google AI Studio → Get API key (free tier, no billing needed). Turns Gemini drafting on.          |
| `GEMINI_MODEL`   | Optional, default `gemini-3.8-flash`. Any Gemini model with structured output, e.g. a Flash-Lite. |
| `AI_PROVIDER`    | Optional: `gemini` or `fake`. Unset picks Gemini when the key is set, else the fake.              |

```bash
flyctl secrets set -a training-app-hector GEMINI_API_KEY=<ai studio api key>
```

## Project layout

```
src/
  app/
    page.tsx              # Landing / sign-in
    app/                  # Protected calendar (page + server actions)
      stats/              # Protected stats page
      plans/              # Plan list, plan editor ([id]), AI draft (draft/), plan server actions
      api/plan-drafts/    # Streams an AI draft's progress
    api/auth/             # Auth.js route handler
  auth.ts                 # Auth.js config: auth(), signIn, signOut
  proxy.ts                # Route guard for /app/* (optimistic; pages re-check)
  db/                     # Drizzle client + schema
  lib/
    ai/                   # Provider-agnostic AI plan drafting (Gemini, fake) + unit tests
    calendar-grid/        # Pure month-grid builder + unit tests
    plan-dates/           # Pure plan date math (Monday start, day offsets) + unit tests
    plan-drafts/          # AI draft consent, daily limit, saving + integration tests
    plans-repo/           # User-scoped plan templates + integration tests
    workout-form/         # Shared server-side workout form parsing + unit tests
    workout-stats/        # Pure weekly stats, completion rate, streak + unit tests
    workout-types/        # Workout type metadata (single source of truth)
    workouts-repo/        # User-scoped data access + integration tests
    workout-structure/    # Structure schema, summaries, form drafts
  components/
    calendar/             # MonthGrid, DayCell, WorkoutCard, WorkoutDialog
    plans/                # PlanGrid, PlanDayDialog, PlanSettings, ApplyPlanDialog
    workout-form/         # Type/notes/structure fields shared by both dialogs
    workout-structure/    # StructureEditor
    stats/                # StatTile, WeeklyChart, TypeBreakdown
    ui/                   # shadcn primitives
e2e/                      # Playwright golden path + session seeding
drizzle/                  # SQL migrations (generated, checked in)
scripts/                  # README screenshot generator
docs/screenshots/         # Images used in this README
.github/workflows/
  ci.yml                  # Typecheck, lint, format, unit tests
  neon-branch.yml         # Per-PR Neon branch: migrate, integration, e2e
  deploy.yml              # Migrate prod, then deploy to Fly on merge to main
```
