import { describe, expect, it } from "vitest";
import { generateToken, hashToken, isTokenFormat } from "./token";

describe("invite tokens", () => {
  it("generates 43-character base64url tokens that differ each time", () => {
    const a = generateToken();
    const b = generateToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(isTokenFormat(a)).toBe(true);
    expect(a).not.toBe(b);
  });

  it("hashes deterministically to 64 hex characters, never equal to the token", () => {
    const token = generateToken();
    const hash = hashToken(token);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken(token)).toBe(hash);
    expect(hash).not.toBe(token);
    expect(hashToken(generateToken())).not.toBe(hash);
  });

  it("rejects anything that isn't a token", () => {
    expect(isTokenFormat("")).toBe(false);
    expect(isTokenFormat("abc")).toBe(false);
    expect(isTokenFormat("a".repeat(42))).toBe(false);
    expect(isTokenFormat("a".repeat(44))).toBe(false);
    expect(isTokenFormat(`${"a".repeat(42)}=`)).toBe(false);
    expect(isTokenFormat(`${"a".repeat(42)}/`)).toBe(false);
    expect(isTokenFormat(null)).toBe(false);
    expect(isTokenFormat(42)).toBe(false);
  });
});
