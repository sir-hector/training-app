/**
 * The Strava route handlers, called directly with a fake Strava behind
 * `fetch`. `auth()` is mocked to the signed-in test user; `after()` runs its
 * callback straight away so the webhook's work can be awaited.
 */
import { randomBytes, randomInt } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { stravaActivities, stravaConnections, users } from "@/db/schema";
import { FAKE_STRAVA_BASE, FakeStrava } from "@/lib/strava/fake-strava";
import { signState } from "@/lib/strava/state";

const session = vi.hoisted(() => ({ userId: null as string | null }));
const pending = vi.hoisted(() => ({ work: [] as Promise<unknown>[] }));

vi.mock("@/auth", () => ({
  auth: async () => (session.userId ? { user: { id: session.userId } } : null),
}));
vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>();
  return {
    ...actual,
    after: (task: () => Promise<unknown>) => {
      pending.work.push(task());
    },
  };
});

const { GET: connectGET } = await import("./connect/route");
const { GET: callbackGET } = await import("./callback/route");
const { GET: webhookGET, POST: webhookPOST } = await import("./webhook/route");

const run = crypto.randomUUID().slice(0, 8);
const userA = `test-svr-a-${run}`;
const userB = `test-svr-b-${run}`;
const ORIGIN = "http://localhost:3000";

let fake: FakeStrava;

beforeAll(async () => {
  await db
    .insert(users)
    .values([userA, userB].map((id) => ({ id, email: `${id}@test.invalid`, name: id })));
});

afterAll(async () => {
  await db.delete(users).where(inArray(users.id, [userA, userB]));
});

beforeEach(() => {
  vi.stubEnv("STRAVA_CLIENT_ID", "12345");
  vi.stubEnv("STRAVA_CLIENT_SECRET", "test-client-secret");
  vi.stubEnv("STRAVA_TOKEN_KEY", randomBytes(32).toString("base64"));
  vi.stubEnv("STRAVA_API_BASE", FAKE_STRAVA_BASE);
  vi.stubEnv("STRAVA_WEBHOOK_VERIFY_TOKEN", "test-verify-token");
  vi.stubEnv("AUTH_SECRET", "test-auth-secret");
  vi.stubEnv("AUTH_URL", ORIGIN);
  fake = new FakeStrava(randomInt(2_000_000_001, 4_000_000_000));
  vi.stubGlobal("fetch", fake.fetch);
  session.userId = userA;
  pending.work = [];
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await db.delete(stravaConnections).where(inArray(stravaConnections.userId, [userA, userB]));
  await db.delete(stravaActivities).where(inArray(stravaActivities.userId, [userA, userB]));
});

const get = (path: string) => new NextRequest(`${ORIGIN}${path}`);
const location = (res: Response) => res.headers.get("location");

describe("GET /api/strava/connect", () => {
  it("sends the user to Strava's consent page with a signed state", async () => {
    const res = await connectGET(get("/api/strava/connect"));
    expect(res.status).toBe(307);
    const url = new URL(location(res)!);
    expect(`${url.origin}${url.pathname}`).toBe(`${FAKE_STRAVA_BASE}/oauth/authorize`);
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: "12345",
      redirect_uri: `${ORIGIN}/api/strava/callback`,
      response_type: "code",
      approval_prompt: "auto",
      scope: "activity:read_all",
    });
    expect(url.searchParams.get("state")).toMatch(/^[\w-]+\.[\w-]+$/);
  });

  it("asks an anonymous visitor to sign in", async () => {
    session.userId = null;
    const res = await connectGET(get("/api/strava/connect"));
    expect(location(res)).toBe(`${ORIGIN}/?callbackUrl=/app/settings`);
  });

  it("is a 404 while Strava isn't configured", async () => {
    vi.stubEnv("STRAVA_CLIENT_ID", "");
    expect((await connectGET(get("/api/strava/connect"))).status).toBe(404);
  });
});

