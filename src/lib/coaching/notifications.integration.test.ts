/**
 * Coaching request emails against a real Postgres, with Resend and Sentry
 * mocked: the actions must succeed whatever the sender does, and without
 * RESEND_API_KEY nothing is sent. Users are throwaway and deleted afterwards;
 * requests and relationships cascade.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { inArray, or } from "drizzle-orm";
import { db } from "@/db";
import { coachingRelationships, coachingRequests, users } from "@/db/schema";

const mocks = vi.hoisted(() => ({
  resendConstructed: vi.fn(),
  resendSend: vi.fn(),
  captureException: vi.fn(),
}));

vi.mock("resend", () => ({
  Resend: class {
    emails = { send: mocks.resendSend };
    constructor(key: string) {
      mocks.resendConstructed(key);
    }
  },
}));

vi.mock("@sentry/nextjs", () => ({ captureException: mocks.captureException }));

import { coaching } from "./index";

const run = crypto.randomUUID().slice(0, 8);
const trainer = `test-nt-${run}`;
const student = `test-ns-${run}`;
const all = [trainer, student];
const emailOf = (id: string) => `${id}@test.invalid`;

beforeAll(async () => {
  await db.insert(users).values([
    { id: trainer, email: emailOf(trainer), name: "Trainer <T>" },
    { id: student, email: emailOf(student), name: "Student S" },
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
  await db.delete(coachingRequests).where(inArray(coachingRequests.studentId, all));
  mocks.resendConstructed.mockReset();
  mocks.resendSend.mockReset();
  mocks.captureException.mockReset();
  vi.stubEnv("AUTH_URL", "https://inlane.test");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** Request, then accept; and request, then decline. Returns what each action returned. */
async function requestAcceptAndDecline() {
  const first = await coaching.requestTrainer(student, emailOf(trainer));
  if (!first.ok) throw new Error(`request failed: ${first.reason}`);
  const accepted = await coaching.acceptRequest(trainer, first.request.id);
  if (!accepted.ok) throw new Error(`accept failed: ${accepted.reason}`);
  await coaching.endRelationship(student, accepted.relationship.id);

  const second = await coaching.requestTrainer(student, emailOf(trainer));
  if (!second.ok) throw new Error(`request failed: ${second.reason}`);
  const declined = await coaching.declineRequest(trainer, second.request.id);
  return { first, accepted, second, declined };
}

describe("without RESEND_API_KEY", () => {
  it("request, accept and decline work, nothing is sent, and each email is logged", async () => {
    vi.stubEnv("RESEND_API_KEY", "");
    const info = vi.spyOn(console, "info").mockImplementation(() => {});

    const { declined } = await requestAcceptAndDecline();
    expect(declined).toBe(true);

    expect(mocks.resendConstructed).not.toHaveBeenCalled();
    expect(mocks.resendSend).not.toHaveBeenCalled();
    const lines = info.mock.calls.map((c) => String(c[0]));
    const sent = `to=${emailOf(trainer)} subject=Student S wants you as their trainer`;
    expect(lines).toEqual([
      expect.stringContaining(sent),
      expect.stringContaining(
        `to=${emailOf(student)} subject=Trainer <T> accepted your coaching request`,
      ),
      expect.stringContaining(sent),
      expect.stringContaining(`to=${emailOf(student)} subject=Your coaching request was declined`),
    ]);
    expect(mocks.captureException).not.toHaveBeenCalled();
  });
});

describe("with RESEND_API_KEY", () => {
  beforeEach(() => {
    vi.stubEnv("RESEND_API_KEY", "re_test");
    vi.stubEnv("EMAIL_FROM", "Inlane <noreply@mail.test>");
  });

  it("sends each email with absolute links to the app", async () => {
    mocks.resendSend.mockResolvedValue({ data: { id: "e" }, error: null });
    await requestAcceptAndDecline();
    const sent = mocks.resendSend.mock.calls.map(([email]) => email);
    expect(sent.map((e) => e.to)).toEqual([
      emailOf(trainer),
      emailOf(student),
      emailOf(trainer),
      emailOf(student),
    ]);
    expect(sent[0].text).toContain("https://inlane.test/app/students");
    expect(sent[1].html).toContain("Trainer &lt;T&gt; is now your trainer.");
    expect(sent[1].text).toContain("https://inlane.test/app/settings");
    expect(mocks.captureException).not.toHaveBeenCalled();
  });

  it("request, accept and decline still succeed when sending throws; each failure is reported", async () => {
    mocks.resendSend.mockRejectedValue(new Error("network down"));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    const { first, accepted, declined } = await requestAcceptAndDecline();
    expect(first.request.trainerEmail).toBe(emailOf(trainer));
    expect(accepted.relationship.trainer.id).toBe(trainer);
    expect(declined).toBe(true);

    expect(mocks.resendSend).toHaveBeenCalledTimes(4);
    expect(mocks.captureException).toHaveBeenCalledTimes(4);
    expect(error).toHaveBeenCalledTimes(4);
  });

  it("still succeeds when Resend answers with an error", async () => {
    mocks.resendSend.mockResolvedValue({
      data: null,
      error: { name: "validation_error", message: "domain not verified" },
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { declined } = await requestAcceptAndDecline();
    expect(declined).toBe(true);
    expect(mocks.captureException).toHaveBeenCalledTimes(4);
  });

  it("the sender sees the same result whether or not the address has an account", async () => {
    mocks.resendSend.mockResolvedValue({ data: { id: "e" }, error: null });
    const toAccount = await coaching.requestTrainer(student, emailOf(trainer));
    if (!toAccount.ok) throw new Error("unreachable");
    await coaching.cancelRequest(student, toAccount.request.id);
    const toNobody = await coaching.requestTrainer(student, `nobody-${run}@test.invalid`);
    if (!toNobody.ok) throw new Error("unreachable");
    expect(Object.keys(toNobody)).toEqual(Object.keys(toAccount));
    expect(Object.keys(toNobody.request)).toEqual(Object.keys(toAccount.request));
    // Both addresses are emailed alike; whether one has an account isn't looked up.
    expect(mocks.resendSend.mock.calls.map(([e]) => e.to)).toEqual([
      emailOf(trainer),
      `nobody-${run}@test.invalid`,
    ]);
  });
});
