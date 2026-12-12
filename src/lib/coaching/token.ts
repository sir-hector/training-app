/**
 * Invite-link tokens. The token travels only inside the link; the database
 * keeps its SHA-256, so a leaked table can't be turned into working links.
 */
import { createHash, randomBytes } from "node:crypto";

/** 32 random bytes, base64url: 43 characters, no padding. */
export const TOKEN_BYTES = 32;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function generateToken(): string {
  return randomBytes(TOKEN_BYTES).toString("base64url");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** True for strings `generateToken` could have produced; check before any DB access. */
export function isTokenFormat(value: unknown): value is string {
  return typeof value === "string" && TOKEN_PATTERN.test(value);
}
