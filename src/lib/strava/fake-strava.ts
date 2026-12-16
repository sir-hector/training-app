/**
 * An in-memory Strava for integration tests: answers the OAuth and API
 * endpoints `client.ts` calls, at `FAKE_STRAVA_BASE`. Install it with
 * `vi.stubGlobal("fetch", fake.fetch)`; other origins pass through to the
 * real `fetch`. Test-only; nothing in the app
 * imports it.
 */

export const FAKE_STRAVA_BASE = "https://strava.test";

const realFetch = globalThis.fetch;

type Activity = {
  id: number;
  name: string;
  sport_type: string;
  start_date: string;
  start_date_local: string;
  distance: number;
  moving_time: number;
  elapsed_time: number;
};

export class FakeStrava {
  athlete = { id: 0, firstname: "Ola", lastname: "Nowak" };
  activities = new Map<number, Activity>();
  /** Codes the consent page would hand out. */
  codes = new Set<string>(["good-code"]);
  /** Every request, as "METHOD /path". */
  calls: string[] = [];
  /** Make the activity list fail, as if Strava were rate-limiting. */
  listFails = false;
  /** Make `/oauth/deauthorize` fail, as if Strava were down. */
  deauthorizeFails = false;
  /** How long issued access tokens live. */
  tokenLifetimeS = 6 * 60 * 60;

  private access = new Set<string>();
  private refresh = new Set<string>();
  private counter = 0;

  constructor(athleteId: number) {
    this.athlete.id = athleteId;
  }

  addActivity(id: number, daysAgo: number, overrides: Partial<Activity> = {}): Activity {
    const start = new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000);
    const activity: Activity = {
      id,
      name: `Activity ${id}`,
      sport_type: "Run",
      start_date: start.toISOString().replace(/\.\d+Z$/, "Z"),
      start_date_local: start.toISOString().replace(/\.\d+Z$/, "Z"),
      distance: 5000.4,
      moving_time: 1500,
      elapsed_time: 1600,
      ...overrides,
    };
    this.activities.set(id, activity);
    return activity;
  }

  /** Revoke every token, as Strava does when the athlete removes the app. */
  revokeAll() {
    this.access.clear();
    this.refresh.clear();
  }

  isAccessValid(token: string) {
    return this.access.has(token);
  }

  private issue(): Record<string, unknown> {
    this.counter += 1;
    const access = `access-${this.athlete.id}-${this.counter}`;
    const refresh = `refresh-${this.athlete.id}-${this.counter}`;
    this.access.add(access);
    this.refresh.add(refresh);
    return {
      token_type: "Bearer",
      access_token: access,
      refresh_token: refresh,
      expires_at: Math.floor(Date.now() / 1000) + this.tokenLifetimeS,
      expires_in: this.tokenLifetimeS,
    };
  }

  fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(
      typeof input === "string" ? input : input instanceof URL ? input : input.url,
    );
    // Everything else (the Neon driver talks HTTP too) goes to the real fetch.
    if (url.origin !== FAKE_STRAVA_BASE) return realFetch(input, init);
    const method = init?.method ?? "GET";
    this.calls.push(`${method} ${url.pathname}`);
    const form = new URLSearchParams(init?.body ? String(init.body) : "");
    const bearer = new Headers(init?.headers).get("authorization")?.replace(/^Bearer /, "");
    const json = (body: unknown, status = 200) => Response.json(body, { status });

    if (method === "POST" && url.pathname === "/oauth/token") {
      if (form.get("client_id") !== process.env.STRAVA_CLIENT_ID) return json({}, 401);
      if (form.get("grant_type") === "authorization_code") {
        const code = form.get("code") ?? "";
        if (!this.codes.delete(code)) return json({ message: "Bad Request" }, 400);
        return json({ ...this.issue(), athlete: this.athlete, scope: "read,activity:read_all" });
      }
      if (form.get("grant_type") === "refresh_token") {
        const token = form.get("refresh_token") ?? "";
        if (!this.refresh.delete(token)) return json({ message: "Bad Request" }, 400);
        return json(this.issue());
      }
      return json({}, 400);
    }

    if (method === "POST" && url.pathname === "/oauth/deauthorize") {
      if (this.deauthorizeFails) return json({}, 500);
      if (!this.access.has(form.get("access_token") ?? "")) return json({}, 401);
      this.revokeAll();
      return json({ access_token: form.get("access_token") });
    }

    if (!bearer || !this.access.has(bearer)) return json({ message: "Authorization Error" }, 401);

    if (url.pathname === "/api/v3/athlete") return json(this.athlete);

    if (url.pathname === "/api/v3/athlete/activities") {
      if (this.listFails) return json({ message: "Rate Limit Exceeded" }, 429);
      const after = Number(url.searchParams.get("after") ?? 0);
      const page = Number(url.searchParams.get("page") ?? 1);
      const perPage = Number(url.searchParams.get("per_page") ?? 30);
      const all = [...this.activities.values()]
        .filter((a) => Date.parse(a.start_date) / 1000 > after)
        .sort((a, b) => Date.parse(a.start_date) - Date.parse(b.start_date));
      return json(all.slice((page - 1) * perPage, page * perPage));
    }

    const match = url.pathname.match(/^\/api\/v3\/activities\/(\d+)$/);
    if (match) {
      const activity = this.activities.get(Number(match[1]));
      return activity ? json(activity) : json({ message: "Record Not Found" }, 404);
    }

    return json({ message: "Not Found" }, 404);
  };
}
