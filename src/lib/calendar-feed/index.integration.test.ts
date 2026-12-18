/**
 * Integration tests against a real Postgres (see workouts-repo's test).
 * User A coaches user B; C is a bystander. All three are throwaway and
 * deleted afterwards; feeds, workouts and relationships cascade.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { calendarFeeds, coachingRelationships, users } from "@/db/schema";
import { generateToken, hashToken } from "@/lib/coaching/token";
import { eventsRepo } from "@/lib/events";
import { workoutsRepo } from "@/lib/workouts-repo";
import { calendarFeedsRepo, feedForToken } from "./index";

const run = crypto.randomUUID().slice(0, 8);
const userA = `test-fa-${run}`;
const userB = `test-fb-${run}`;
const userC = `test-fc-${run}`;
const all = [userA, userB, userC];

const host = "feed.test";
const now = new Date("2026-06-15T12:00:00Z");

beforeAll(async () => {
  await db.insert(users).values([
    { id: userA, email: `${userA}@test.invalid`, name: "Trainer A" },
    { id: userB, email: `${userB}@test.invalid`, name: "Student B" },
    { id: userC, email: `${userC}@test.invalid`, name: "User C" },
  ]);
  await db.insert(coachingRelationships).values({ trainerId: userA, studentId: userB });
});

afterAll(async () => {
  await db.delete(users).where(inArray(users.id, all));
});

beforeEach(async () => {
  await db.delete(calendarFeeds).where(inArray(calendarFeeds.userId, all));
});

/** UIDs of the events in an iCal document, without the host. */
function uids(ics: string): string[] {
  return [...ics.matchAll(/^UID:(.+)@feed\.test\r$/gm)].map((m) => m[1]);
}

describe("calendarFeedsRepo", () => {
  it("create returns a token once and stores only its hash", async () => {
    expect(await calendarFeedsRepo.status(userA)).toBeNull();

    const token = await calendarFeedsRepo.create(userA);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await calendarFeedsRepo.findUserByToken(token)).toBe(userA);
    expect(await calendarFeedsRepo.status(userA)).toEqual({ createdAt: expect.any(Date) });

    const [row] = await db.select().from(calendarFeeds).where(eq(calendarFeeds.userId, userA));
    expect(row.tokenHash).toBe(hashToken(token!));
    expect(row.tokenHash).not.toContain(token!);

    // A second create doesn't replace the link the user may already have subscribed to.
    expect(await calendarFeedsRepo.create(userA)).toBeNull();
    expect(await calendarFeedsRepo.findUserByToken(token)).toBe(userA);
  });

  it("reset replaces the token: the old one stops resolving at once", async () => {
    expect(await calendarFeedsRepo.reset(userA)).toBeNull();

    const old = await calendarFeedsRepo.create(userA);
    const fresh = await calendarFeedsRepo.reset(userA);
    expect(fresh).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(fresh).not.toBe(old);
    expect(await calendarFeedsRepo.findUserByToken(old)).toBeNull();
    expect(await calendarFeedsRepo.findUserByToken(fresh)).toBe(userA);
    expect(await feedForToken(old, { host, now })).toBeNull();
    expect(await feedForToken(fresh, { host, now })).toContain("BEGIN:VCALENDAR");
  });

  it("remove turns the feed off", async () => {
    const token = await calendarFeedsRepo.create(userA);
    expect(await calendarFeedsRepo.remove(userA)).toBe(true);
    expect(await calendarFeedsRepo.findUserByToken(token)).toBeNull();
    expect(await calendarFeedsRepo.status(userA)).toBeNull();
    expect(await calendarFeedsRepo.remove(userA)).toBe(false);

    // And can be turned on again, with a new link.
    const again = await calendarFeedsRepo.create(userA);
    expect(again).not.toBe(token);
    expect(await calendarFeedsRepo.findUserByToken(again)).toBe(userA);
  });

  it("each user has their own feed", async () => {
    const a = await calendarFeedsRepo.create(userA);
    const b = await calendarFeedsRepo.create(userB);
    expect(await calendarFeedsRepo.findUserByToken(a)).toBe(userA);
    expect(await calendarFeedsRepo.findUserByToken(b)).toBe(userB);
    await calendarFeedsRepo.reset(userB);
    expect(await calendarFeedsRepo.findUserByToken(a)).toBe(userA);
  });

  it("findUserByToken rejects unknown and malformed tokens", async () => {
    await calendarFeedsRepo.create(userA);
    expect(await calendarFeedsRepo.findUserByToken(generateToken())).toBeNull();
    expect(await calendarFeedsRepo.findUserByToken("")).toBeNull();
    expect(await calendarFeedsRepo.findUserByToken("not-a-token")).toBeNull();
    expect(await calendarFeedsRepo.findUserByToken(`${generateToken()}x`)).toBeNull();
    expect(await calendarFeedsRepo.findUserByToken(undefined)).toBeNull();
  });
});

