/**
 * Test identity for e2e runs. Instead of driving Google's OAuth screen
 * (impossible in CI), we create a user + database session directly and hand
 * the browser the session cookie. This is exactly what Auth.js does after a
 * successful Google callback, so the app code under test is unchanged and
 * nothing test-only ships to production.
 */
import { neon } from "@neondatabase/serverless";

// Stable across Playwright's main process and its workers.
export const E2E_USER_ID = `e2e-${process.env.GITHUB_RUN_ID ?? "local"}`;
/** A second user, for coaching flows. Created on demand, deleted with the first. */
export const E2E_USER2_ID = `${E2E_USER_ID}-student`;

function sql() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL must be set for e2e tests");
  return neon(url);
}

async function createSession(userId: string, name: string): Promise<string> {
  const db = sql();
  const token = crypto.randomUUID();
  const expires = new Date(Date.now() + 24 * 60 * 60 * 1000);
  await db`insert into users (id, name, email)
    values (${userId}, ${name}, ${`${userId}@test.invalid`})
    on conflict (id) do nothing`;
  // Past the first-sign-in questionnaire, with the calendar's reminder closed,
  // so specs start on the calendar. training-profile.spec.ts resets this.
  await db`insert into training_profiles (user_id, reminder_dismissed_at)
    values (${userId}, now())
    on conflict (user_id) do nothing`;
  await db`insert into sessions (session_token, user_id, expires)
    values (${token}, ${userId}, ${expires})`;
  return token;
}

export async function createTestSession(): Promise<string> {
  return createSession(E2E_USER_ID, "E2E Tester");
}

/** A session for the second user; use it with `browser.newContext({ storageState })`. */
export async function createSecondUserSession(): Promise<string> {
  return createSession(E2E_USER2_ID, "E2E Student");
}

/**
 * Playwright storage state holding the Auth.js session cookie for `token`,
 * exactly what the browser gets after a Google sign-in.
 */
export function sessionStorageState(token: string, baseURL: string) {
  const url = new URL(baseURL);
  const secure = url.protocol === "https:";
  return {
    cookies: [
      {
        // Auth.js prefixes the cookie with __Secure- on https.
        name: secure ? "__Secure-authjs.session-token" : "authjs.session-token",
        value: token,
        domain: url.hostname,
        path: "/",
        expires: Math.floor(Date.now() / 1000) + 24 * 60 * 60,
        httpOnly: true,
        secure,
        sameSite: "Lax" as const,
      },
    ],
    origins: [],
  };
}

export async function deleteTestUser(): Promise<void> {
  // Sessions, training profiles, workouts, events, plans, check-ins, invites, requests and coaching relationships cascade.
  await sql()`delete from users where id in (${E2E_USER_ID}, ${E2E_USER2_ID})`;
}

/** Start each coaching test with no relationships or invites for either e2e user. */
export async function clearTestCoaching(): Promise<void> {
  const db = sql();
  await db`delete from coaching_relationships
    where trainer_id in (${E2E_USER_ID}, ${E2E_USER2_ID})
       or student_id in (${E2E_USER_ID}, ${E2E_USER2_ID})`;
  await db`delete from coaching_invites where trainer_id in (${E2E_USER_ID}, ${E2E_USER2_ID})`;
  await db`delete from coaching_requests
    where student_id in (${E2E_USER_ID}, ${E2E_USER2_ID})
       or trainer_email in (${`${E2E_USER_ID}@test.invalid`}, ${`${E2E_USER2_ID}@test.invalid`})`;
}

/** Make the first e2e user the second one's trainer, straight in the database. */
export async function coachSecondUser(): Promise<void> {
  const db = sql();
  await db`insert into users (id, name, email)
    values (${E2E_USER2_ID}, ${"E2E Student"}, ${`${E2E_USER2_ID}@test.invalid`})
    on conflict (id) do nothing`;
  await db`insert into coaching_relationships (trainer_id, student_id)
    values (${E2E_USER_ID}, ${E2E_USER2_ID})`;
}

/** Start each test from an empty calendar for the e2e user (and the second user). */
export async function clearTestWorkouts(): Promise<void> {
  await sql()`delete from workouts where user_id in (${E2E_USER_ID}, ${E2E_USER2_ID})`;
}

