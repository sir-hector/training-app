/**
 * Strava against a real Postgres and a fake Strava (`fetch` is stubbed with
 * `FakeStrava`). Creates throwaway users and deletes them afterwards; Strava
 * rows cascade.
 */
import { randomBytes, randomInt } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import {
  coachingRelationships,
  stravaActivities,
  stravaConnections,
  users,
  workouts,
} from "@/db/schema";
import { calendarCheckins, calendarWorkouts, resolveCalendar } from "@/lib/calendar";
import { studentInsights } from "@/lib/student-insights";
import { decryptToken } from "./crypto";
import { FAKE_STRAVA_BASE, FakeStrava } from "./fake-strava";
import { REFRESH_MARGIN_MS, strava } from "./index";

const run = crypto.randomUUID().slice(0, 8);
const userA = `test-sv-a-${run}`;
const userB = `test-sv-b-${run}`;
const trainer = `test-sv-t-${run}`;
const allUsers = [userA, userB, trainer];

// Athlete ids are unique across the table; keep each run's apart.
const athleteBase = randomInt(1_000_000, 2_000_000_000);
let athleteSeq = 0;
const nextAthleteId = () => athleteBase + ++athleteSeq;

let fake: FakeStrava;

beforeAll(async () => {
  vi.stubEnv("STRAVA_CLIENT_ID", "12345");
  vi.stubEnv("STRAVA_CLIENT_SECRET", "test-client-secret");
  vi.stubEnv("STRAVA_TOKEN_KEY", randomBytes(32).toString("base64"));
  vi.stubEnv("STRAVA_API_BASE", FAKE_STRAVA_BASE);
  vi.stubEnv("AUTH_SECRET", "test-auth-secret");
  await db
    .insert(users)
    .values(allUsers.map((id) => ({ id, email: `${id}@test.invalid`, name: id })));
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await db.delete(users).where(inArray(users.id, allUsers));
});

