/**
 * The only code that talks to Strava. Every request goes to
 * `STRAVA_API_BASE` (default https://www.strava.com), so tests point it at a
 * stub. Endpoints: developers.strava.com/docs/authentication/ and
 * developers.strava.com/docs/reference/.
 */
import { z } from "zod";
import { stravaApiBase, stravaCredentials } from "./config";

/** Read every activity, including "Only You" ones; also enables activity webhooks. */
export const STRAVA_SCOPE = "activity:read_all";

const TIMEOUT_MS = 10_000;

export class StravaApiError extends Error {
  constructor(
    readonly status: number,
    readonly path: string,
  ) {
    super(`Strava ${path} answered ${status}`);
    this.name = "StravaApiError";
  }
}

const tokenSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
  /** Seconds since the epoch. */
  expires_at: z.number().int(),
});

const exchangeSchema = tokenSchema.extend({
  athlete: z.object({
    id: z.number().int().positive(),
    firstname: z.string().nullish(),
    lastname: z.string().nullish(),
  }),
});

export type StravaTokens = { accessToken: string; refreshToken: string; expiresAt: Date };
export type StravaExchange = StravaTokens & {
  athlete: { id: number; firstname?: string | null; lastname?: string | null };
};

function toTokens(t: z.infer<typeof tokenSchema>): StravaTokens {
  return {
    accessToken: t.access_token,
    refreshToken: t.refresh_token,
    expiresAt: new Date(t.expires_at * 1000),
  };
}

async function request(
  path: string,
  init: { method?: "GET" | "POST"; form?: Record<string, string>; accessToken?: string } = {},
): Promise<Response> {
  const headers: Record<string, string> = { accept: "application/json" };
  if (init.accessToken) headers.authorization = `Bearer ${init.accessToken}`;
  return fetch(`${stravaApiBase()}${path}`, {
    method: init.method ?? "GET",
    headers,
    body: init.form ? new URLSearchParams(init.form) : undefined,
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
}

async function json(path: string, res: Response): Promise<unknown> {
  if (!res.ok) throw new StravaApiError(res.status, path);
  return res.json();
}

export const stravaClient = {
  /** Where the Connect button sends the browser. */
  authorizeUrl(state: string, redirectUri: string): string {
    const url = new URL(`${stravaApiBase()}/oauth/authorize`);
    url.searchParams.set("client_id", stravaCredentials().clientId);
    url.searchParams.set("redirect_uri", redirectUri);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("approval_prompt", "auto");
    url.searchParams.set("scope", STRAVA_SCOPE);
    url.searchParams.set("state", state);
    return url.toString();
  },

  /** Trade the callback's `code` for tokens and the athlete's summary. */
  async exchangeCode(code: string): Promise<StravaExchange> {
    const { clientId, clientSecret } = stravaCredentials();
    const path = "/oauth/token";
    const res = await request(path, {
      method: "POST",
      form: {
        client_id: clientId,
        client_secret: clientSecret,
        code,
        grant_type: "authorization_code",
      },
    });
    const body = exchangeSchema.parse(await json(path, res));
    return { ...toTokens(body), athlete: body.athlete };
  },

  /** New tokens; Strava may rotate the refresh token, so store both. */
  async refresh(refreshToken: string): Promise<StravaTokens> {
    const { clientId, clientSecret } = stravaCredentials();
    const path = "/oauth/token";
    const res = await request(path, {
      method: "POST",
      form: {
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: "refresh_token",
        refresh_token: refreshToken,
      },
    });
    return toTokens(tokenSchema.parse(await json(path, res)));
  },

  /** Revoke the app's access; Strava invalidates every token for this athlete. */
  async deauthorize(accessToken: string): Promise<void> {
    const path = "/oauth/deauthorize";
    const res = await request(path, { method: "POST", form: { access_token: accessToken } });
    if (!res.ok) throw new StravaApiError(res.status, path);
  },

  /** One page of the athlete's activities that started after `after`, oldest Strava order. */
  async listActivities(
    accessToken: string,
    after: Date,
    page: number,
    perPage: number,
  ): Promise<unknown[]> {
    const params = new URLSearchParams({
      after: String(Math.floor(after.getTime() / 1000)),
      page: String(page),
      per_page: String(perPage),
    });
    const path = "/api/v3/athlete/activities";
    const body = await json(path, await request(`${path}?${params}`, { accessToken }));
    return z.array(z.unknown()).parse(body);
  },

  /** One activity, or null when Strava says it doesn't exist (deleted, or not this athlete's). */
  async getActivity(accessToken: string, id: number): Promise<unknown | null> {
    const path = `/api/v3/activities/${id}`;
    const res = await request(path, { accessToken });
    if (res.status === 404) return null;
    return json(path, res);
  },

  /**
   * Whether Strava still accepts this access token. A deauthorized app's
   * tokens are all invalid, so a 401 confirms a deauthorization event.
   */
  async tokenAccepted(accessToken: string): Promise<boolean> {
    const path = "/api/v3/athlete";
    const res = await request(path, { accessToken });
    if (res.status === 401) return false;
    if (!res.ok) throw new StravaApiError(res.status, path);
    return true;
  },
};
