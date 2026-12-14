/**
 * Integration tests against a real Postgres (see workouts-repo's test).
 * Users A (trainer), B (student) and C (bystander) are throwaway and deleted
 * afterwards; invites, requests and relationships cascade.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq, inArray, or } from "drizzle-orm";
import { db } from "@/db";
import { coachingInvites, coachingRelationships, coachingRequests, users } from "@/db/schema";
import { coaching } from "./index";
import { hashToken } from "./token";

const run = crypto.randomUUID().slice(0, 8);
const userA = `test-ca-${run}`;
const userB = `test-cb-${run}`;
const userC = `test-cc-${run}`;
const all = [userA, userB, userC];

beforeAll(async () => {
  await db.insert(users).values([
    { id: userA, email: `${userA}@test.invalid`, name: "Trainer A" },
    { id: userB, email: `${userB}@test.invalid`, name: null },
    { id: userC, email: `${userC}@test.invalid`, name: "User C" },
  ]);
});

afterAll(async () => {
  await db.delete(users).where(inArray(users.id, all));
});

beforeEach(async () => {
  await db
    .delete(coachingRelationships)
    .where(
      or(
        inArray(coachingRelationships.trainerId, all),
        inArray(coachingRelationships.studentId, all),
      ),
    );
  await db.delete(coachingInvites).where(inArray(coachingInvites.trainerId, all));
  await db.delete(coachingRequests).where(inArray(coachingRequests.studentId, all));
});

const emailOf = (id: string) => `${id}@test.invalid`;

async function expire(token: string) {
  await db
    .update(coachingInvites)
    .set({ expiresAt: new Date(Date.now() - 1000) })
    .where(eq(coachingInvites.tokenHash, hashToken(token)));
}

async function inviteRow(token: string) {
  const [row] = await db
    .select()
    .from(coachingInvites)
    .where(eq(coachingInvites.tokenHash, hashToken(token)));
  return row;
}

describe("invites", () => {
  it("createInvite stores only the hash, valid for 7 days", async () => {
    const { token, expiresAt } = await coaching.createInvite(userA);
    const row = await inviteRow(token);
    expect(row.trainerId).toBe(userA);
    expect(row.tokenHash).not.toBe(token);
    expect(row.usedAt).toBeNull();
    const days = (expiresAt.getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.9);
    expect(days).toBeLessThanOrEqual(7);
  });

  it("previewInvite shows the trainer without consuming the token", async () => {
    const { token } = await coaching.createInvite(userA);
    const preview = await coaching.previewInvite(userB, token);
    expect(preview).toMatchObject({
      ok: true,
      trainer: { id: userA, name: "Trainer A", email: `${userA}@test.invalid` },
    });
    expect((await inviteRow(token)).usedAt).toBeNull();
    expect(await coaching.activeTrainerOf(userB)).toBeNull();
  });

  it("acceptInvite starts the relationship and marks the invite used", async () => {
    const { token } = await coaching.createInvite(userA);
    const result = await coaching.acceptInvite(userB, token);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("unreachable");
    expect(result.relationship.trainer.id).toBe(userA);
    expect(result.relationship.student).toEqual({
      id: userB,
      name: null,
      email: `${userB}@test.invalid`,
    });
    expect(result.relationship.endedAt).toBeNull();

    const row = await inviteRow(token);
    expect(row.usedAt).toBeInstanceOf(Date);
    expect(row.usedBy).toBe(userB);

    const trainer = await coaching.activeTrainerOf(userB);
    expect(trainer?.id).toBe(result.relationship.id);
    const students = await coaching.studentsOf(userA);
    expect(students.map((s) => s.student.id)).toEqual([userB]);
  });

  it("rejects malformed, unknown, used, expired and own tokens", async () => {
    expect(await coaching.previewInvite(userB, "nope")).toEqual({ ok: false, reason: "not_found" });
    expect(await coaching.acceptInvite(userB, "nope")).toEqual({ ok: false, reason: "not_found" });
    const unknown = "A".repeat(43);
    expect(await coaching.previewInvite(userB, unknown)).toEqual({
      ok: false,
      reason: "not_found",
    });
    expect(await coaching.acceptInvite(userB, unknown)).toEqual({ ok: false, reason: "not_found" });

    const { token } = await coaching.createInvite(userA);
    expect(await coaching.previewInvite(userA, token)).toEqual({ ok: false, reason: "own_link" });
    expect(await coaching.acceptInvite(userA, token)).toEqual({ ok: false, reason: "own_link" });
    expect((await inviteRow(token)).usedAt).toBeNull();

    expect((await coaching.acceptInvite(userB, token)).ok).toBe(true);
    expect(await coaching.previewInvite(userC, token)).toEqual({ ok: false, reason: "used" });
    expect(await coaching.acceptInvite(userC, token)).toEqual({ ok: false, reason: "used" });
    expect(await coaching.activeTrainerOf(userC)).toBeNull();

    const stale = await coaching.createInvite(userA);
    await expire(stale.token);
    expect(await coaching.previewInvite(userC, stale.token)).toEqual({
      ok: false,
      reason: "expired",
    });
    expect(await coaching.acceptInvite(userC, stale.token)).toEqual({
      ok: false,
      reason: "expired",
    });
    expect((await inviteRow(stale.token)).usedAt).toBeNull();
  });

  it("refuses a second trainer while coached, and leaves that invite unused", async () => {
    const first = await coaching.createInvite(userA);
    expect((await coaching.acceptInvite(userB, first.token)).ok).toBe(true);

    const second = await coaching.createInvite(userC);
    expect(await coaching.previewInvite(userB, second.token)).toEqual({
      ok: false,
      reason: "already_coached",
    });
    expect(await coaching.acceptInvite(userB, second.token)).toEqual({
      ok: false,
      reason: "already_coached",
    });
    // The CTE rolled back: the invite can still be used after ending.
    expect((await inviteRow(second.token)).usedAt).toBeNull();
    expect((await coaching.activeTrainerOf(userB))?.trainer.id).toBe(userA);

    const current = await coaching.activeTrainerOf(userB);
    expect(await coaching.endRelationship(userB, current!.id)).toBe(true);
    const accepted = await coaching.acceptInvite(userB, second.token);
    expect(accepted.ok).toBe(true);
    expect((await coaching.activeTrainerOf(userB))?.trainer.id).toBe(userC);
  });

  it("a trainer can coach several students; an invite serves one of them", async () => {
    const one = await coaching.createInvite(userA);
    const two = await coaching.createInvite(userA);
    expect((await coaching.acceptInvite(userB, one.token)).ok).toBe(true);
    expect((await coaching.acceptInvite(userC, two.token)).ok).toBe(true);
    const students = await coaching.studentsOf(userA);
    expect(students.map((s) => s.student.id).sort()).toEqual([userB, userC].sort());
  });
});

describe("ending and history", () => {
  async function coach(trainerId: string, studentId: string) {
    const { token } = await coaching.createInvite(trainerId);
    const result = await coaching.acceptInvite(studentId, token);
    if (!result.ok) throw new Error(`accept failed: ${result.reason}`);
    return result.relationship;
  }

  it("either side can end it; it then shows as history for both", async () => {
    const byStudent = await coach(userA, userB);
    expect(await coaching.endRelationship(userB, byStudent.id)).toBe(true);
    expect(await coaching.activeTrainerOf(userB)).toBeNull();
    expect(await coaching.studentsOf(userA)).toEqual([]);

    const byTrainer = await coach(userA, userB);
    expect(await coaching.endRelationship(userA, byTrainer.id)).toBe(true);
    expect(await coaching.activeTrainerOf(userB)).toBeNull();

    const forStudent = await coaching.history(userB);
    expect(forStudent.map((r) => r.id)).toEqual([byTrainer.id, byStudent.id]);
    expect(forStudent.every((r) => r.endedAt instanceof Date)).toBe(true);
    const forTrainer = await coaching.history(userA);
    expect(forTrainer.map((r) => r.id)).toEqual([byTrainer.id, byStudent.id]);
    expect(await coaching.history(userC)).toEqual([]);
  });

  it("ending twice, or ending an unknown id, is a no-op", async () => {
    const rel = await coach(userA, userB);
    expect(await coaching.endRelationship(userA, rel.id)).toBe(true);
    expect(await coaching.endRelationship(userA, rel.id)).toBe(false);
    expect(await coaching.endRelationship(userB, rel.id)).toBe(false);
    expect(await coaching.endRelationship(userA, crypto.randomUUID())).toBe(false);
    const [row] = await db
      .select()
      .from(coachingRelationships)
      .where(eq(coachingRelationships.id, rel.id));
    expect(row.endedAt).not.toBeNull();
  });

  it("CRITICAL: a bystander can neither end nor read a relationship", async () => {
    const rel = await coach(userA, userB);
    expect(await coaching.endRelationship(userC, rel.id)).toBe(false);
    expect((await coaching.activeTrainerOf(userB))?.id).toBe(rel.id);
    expect(await coaching.studentsOf(userC)).toEqual([]);
    expect(await coaching.activeTrainerOf(userC)).toBeNull();
    expect(await coaching.history(userC)).toEqual([]);
    expect(await coaching.calendarAccess(userC, userB)).toBeNull();
    expect(await coaching.calendarAccess(userC, userA)).toBeNull();
  });

  it("calendarAccess: owner always, trainer only while active, never the student", async () => {
    expect(await coaching.calendarAccess(userA, userA)).toBe("owner");
    expect(await coaching.calendarAccess(userB, userB)).toBe("owner");
    expect(await coaching.calendarAccess(userA, userB)).toBeNull();

    const rel = await coach(userA, userB);
    expect(await coaching.calendarAccess(userA, userB)).toBe("trainer");
    // The student does not get the trainer's calendar.
    expect(await coaching.calendarAccess(userB, userA)).toBeNull();
    expect(await coaching.calendarAccess(userA, userA)).toBe("owner");

    await coaching.endRelationship(userB, rel.id);
    expect(await coaching.calendarAccess(userA, userB)).toBeNull();
    expect(await coaching.calendarAccess(userB, userB)).toBe("owner");
  });

  it("the database rejects self-coaching and two active trainers", async () => {
    // drizzle wraps driver errors; the Postgres code is on the cause.
    const pgCode = (p: Promise<unknown>) =>
      p.then(
        () => null,
        (e: { cause?: { code?: string } }) => e.cause?.code ?? null,
      );
    await expect(
      pgCode(db.insert(coachingRelationships).values({ trainerId: userA, studentId: userA })),
    ).resolves.toBe("23514"); // check_violation
    await coach(userA, userB);
    await expect(
      pgCode(db.insert(coachingRelationships).values({ trainerId: userC, studentId: userB })),
    ).resolves.toBe("23505"); // unique_violation
  });
});

describe("weight sharing", () => {
  async function coach(trainerId: string, studentId: string) {
    const { token } = await coaching.createInvite(trainerId);
    const result = await coaching.acceptInvite(studentId, token);
    if (!result.ok) throw new Error(`accept failed: ${result.reason}`);
    return result.relationship;
  }

  it("starts off, and both views expose it", async () => {
    const rel = await coach(userA, userB);
    expect(rel.shareWeight).toBe(false);
    expect((await coaching.activeTrainerOf(userB))?.shareWeight).toBe(false);
    expect((await coaching.studentsOf(userA))[0].shareWeight).toBe(false);
    expect(await coaching.weightSharedWith(userA, userB)).toBe(false);
  });

  it("the student turns it on and off again", async () => {
    const rel = await coach(userA, userB);
    expect(await coaching.setShareWeight(userB, rel.id, true)).toEqual({ ok: true });
    expect((await coaching.activeTrainerOf(userB))?.shareWeight).toBe(true);
    expect((await coaching.studentsOf(userA))[0].shareWeight).toBe(true);
    expect(await coaching.weightSharedWith(userA, userB)).toBe(true);
    expect(await coaching.setShareWeight(userB, rel.id, false)).toEqual({ ok: true });
    expect(await coaching.weightSharedWith(userA, userB)).toBe(false);
  });

  it("the trainer or a bystander can't turn it on: not_found, nothing changes", async () => {
    const rel = await coach(userA, userB);
    expect(await coaching.setShareWeight(userA, rel.id, true)).toEqual({
      ok: false,
      reason: "not_found",
    });
    expect(await coaching.setShareWeight(userC, rel.id, true)).toEqual({
      ok: false,
      reason: "not_found",
    });
    expect(await coaching.weightSharedWith(userA, userB)).toBe(false);
  });

  it("an ended relationship can't be changed, and no longer shares", async () => {
    const rel = await coach(userA, userB);
    await coaching.setShareWeight(userB, rel.id, true);
    await coaching.endRelationship(userA, rel.id);
    expect(await coaching.setShareWeight(userB, rel.id, false)).toEqual({
      ok: false,
      reason: "not_found",
    });
    expect(await coaching.weightSharedWith(userA, userB)).toBe(false);
    // The ended row keeps its value as history.
    expect((await coaching.history(userB))[0].shareWeight).toBe(true);
  });

  it("an unknown id is not_found", async () => {
    expect(await coaching.setShareWeight(userB, crypto.randomUUID(), true)).toEqual({
      ok: false,
      reason: "not_found",
    });
  });
});

describe("coaching requests", () => {
  async function requestRow(id: string) {
    const [row] = await db.select().from(coachingRequests).where(eq(coachingRequests.id, id));
    return row;
  }

  async function coach(trainerId: string, studentId: string) {
    const { token } = await coaching.createInvite(trainerId);
    const result = await coaching.acceptInvite(studentId, token);
    if (!result.ok) throw new Error(`accept failed: ${result.reason}`);
    return result.relationship;
  }

  it("requestTrainer lowercases the address and shows it to the addressee only", async () => {
    const result = await coaching.requestTrainer(userB, `  ${emailOf(userA).toUpperCase()} `);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("unreachable");
    expect(result.request.trainerEmail).toBe(emailOf(userA));
    expect(result.request.createdAt).toBeInstanceOf(Date);

    const pending = await coaching.pendingRequestOf(userB);
    expect(pending?.id).toBe(result.request.id);
    expect(await coaching.pendingRequestOf(userA)).toBeNull();

    const forA = await coaching.requestsFor(userA);
    expect(forA).toHaveLength(1);
    expect(forA[0]).toMatchObject({
      id: result.request.id,
      student: { id: userB, name: null, email: emailOf(userB) },
    });
    expect(await coaching.pendingRequestCount(userA)).toBe(1);
    expect(await coaching.requestsFor(userC)).toEqual([]);
    expect(await coaching.pendingRequestCount(userC)).toBe(0);
    expect(await coaching.pendingRequestCount(userB)).toBe(0);
  });

  it("refuses your own address, a second pending request, and asking while coached", async () => {
    expect(await coaching.requestTrainer(userB, emailOf(userB).toUpperCase())).toEqual({
      ok: false,
      reason: "own_email",
    });
    expect((await coaching.requestTrainer(userB, emailOf(userA))).ok).toBe(true);
    expect(await coaching.requestTrainer(userB, emailOf(userC))).toEqual({
      ok: false,
      reason: "already_pending",
    });
    expect(await coaching.requestsFor(userC)).toEqual([]);

    const rel = await coach(userC, userA);
    expect(await coaching.requestTrainer(userA, emailOf(userB))).toEqual({
      ok: false,
      reason: "has_trainer",
    });
    await coaching.endRelationship(userA, rel.id);
    expect((await coaching.requestTrainer(userA, emailOf(userB))).ok).toBe(true);
  });

  it("a request to an unregistered address appears once that person signs up", async () => {
    const newcomer = `test-cd-${run}`;
    const result = await coaching.requestTrainer(userB, emailOf(newcomer));
    expect(result.ok).toBe(true);
    try {
      // The address is stored lowercased; the account signs up with mixed case.
      await db.insert(users).values({ id: newcomer, email: emailOf(newcomer).toUpperCase() });
      const incoming = await coaching.requestsFor(newcomer);
      expect(incoming.map((r) => r.student.id)).toEqual([userB]);
      expect(await coaching.pendingRequestCount(newcomer)).toBe(1);
      const accepted = await coaching.acceptRequest(newcomer, incoming[0].id);
      expect(accepted.ok).toBe(true);
      expect((await coaching.activeTrainerOf(userB))?.trainer.id).toBe(newcomer);
    } finally {
      await db.delete(users).where(eq(users.id, newcomer));
    }
  });

  it("CRITICAL: only the addressee can accept or decline", async () => {
    const sent = await coaching.requestTrainer(userB, emailOf(userA));
    if (!sent.ok) throw new Error("unreachable");
    const id = sent.request.id;

    expect(await coaching.acceptRequest(userC, id)).toEqual({ ok: false, reason: "not_found" });
    expect(await coaching.acceptRequest(userB, id)).toEqual({ ok: false, reason: "not_found" });
    expect(await coaching.declineRequest(userC, id)).toBe(false);
    expect(await coaching.declineRequest(userB, id)).toBe(false);
    expect(await coaching.acceptRequest(userA, crypto.randomUUID())).toEqual({
      ok: false,
      reason: "not_found",
    });
    expect((await requestRow(id)).status).toBe("pending");
    expect(await coaching.activeTrainerOf(userB)).toBeNull();

    const accepted = await coaching.acceptRequest(userA, id);
    expect(accepted.ok).toBe(true);
    if (!accepted.ok) throw new Error("unreachable");
    expect(accepted.relationship.trainer.id).toBe(userA);
    expect(accepted.relationship.student.id).toBe(userB);
    const row = await requestRow(id);
    expect(row.status).toBe("accepted");
    expect(row.decidedAt).toBeInstanceOf(Date);
    expect(await coaching.requestsFor(userA)).toEqual([]);
    expect(await coaching.pendingRequestOf(userB)).toBeNull();
    // Decided: accepting or declining again does nothing.
    expect(await coaching.acceptRequest(userA, id)).toEqual({ ok: false, reason: "not_found" });
    expect(await coaching.declineRequest(userA, id)).toBe(false);
  });

  it("declining leaves no relationship and frees the student to ask again", async () => {
    const sent = await coaching.requestTrainer(userB, emailOf(userA));
    if (!sent.ok) throw new Error("unreachable");
    expect(await coaching.declineRequest(userA, sent.request.id)).toBe(true);
    const row = await requestRow(sent.request.id);
    expect(row.status).toBe("declined");
    expect(row.decidedAt).toBeInstanceOf(Date);
    expect(await coaching.activeTrainerOf(userB)).toBeNull();
    expect(await coaching.pendingRequestOf(userB)).toBeNull();
    expect((await coaching.requestTrainer(userB, emailOf(userC))).ok).toBe(true);
  });

  it("CRITICAL: only the sender can cancel", async () => {
    const sent = await coaching.requestTrainer(userB, emailOf(userA));
    if (!sent.ok) throw new Error("unreachable");
    const id = sent.request.id;
    expect(await coaching.cancelRequest(userA, id)).toBe(false);
    expect(await coaching.cancelRequest(userC, id)).toBe(false);
    expect((await requestRow(id)).status).toBe("pending");
    expect(await coaching.requestsFor(userA)).toHaveLength(1);

    expect(await coaching.cancelRequest(userB, id)).toBe(true);
    expect(await coaching.cancelRequest(userB, id)).toBe(false);
    expect(await coaching.cancelRequest(userB, crypto.randomUUID())).toBe(false);
    const row = await requestRow(id);
    expect(row.status).toBe("cancelled");
    expect(row.decidedAt).toBeInstanceOf(Date);
    expect(await coaching.requestsFor(userA)).toEqual([]);
    expect(await coaching.acceptRequest(userA, id)).toEqual({ ok: false, reason: "not_found" });
  });

  it("rate limit: 5 per rolling 24 h, counting cancelled ones", async () => {
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) {
      const sent = await coaching.requestTrainer(userB, emailOf(userA));
      expect(sent.ok).toBe(true);
      if (!sent.ok) throw new Error("unreachable");
      ids.push(sent.request.id);
      expect(await coaching.cancelRequest(userB, sent.request.id)).toBe(true);
    }
    expect(await coaching.requestTrainer(userB, emailOf(userA))).toEqual({
      ok: false,
      reason: "rate_limited",
    });
    // Another student isn't affected.
    expect((await coaching.requestTrainer(userC, emailOf(userA))).ok).toBe(true);
    // A request older than 24 h no longer counts.
    await db
      .update(coachingRequests)
      .set({ createdAt: new Date(Date.now() - 25 * 60 * 60 * 1000) })
      .where(eq(coachingRequests.id, ids[0]));
    expect((await coaching.requestTrainer(userB, emailOf(userA))).ok).toBe(true);
  });

  it("accept loses the race with an invite: already_coached, request left pending", async () => {
    const sent = await coaching.requestTrainer(userB, emailOf(userA));
    if (!sent.ok) throw new Error("unreachable");
    const viaInvite = await coach(userC, userB);
    expect(await coaching.acceptRequest(userA, sent.request.id)).toEqual({
      ok: false,
      reason: "already_coached",
    });
    // The CTE rolled back: still pending, still listed for A.
    expect((await requestRow(sent.request.id)).status).toBe("pending");
    expect((await coaching.requestsFor(userA)).map((r) => r.id)).toEqual([sent.request.id]);
    expect((await coaching.activeTrainerOf(userB))?.trainer.id).toBe(userC);

    await coaching.endRelationship(userB, viaInvite.id);
    expect((await coaching.acceptRequest(userA, sent.request.id)).ok).toBe(true);
    expect((await coaching.activeTrainerOf(userB))?.trainer.id).toBe(userA);
  });

  it("the database rejects uppercase addresses, two pending requests, and a decided-pending mix", async () => {
    const pgCode = (p: Promise<unknown>) =>
      p.then(
        () => null,
        (e: { cause?: { code?: string } }) => e.cause?.code ?? null,
      );
    await expect(
      pgCode(
        db
          .insert(coachingRequests)
          .values({ studentId: userB, trainerEmail: "Trainer@Test.invalid" }),
      ),
    ).resolves.toBe("23514"); // check_violation
    await expect(
      pgCode(
        db.insert(coachingRequests).values({
          studentId: userB,
          trainerEmail: emailOf(userA),
          decidedAt: new Date(),
        }),
      ),
    ).resolves.toBe("23514");
    await expect(
      pgCode(
        db
          .insert(coachingRequests)
          .values({ studentId: userB, trainerEmail: emailOf(userA), status: "declined" }),
      ),
    ).resolves.toBe("23514");
    expect((await coaching.requestTrainer(userB, emailOf(userA))).ok).toBe(true);
    await expect(
      pgCode(
        db.insert(coachingRequests).values({ studentId: userB, trainerEmail: emailOf(userC) }),
      ),
    ).resolves.toBe("23505"); // unique_violation
  });
});