beforeEach(async () => {
  fake = new FakeStrava(nextAthleteId());
  vi.stubGlobal("fetch", fake.fetch);
  await db.delete(stravaConnections).where(inArray(stravaConnections.userId, allUsers));
  await db.delete(stravaActivities).where(inArray(stravaActivities.userId, allUsers));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

let activitySeq = randomInt(1_000_000, 1_000_000_000) * 10;
const nextActivityId = () => ++activitySeq;

async function storedActivities(userId: string) {
  return db.select().from(stravaActivities).where(eq(stravaActivities.userId, userId));
}

async function storedConnection(userId: string) {
  const [row] = await db
    .select()
    .from(stravaConnections)
    .where(eq(stravaConnections.userId, userId));
  return row ?? null;
}

async function connect(userId: string, f: FakeStrava = fake) {
  f.codes.add(`code-${userId}`);
  return strava.connect(userId, `code-${userId}`, "read,activity:read_all");
}

describe("connect", () => {
  it("stores encrypted tokens and imports the last 30 days", async () => {
    const recent = fake.addActivity(nextActivityId(), 3, {
      name: "Tempo",
      sport_type: "TrailRun",
      distance: 10012.6,
    });
    fake.addActivity(nextActivityId(), 29);
    fake.addActivity(nextActivityId(), 45); // too old

    const { imported } = await connect(userA);
    expect(imported).toBe(2);

    const conn = await storedConnection(userA);
    expect(conn).toMatchObject({
      athleteId: fake.athlete.id,
      athleteName: "Ola Nowak",
      scope: "read,activity:read_all",
    });
    // Never in the clear, but decryptable with the key.
    expect(conn!.accessToken).not.toMatch(/^access-/);
    expect(conn!.refreshToken).not.toMatch(/^refresh-/);
    expect(fake.isAccessValid(decryptToken(conn!.accessToken))).toBe(true);
    expect(decryptToken(conn!.refreshToken)).toMatch(/^refresh-/);

    const rows = await storedActivities(userA);
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.id === recent.id)).toMatchObject({
      name: "Tempo",
      sportType: "TrailRun",
      distanceM: 10013,
      movingTimeS: 1500,
      elapsedTimeS: 1600,
      startDateLocal: recent.start_date_local.slice(0, 10),
    });

    expect(await strava.status(userA)).toMatchObject({
      athleteId: fake.athlete.id,
      athleteName: "Ola Nowak",
      activityCount: 2,
    });
    expect(await strava.status(userB)).toBeNull();
  });

  it("counts only the user's own activities", async () => {
    fake.addActivity(nextActivityId(), 1);
    await connect(userA);
    const other = new FakeStrava(nextAthleteId());
    other.addActivity(nextActivityId(), 1);
    other.addActivity(nextActivityId(), 2);
    vi.stubGlobal("fetch", other.fetch);
    await connect(userB, other);

    expect((await strava.status(userA))?.activityCount).toBe(1);
    expect((await strava.status(userB))?.activityCount).toBe(2);
  });

  it("pages through more than one page of activities", async () => {
    for (let i = 0; i < 130; i++) fake.addActivity(nextActivityId(), 1 + (i % 25));
    expect((await connect(userA)).imported).toBe(130);
    expect(await storedActivities(userA)).toHaveLength(130);
    expect(fake.calls.filter((c) => c.endsWith("/athlete/activities"))).toHaveLength(2);
  });

  it("stays connected when the first import fails", async () => {
    fake.listFails = true;
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await connect(userA)).toEqual({ imported: null });
    error.mockRestore();
    expect((await strava.status(userA))?.activityCount).toBe(0);

    fake.listFails = false;
    fake.addActivity(nextActivityId(), 1);
    expect(await strava.sync(userA)).toEqual({ imported: 1 });
  });

  it("rejects a code Strava doesn't recognise, storing nothing", async () => {
    await expect(strava.connect(userA, "forged", "activity:read_all")).rejects.toThrow();
    expect(await storedConnection(userA)).toBeNull();
  });

  it("moves a Strava account to the user who connects it last", async () => {
    fake.addActivity(nextActivityId(), 2);
    await connect(userA);
    await connect(userB);

    expect(await storedConnection(userA)).toBeNull();
    expect(await storedActivities(userA)).toHaveLength(0);
    expect((await storedConnection(userB))?.athleteId).toBe(fake.athlete.id);
    expect(await storedActivities(userB)).toHaveLength(1);
  });

  it("drops the old account's activities when a user switches Strava accounts", async () => {
    fake.addActivity(nextActivityId(), 2);
    await connect(userA);

    const other = new FakeStrava(nextAthleteId());
    other.addActivity(nextActivityId(), 1);
    vi.stubGlobal("fetch", other.fetch);
    await connect(userA, other);

    expect((await storedConnection(userA))?.athleteId).toBe(other.athlete.id);
    const rows = await storedActivities(userA);
    expect(rows.map((r) => r.id)).toEqual([...other.activities.keys()]);
  });
});

describe("token refresh", () => {
  it("refreshes and stores new tokens when the access token expires within 5 minutes", async () => {
    await connect(userA);
    const before = await storedConnection(userA);
    const soon = new Date(Date.now() + REFRESH_MARGIN_MS - 60_000);
    await db
      .update(stravaConnections)
      .set({ expiresAt: soon })
      .where(eq(stravaConnections.userId, userA));
    fake.addActivity(nextActivityId(), 1);

    expect(await strava.sync(userA)).toEqual({ imported: 1 });

    expect(fake.calls).toContain("POST /oauth/token");
    const after = await storedConnection(userA);
    expect(decryptToken(after!.accessToken)).not.toBe(decryptToken(before!.accessToken));
    expect(decryptToken(after!.refreshToken)).not.toBe(decryptToken(before!.refreshToken));
    expect(fake.isAccessValid(decryptToken(after!.accessToken))).toBe(true);
    expect(after!.expiresAt.getTime()).toBeGreaterThan(Date.now() + 60 * 60 * 1000);
  });

  it("keeps the stored token while it has more than 5 minutes left", async () => {
    await connect(userA);
    fake.calls = [];
    await strava.sync(userA);
    expect(fake.calls).not.toContain("POST /oauth/token");
  });
});