describe("feedForToken", () => {
  it("CRITICAL: holds only the token owner's workouts, never their students'", async () => {
    const aOwn = await workoutsRepo.create(userA, {
      createdBy: userA,
      date: "2026-06-16",
      type: "run",
      notes: "A's own run",
    });
    // A's assigned workout on B's calendar belongs to B, not A.
    const assignedToB = await workoutsRepo.create(userB, {
      createdBy: userA,
      date: "2026-06-17",
      type: "interval",
      notes: "From the trainer",
    });
    const bOwn = await workoutsRepo.create(userB, {
      createdBy: userB,
      date: "2026-06-18",
      type: "bike",
    });
    const cOwn = await workoutsRepo.create(userC, {
      createdBy: userC,
      date: "2026-06-16",
      type: "gym",
    });

    const trainerFeed = await feedForToken(await calendarFeedsRepo.create(userA), { host, now });
    expect(uids(trainerFeed!)).toEqual([aOwn.id]);
    expect(trainerFeed).not.toContain("From the trainer");

    const studentFeed = await feedForToken(await calendarFeedsRepo.create(userB), { host, now });
    expect(uids(studentFeed!).sort()).toEqual([assignedToB.id, bOwn.id].sort());
    expect(studentFeed).toContain("SUMMARY:Intervals (from Trainer A)\r\n");
    expect(studentFeed).toContain("SUMMARY:Bike\r\n");
    expect(studentFeed).not.toContain(cOwn.id);
  });

  it("reaches 90 days back and 365 days ahead, inclusive", async () => {
    const make = (date: string) =>
      workoutsRepo.create(userC, { createdBy: userC, date, type: "mobility" });
    const tooOld = await make("2026-03-16"); // 91 days before 2026-06-15
    const oldest = await make("2026-03-17"); // 90 days before
    const furthest = await make("2027-06-15"); // 365 days after
    const tooFar = await make("2027-06-16"); // 366 days after

    const ics = await feedForToken(await calendarFeedsRepo.create(userC), { host, now });
    const ids = uids(ics!);
    expect(ids).toContain(oldest.id);
    expect(ids).toContain(furthest.id);
    expect(ids).not.toContain(tooOld.id);
    expect(ids).not.toContain(tooFar.id);
  });

  it("never includes workout feedback", async () => {
    const w = await workoutsRepo.create(userC, {
      createdBy: userC,
      date: "2026-06-14",
      type: "run",
      notes: "Plan note",
    });
    await workoutsRepo.setDone(userC, w.id, true);
    await workoutsRepo.setFeedback(userC, w.id, {
      effort: 9,
      actualDurationMin: 123,
      actualDistanceM: 54_321,
      pain: true,
      painLocation: "SECRET-KNEE",
      feedbackNote: "SECRET-NOTE",
    });

    const ics = await feedForToken(await calendarFeedsRepo.create(userC), { host, now });
    expect(ics).toContain("SUMMARY:✓ Run\r\n");
    expect(ics).toContain("Plan note");
    // Look for leaks in what the feed writes about workouts (SUMMARY,
    // DESCRIPTION), unfolded: UIDs are random UUIDs and DTSTAMPs real
    // timestamps, either of which can contain "123" by chance.
    const content = ics!
      .replace(/\r\n[ \t]/g, "")
      .split("\r\n")
      .filter((line) => /^(SUMMARY|DESCRIPTION)[:;]/.test(line))
      .join("\n");
    expect(content).toContain("Plan note");
    expect(ics).not.toContain("SECRET");
    expect(content).not.toContain("123");
    expect(content).not.toContain("54321");
  });

  it("CRITICAL: holds the token owner's events only, never their students' or anyone else's", async () => {
    const race = { kind: "race" as const, distanceM: 42195, notes: null };
    const aEvent = await eventsRepo.create(userA, {
      ...race,
      date: "2026-09-27",
      name: "A's race",
    });
    const bEvent = await eventsRepo.create(userB, {
      ...race,
      date: "2026-09-28",
      name: "B's race",
    });
    const cEvent = await eventsRepo.create(userC, {
      kind: "test",
      distanceM: null,
      notes: null,
      date: "2026-07-01",
      name: "C's test",
    });

    const trainerFeed = await feedForToken(await calendarFeedsRepo.create(userA), { host, now });
    expect(uids(trainerFeed!)).toContain(`event-${aEvent.id}`);
    expect(trainerFeed).toContain("SUMMARY:🏁 A's race\r\n");
    expect(trainerFeed).toContain("DESCRIPTION:Race · 42.195 km\r\n");
    expect(trainerFeed).not.toContain(bEvent.id);
    expect(trainerFeed).not.toContain("B's race");
    expect(trainerFeed).not.toContain(cEvent.id);

    const studentFeed = await feedForToken(await calendarFeedsRepo.create(userB), { host, now });
    expect(uids(studentFeed!)).toContain(`event-${bEvent.id}`);
    expect(studentFeed).not.toContain(aEvent.id);
    expect(studentFeed).not.toContain(cEvent.id);
  });

  it("returns null for an unknown token", async () => {
    expect(await feedForToken(generateToken(), { host, now })).toBeNull();
    expect(await feedForToken("nope", { host, now })).toBeNull();
  });
});