/** Start each plans test with no plans for the e2e user (plan days cascade). */
export async function clearTestPlans(): Promise<void> {
  await sql()`delete from plans where user_id = ${E2E_USER_ID}`;
}

/** Start each check-in test with no daily check-ins for the e2e user (and the second user). */
export async function clearTestCheckins(): Promise<void> {
  await sql()`delete from daily_checkins where user_id in (${E2E_USER_ID}, ${E2E_USER2_ID})`;
}

/** Start each calendar feed test with the feed off for the e2e user. */
export async function clearTestCalendarFeed(): Promise<void> {
  await sql()`delete from calendar_feeds where user_id in (${E2E_USER_ID}, ${E2E_USER2_ID})`;
}

/** Put a workout straight on the e2e user's calendar; returns its id. */
export async function seedTestWorkout(input: {
  date: string;
  type: string;
  notes?: string;
  userId?: string;
  createdBy?: string;
  /** Marked done (now), with this effort as its workout feedback. */
  doneWithEffort?: number;
}): Promise<string> {
  const userId = input.userId ?? E2E_USER_ID;
  const done = input.doneWithEffort !== undefined;
  const [row] = await sql()`insert into workouts
      (user_id, created_by, date, type, notes, done, completed_at, effort)
    values (${userId}, ${input.createdBy ?? userId}, ${input.date}, ${input.type},
      ${input.notes ?? null}, ${done}, ${done ? new Date() : null}, ${input.doneWithEffort ?? null})
    returning id`;
  return row.id as string;
}

/** Start each Strava test with no Strava connection or activities for either e2e user. */
export async function clearTestStrava(): Promise<void> {
  const db = sql();
  await db`delete from strava_activities where user_id in (${E2E_USER_ID}, ${E2E_USER2_ID})`;
  await db`delete from strava_connections where user_id in (${E2E_USER_ID}, ${E2E_USER2_ID})`;
}

/** Start each events test with no events for either e2e user. */
export async function clearTestEvents(): Promise<void> {
  await sql()`delete from events where user_id in (${E2E_USER_ID}, ${E2E_USER2_ID})`;
}

/** Put an event straight on a calendar (the e2e user's by default); returns its id. */
export async function seedTestEvent(input: {
  date: string;
  name: string;
  kind?: "race" | "test" | "other";
  distanceM?: number;
  notes?: string;
  userId?: string;
}): Promise<string> {
  const [row] = await sql()`insert into events (user_id, date, name, kind, distance_m, notes)
    values (${input.userId ?? E2E_USER_ID}, ${input.date}, ${input.name},
      ${input.kind ?? "race"}::event_kind, ${input.distanceM ?? null}, ${input.notes ?? null})
    returning id`;
  return row.id as string;
}

/** Make an e2e user brand new again: no training profile, so /app opens the questionnaire. */
export async function resetTestTrainingProfile(userId: string = E2E_USER_ID): Promise<void> {
  await sql()`delete from training_profiles where user_id = ${userId}`;
}

/** Put the e2e users back past the questionnaire with the reminder closed, as sessions start. */
export async function restoreTestTrainingProfiles(): Promise<void> {
  await sql()`delete from training_profiles where user_id in (${E2E_USER_ID}, ${E2E_USER2_ID})`;
  await sql()`insert into training_profiles (user_id, reminder_dismissed_at)
    select id, now() from users where id in (${E2E_USER_ID}, ${E2E_USER2_ID})`;
}

/** Save a finished training profile straight in the database (the second user's by default). */
export async function seedTestTrainingProfile(
  profile: Record<string, unknown>,
  userId: string = E2E_USER2_ID,
): Promise<void> {
  await sql()`insert into training_profiles (user_id, profile, completed_at)
    values (${userId}, ${JSON.stringify(profile)}::jsonb, now())
    on conflict (user_id) do update set profile = excluded.profile, completed_at = now()`;
}

/** Start each AI draft test with none of today's drafts used (consent goes with the training profile row). */
export async function clearTestAiDrafts(): Promise<void> {
  await sql()`delete from ai_plan_drafts where user_id in (${E2E_USER_ID}, ${E2E_USER2_ID})`;
}
