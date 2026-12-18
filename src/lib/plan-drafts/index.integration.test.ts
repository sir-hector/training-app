/**
 * Integration tests for AI plan drafts against a real Postgres, with the
 * fake provider (nothing calls a real AI). Users (throwaway, deleted
 * afterwards; profiles, plans, drafts and events cascade):
 *
 * - A: has a training profile (a race goal linked to an event)
 * - B: has none
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { events, plans, users } from "@/db/schema";
import { fakeProvider, PlanDraftProviderError, type PlanDraftProvider } from "@/lib/ai";
import { plansRepo } from "@/lib/plans-repo";
import { trainingProfilesRepo } from "@/lib/training-profile";
import { trainingProfileSchema } from "@/lib/training-profile/schema";
import { parseStructure } from "@/lib/workout-structure";
import { structureKindOf } from "@/lib/workout-types";
import { AI_DRAFTS_PER_DAY, draftPlanFor, draftReadiness, planDraftsRepo } from "./index";

const run = crypto.randomUUID().slice(0, 8);
const A = `test-ai-a-${run}`;
const B = `test-ai-b-${run}`;

// A Wednesday. The race is on Saturday 6 April 2041: next Monday (11 March)
// through the race's week is 4 weeks.
const TODAY = "2041-03-06";
const RACE_DAY = "2041-04-06";

let eventId: string;

beforeAll(async () => {
  await db.insert(users).values([
    { id: A, email: `${A}@test.invalid`, name: "Draft User A" },
    { id: B, email: `${B}@test.invalid`, name: "Draft User B" },
  ]);
  const [event] = await db
    .insert(events)
    .values({
      userId: A,
      date: RACE_DAY,
      name: "A's private race name",
      kind: "race",
      distanceM: 10000,
    })
    .returning({ id: events.id });
  eventId = event.id;
  const saved = await trainingProfilesRepo.save(
    A,
    trainingProfileSchema.parse({
      goal: { kind: "race", eventId, target: null },
      current: { experience: "beginner", running: null, lifts: [], limitations: null },
      availability: {
        days: [
          { weekday: 1, maxMinutes: 45 },
          { weekday: 3, maxMinutes: null },
          { weekday: 5, maxMinutes: 90 },
        ],
        sessions: { run: 2, bike: 0, strength: 1, mobility: 0 },
        twoPerDay: false,
        equipment: "home",
      },
    }),
  );
  expect(saved).toEqual({ ok: true });
});

afterAll(async () => {
  await db.delete(users).where(inArray(users.id, [A, B]));
});

const options = (day = TODAY, provider: PlanDraftProvider = fakeProvider) => ({
  weeks: 4,
  today: day,
  provider,
});

/** A provider that always fails the given way. */
const failing = (failure: "rate_limited" | "unavailable"): PlanDraftProvider => ({
  label: "failing",
  external: true,
  async generate() {
    throw new PlanDraftProviderError(failure, failure);
  },
});

describe("consent", () => {
  it("is required before the first draft, and nothing is counted without it", async () => {
    expect(await draftPlanFor(A, options())).toMatchObject({ ok: false, reason: "no_consent" });
    expect(await planDraftsRepo.usedOn(A, TODAY)).toBe(0);
    expect((await draftReadiness(A, TODAY)).consented).toBe(false);
  });

  it("is kept from the first time it's given", async () => {
    await planDraftsRepo.consent(A);
    const first = await planDraftsRepo.consentedAt(A);
    expect(first).toBeInstanceOf(Date);
    await planDraftsRepo.consent(A);
    expect(await planDraftsRepo.consentedAt(A)).toEqual(first);
  });

  it("doesn't stand in for a profile", async () => {
    await planDraftsRepo.consent(B);
    expect(await draftPlanFor(B, options())).toMatchObject({ ok: false, reason: "no_profile" });
    // Consenting doesn't fake a finished profile either.
    expect(await trainingProfilesRepo.get(B)).toBeNull();
  });
});

describe("drafting", () => {
  it("saves the draft as a plan owned by the user, marked as drafted by AI", async () => {
    const result = await draftPlanFor(A, options());
    if (!result.ok) throw new Error(result.message);

    const plan = await plansRepo.findById(A, result.planId);
    expect(plan).toMatchObject({
      userId: A,
      name: "Race plan (AI draft)",
      weeks: 4,
      draftedByAi: true,
    });
    // Two runs and a strength session a week, on the profile's days; race week stops before Saturday.
    expect(plan!.days.filter((d) => d.weekIndex === 0).map((d) => [d.dayOfWeek, d.type])).toEqual([
      [1, "run"],
      [3, "run"],
      [5, "strength"],
    ]);
    expect(plan!.days.filter((d) => d.weekIndex === 3).every((d) => d.dayOfWeek < 5)).toBe(true);
    for (const day of plan!.days) {
      expect(parseStructure(day.structure, structureKindOf(day.type)).ok).toBe(true);
      expect(day.notes).toMatch(/^About \d+ min\./);
    }

    // Nobody else sees it, and hand-made plans aren't marked.
    expect(await plansRepo.findById(B, result.planId)).toBeNull();
    const own = await plansRepo.create(A, { name: "By hand", weeks: 1 });
    expect(own.draftedByAi).toBe(false);
  });

  it("suggests a length that ends on the goal's race", async () => {
    const readiness = await draftReadiness(A, TODAY);
    expect(readiness.profile?.goalEvent?.id).toBe(eventId);
    expect(readiness.defaultWeeks).toBe(4);
  });
});

describe("daily limit", () => {
  const DAY = "2041-05-01";

  it(`allows ${AI_DRAFTS_PER_DAY} drafts a day, per user`, async () => {
    for (let i = 0; i < AI_DRAFTS_PER_DAY; i++) {
      expect(await draftPlanFor(A, options(DAY))).toMatchObject({ ok: true });
    }
    expect((await draftReadiness(A, DAY)).remaining).toBe(0);
    const refused = await draftPlanFor(A, options(DAY));
    expect(refused).toEqual({
      ok: false,
      reason: "limit",
      message: `You've used today's ${AI_DRAFTS_PER_DAY} drafts. Try again tomorrow.`,
    });
    // The next day starts afresh; other users have their own count.
    expect(await draftPlanFor(A, options("2041-05-02"))).toMatchObject({ ok: true });
    expect(await planDraftsRepo.usedOn(B, DAY)).toBe(0);
  });

  it("doesn't count a draft the provider couldn't answer", async () => {
    const day = "2041-06-01";
    expect(await draftPlanFor(A, options(day, failing("rate_limited")))).toMatchObject({
      ok: false,
      reason: "rate_limited",
    });
    expect(await draftPlanFor(A, options(day, failing("unavailable")))).toMatchObject({
      ok: false,
      reason: "unavailable",
    });
    expect(await planDraftsRepo.usedOn(A, day)).toBe(0);
  });

  it("counts a draft whose plan never passed validation, and saves nothing", async () => {
    const day = "2041-07-01";
    const before = await db.select({ id: plans.id }).from(plans).where(eq(plans.userId, A));
    const nonsense: PlanDraftProvider = {
      label: "nonsense",
      external: true,
      async generate() {
        return "{}";
      },
    };
    expect(await draftPlanFor(A, options(day, nonsense))).toMatchObject({
      ok: false,
      reason: "invalid",
    });
    expect(await planDraftsRepo.usedOn(A, day)).toBe(1);
    const after = await db.select({ id: plans.id }).from(plans).where(eq(plans.userId, A));
    expect(after).toHaveLength(before.length);
  });
});
