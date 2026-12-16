/**
 * Encryption at rest for Strava tokens: AES-256-GCM with the 32-byte key in
 * `STRAVA_TOKEN_KEY` (base64, e.g. `openssl rand -base64 32`). A leaked
 * database dump holds no usable tokens without the key.
 *
 * Format: `v1.<iv>.<tag>.<ciphertext>`, each part base64url. A fresh random
 * 12-byte IV per encryption; the 16-byte tag authenticates the ciphertext, so
 * a tampered value fails to decrypt instead of decrypting to garbage.
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { stravaTokenKey } from "./config";

const VERSION = "v1";
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** Decode and check a base64 key; throws unless it is exactly 32 bytes. */
export function parseTokenKey(raw: string | undefined = stravaTokenKey()): Buffer {
  if (!raw) throw new Error("STRAVA_TOKEN_KEY must be set (openssl rand -base64 32).");
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) throw new Error("STRAVA_TOKEN_KEY must be 32 bytes, base64-encoded.");
  return key;
}

export function encryptToken(plain: string, key: Buffer = parseTokenKey()): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv, tag, ciphertext]
    .map((p) => (typeof p === "string" ? p : p.toString("base64url")))
    .join(".");
}

/** Throws when the value is malformed, was tampered with, or was encrypted with another key. */
export function decryptToken(value: string, key: Buffer = parseTokenKey()): string {
  const parts = value.split(".");
  if (parts.length !== 4 || parts[0] !== VERSION) throw new Error("Not an encrypted token.");
  const [, ivPart, tagPart, dataPart] = parts;
  const iv = Buffer.from(ivPart, "base64url");
  const tag = Buffer.from(tagPart, "base64url");
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES)
    throw new Error("Not an encrypted token.");
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([
    decipher.update(Buffer.from(dataPart, "base64url")),
    decipher.final(),
  ]).toString("utf8");
}
