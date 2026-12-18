/**
 * The OAuth `state` parameter: proof that a callback answers a Connect click
 * made by the same signed-in user, moments ago. It is
 * `<payload>.<signature>`, where the payload (base64url JSON) holds the user
 * id, an expiry and a nonce, and the signature is HMAC-SHA256 over the
 * payload with `AUTH_SECRET`. Verifying it needs no storage.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { stateSecret } from "./config";

/** How long a Connect click stays valid. */
export const STATE_TTL_MS = 10 * 60 * 1000;

type Payload = { u: string; e: number; n: string };

function sign(payload: string, secret: string): Buffer {
  return createHmac("sha256", secret).update(`strava-state.${payload}`).digest();
}

export function signState(
  userId: string,
  now: Date = new Date(),
  secret: string = stateSecret(),
): string {
  const payload: Payload = {
    u: userId,
    e: now.getTime() + STATE_TTL_MS,
    n: randomBytes(12).toString("base64url"),
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${encoded}.${sign(encoded, secret).toString("base64url")}`;
}

/**
 * True only for a state this app signed, for `userId`, that hasn't expired.
 * Any malformed, tampered, foreign or stale value is false.
 */
export function verifyState(
  state: unknown,
  userId: string,
  now: Date = new Date(),
  secret: string = stateSecret(),
): boolean {
  if (typeof state !== "string" || state.length > 512) return false;
  const parts = state.split(".");
  if (parts.length !== 2) return false;
  const [encoded, signature] = parts;

  // Compare the text, not the decoded bytes: base64url's last character
  // carries unused bits, so several spellings decode to the same bytes.
  const expected = Buffer.from(sign(encoded, secret).toString("base64url"));
  const given = Buffer.from(signature);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return false;

  let payload: Partial<Payload>;
  try {
    payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
  } catch {
    return false;
  }
  return payload.u === userId && typeof payload.e === "number" && payload.e > now.getTime();
}