describe("sync", () => {
  it("returns null when not connected", async () => {
    expect(await strava.sync(userA)).toBeNull();
  });

  it("removes activities deleted on Strava since the last import", async () => {
    const keep = fake.addActivity(nextActivityId(), 5);
    const gone = fake.addActivity(nextActivityId(), 6);
    await connect(userA);
    fake.activities.delete(gone.id);

    await strava.sync(userA);
    expect((await storedActivities(userA)).map((r) => r.id)).toEqual([keep.id]);
  });
});

describe("webhook events", () => {
  const event = (overrides: Record<string, unknown>) => ({
    object_type: "activity",
    aspect_type: "create",
    owner_id: fake.athlete.id,
    subscription_id: 1,
    event_time: Math.floor(Date.now() / 1000),
    updates: {},
    ...overrides,
  });

  it("saves a created activity, updates it, and deletes it", async () => {
    await connect(userA);
    const a = fake.addActivity(nextActivityId(), 0, { name: "Morning Run" });

    expect(await strava.handleWebhookEvent(event({ object_id: a.id }))).toBe("saved");
    expect((await storedActivities(userA)).map((r) => r.name)).toEqual(["Morning Run"]);

    a.name = "Messy";
    expect(
      await strava.handleWebhookEvent(
        event({ object_id: a.id, aspect_type: "update", updates: { title: "Messy" } }),
      ),
    ).toBe("saved");
    expect((await storedActivities(userA)).map((r) => r.name)).toEqual(["Messy"]);

    fake.activities.delete(a.id);
    expect(await strava.handleWebhookEvent(event({ object_id: a.id, aspect_type: "delete" }))).toBe(
      "deleted",
    );
    expect(await storedActivities(userA)).toHaveLength(0);
  });

  it("re-reads from Strava, so a forged delete for a live activity changes nothing", async () => {
    const a = fake.addActivity(nextActivityId(), 1);
    await connect(userA);
    expect(await strava.handleWebhookEvent(event({ object_id: a.id, aspect_type: "delete" }))).toBe(
      "saved",
    );
    expect(await storedActivities(userA)).toHaveLength(1);
  });

  it("ignores unknown athletes, unknown kinds and junk", async () => {
    await connect(userA);
    fake.calls = [];
    expect(await strava.handleWebhookEvent(event({ object_id: 1, owner_id: 1 }))).toBe("ignored");
    expect(await strava.handleWebhookEvent(event({ object_id: 1, object_type: "club" }))).toBe(
      "ignored",
    );
    expect(await strava.handleWebhookEvent({ hello: "world" })).toBe("ignored");
    expect(await strava.handleWebhookEvent(null)).toBe("ignored");
    expect(fake.calls).toEqual([]);
  });

  it("deletes everything on deauthorization, once Strava confirms it", async () => {
    fake.addActivity(nextActivityId(), 1);
    await connect(userA);
    const deauth = event({
      object_type: "athlete",
      object_id: fake.athlete.id,
      aspect_type: "update",
      updates: { authorized: "false" },
    });

    // Forged: Strava still accepts the token.
    expect(await strava.handleWebhookEvent(deauth)).toBe("ignored");
    expect(await storedConnection(userA)).not.toBeNull();

    fake.revokeAll();
    expect(await strava.handleWebhookEvent(deauth)).toBe("disconnected");
    expect(await storedConnection(userA)).toBeNull();
    expect(await storedActivities(userA)).toHaveLength(0);
  });

  it("treats a refused refresh as a confirmed deauthorization", async () => {
    fake.addActivity(nextActivityId(), 1);
    await connect(userA);
    await db
      .update(stravaConnections)
      .set({ expiresAt: new Date() })
      .where(eq(stravaConnections.userId, userA));
    fake.revokeAll();

    const deauth = event({
      object_type: "athlete",
      object_id: fake.athlete.id,
      aspect_type: "update",
      updates: { authorized: "false" },
    });
    expect(await strava.handleWebhookEvent(deauth)).toBe("disconnected");
    expect(await storedActivities(userA)).toHaveLength(0);
  });
});