describe("GET /api/strava/callback", () => {
  const callback = (params: Record<string, string>) =>
    callbackGET(get(`/api/strava/callback?${new URLSearchParams(params)}`));

  it("connects, imports, and returns to Settings", async () => {
    fake.addActivity(randomInt(1, 2 ** 40), 2);
    const res = await callback({
      state: signState(userA),
      code: "good-code",
      scope: "read,activity:read_all",
    });
    expect(location(res)).toBe(`${ORIGIN}/app/settings?strava=connected`);
    const [conn] = await db
      .select()
      .from(stravaConnections)
      .where(eq(stravaConnections.userId, userA));
    expect(conn?.athleteId).toBe(fake.athlete.id);
    expect(
      await db.select().from(stravaActivities).where(eq(stravaActivities.userId, userA)),
    ).toHaveLength(1);
  });

  it("rejects a state signed for another user, connecting nothing", async () => {
    const res = await callback({
      state: signState(userB),
      code: "good-code",
      scope: "activity:read_all",
    });
    expect(location(res)).toBe(`${ORIGIN}/app/settings?strava=expired`);
    expect(fake.calls).toEqual([]);
  });

  it("rejects an expired state", async () => {
    const old = new Date(Date.now() - 11 * 60 * 1000);
    const res = await callback({
      state: signState(userA, old),
      code: "good-code",
      scope: "activity:read_all",
    });
    expect(location(res)).toBe(`${ORIGIN}/app/settings?strava=expired`);
    expect(fake.calls).toEqual([]);
  });

  it("reports a denied consent and a missing activity scope", async () => {
    expect(location(await callback({ state: signState(userA), error: "access_denied" }))).toBe(
      `${ORIGIN}/app/settings?strava=denied`,
    );
    expect(
      location(await callback({ state: signState(userA), code: "good-code", scope: "read" })),
    ).toBe(`${ORIGIN}/app/settings?strava=scope`);
    expect(fake.calls).toEqual([]);
  });

  it("reports a failed exchange", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await callback({
      state: signState(userA),
      code: "unknown-code",
      scope: "activity:read_all",
    });
    error.mockRestore();
    expect(location(res)).toBe(`${ORIGIN}/app/settings?strava=failed`);
  });
});

describe("/api/strava/webhook", () => {
  it("echoes the challenge for the right verify token only", async () => {
    const ok = await webhookGET(
      get(
        "/api/strava/webhook?hub.mode=subscribe&hub.challenge=15f7d1a9&hub.verify_token=test-verify-token",
      ),
    );
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ "hub.challenge": "15f7d1a9" });

    const wrong = await webhookGET(
      get("/api/strava/webhook?hub.mode=subscribe&hub.challenge=x&hub.verify_token=nope"),
    );
    expect(wrong.status).toBe(403);
    vi.stubEnv("STRAVA_WEBHOOK_VERIFY_TOKEN", "");
    const unset = await webhookGET(
      get("/api/strava/webhook?hub.mode=subscribe&hub.challenge=x&hub.verify_token="),
    );
    expect(unset.status).toBe(403);
  });

  it("answers 200 at once and applies the event afterwards", async () => {
    fake.codes.add("code-a");
    const { strava } = await import("@/lib/strava");
    await strava.connect(userA, "code-a", "activity:read_all");
    const a = fake.addActivity(randomInt(1, 2 ** 40), 0, { name: "Lunch Ride" });

    const res = await webhookPOST(
      new NextRequest(`${ORIGIN}/api/strava/webhook`, {
        method: "POST",
        body: JSON.stringify({
          object_type: "activity",
          object_id: a.id,
          aspect_type: "create",
          owner_id: fake.athlete.id,
          subscription_id: 1,
          event_time: 1,
          updates: {},
        }),
      }),
    );
    expect(res.status).toBe(200);
    await Promise.all(pending.work);
    const rows = await db.select().from(stravaActivities).where(eq(stravaActivities.userId, userA));
    expect(rows.map((r) => r.name)).toEqual(["Lunch Ride"]);
  });

  it("answers 200 for an unknown athlete and 400 for a body that isn't JSON", async () => {
    const unknown = await webhookPOST(
      new NextRequest(`${ORIGIN}/api/strava/webhook`, {
        method: "POST",
        body: JSON.stringify({
          object_type: "activity",
          object_id: 1,
          aspect_type: "create",
          owner_id: 1,
        }),
      }),
    );
    expect(unknown.status).toBe(200);
    await Promise.all(pending.work);
    expect(fake.calls).toEqual([]);

    const junk = await webhookPOST(
      new NextRequest(`${ORIGIN}/api/strava/webhook`, { method: "POST", body: "not json" }),
    );
    expect(junk.status).toBe(400);
  });
});