describe("disconnect", () => {
  it("revokes on Strava and deletes the connection and every activity", async () => {
    fake.addActivity(nextActivityId(), 1);
    fake.addActivity(nextActivityId(), 2);
    await connect(userA);
    const token = decryptToken((await storedConnection(userA))!.accessToken);

    expect(await strava.disconnect(userA)).toBe(true);
    expect(fake.calls).toContain("POST /oauth/deauthorize");
    expect(fake.isAccessValid(token)).toBe(false);
    expect(await storedConnection(userA)).toBeNull();
    expect(await storedActivities(userA)).toHaveLength(0);
    expect(await strava.status(userA)).toBeNull();
  });

  it("deletes our rows even when Strava's deauthorize fails", async () => {
    fake.addActivity(nextActivityId(), 1);
    await connect(userA);
    fake.deauthorizeFails = true;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    expect(await strava.disconnect(userA)).toBe(true);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
    expect(await storedConnection(userA)).toBeNull();
    expect(await storedActivities(userA)).toHaveLength(0);
  });

  it("is false when there is nothing to disconnect, and leaves other users alone", async () => {
    fake.addActivity(nextActivityId(), 1);
    await connect(userB);
    expect(await strava.disconnect(userA)).toBe(false);
    expect(await storedActivities(userB)).toHaveLength(1);
  });
});

describe("owner-only: a trainer can read none of it", () => {
  const SECRET = `Secret run ${run}`;

  beforeEach(async () => {
    await db
      .delete(coachingRelationships)
      .where(inArray(coachingRelationships.studentId, allUsers));
    await db.delete(workouts).where(inArray(workouts.userId, allUsers));
  });

  it("no trainer read path returns the student's Strava data", async () => {
    // userA is the student, with Strava connected and a workout on the calendar.
    await db.insert(coachingRelationships).values({ trainerId: trainer, studentId: userA });
    fake.addActivity(nextActivityId(), 1, { name: SECRET });
    await connect(userA);
    const today = new Date().toISOString().slice(0, 10);
    await db.insert(workouts).values({ userId: userA, createdBy: userA, date: today, type: "run" });

    // The trainer has no Strava status of their own, and no way to ask for the student's.
    expect(await strava.status(trainer)).toBeNull();

    const scope = await resolveCalendar(trainer, userA);
    expect(scope?.access).toBe("trainer");
    const from = "2000-01-01";
    const reads = await Promise.all([
      calendarWorkouts.list(scope!, from, "2100-01-01"),
      calendarCheckins.list(scope!, from, "2100-01-01"),
      studentInsights(trainer, today),
    ]);
    const seen = JSON.stringify(reads);
    expect(seen).toContain(userA); // the reads did return the student's data…
    expect(seen).not.toContain(SECRET); // …but nothing from Strava
    expect(seen).not.toContain(String(fake.athlete.id));
    expect(seen).not.toMatch(/strava/i);
  });

  it("no trainer-facing code imports lib/strava or the Strava tables", async () => {
    const root = path.resolve(__dirname, "../../..");
    const trainerPaths = [
      "src/app/app/students",
      "src/lib/student-insights",
      "src/lib/student-flags",
      "src/lib/calendar",
      "src/lib/coaching",
      "src/lib/checkins-repo",
      "src/lib/workouts-repo",
      "src/lib/events",
    ];
    const files: string[] = [];
    for (const dir of trainerPaths) {
      const entries = await readdir(path.join(root, dir), { recursive: true });
      files.push(...entries.filter((f) => /\.tsx?$/.test(f)).map((f) => path.join(root, dir, f)));
    }
    expect(files.length).toBeGreaterThan(5);
    for (const file of files) {
      const source = await readFile(file, "utf8");
      expect(source, file).not.toMatch(/lib\/strava|stravaActivities|stravaConnections|strava_/i);
    }
  });
});
