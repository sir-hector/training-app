import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { decryptToken, encryptToken, parseTokenKey } from "./crypto";

const key = randomBytes(32);

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("token encryption", () => {
  it("round-trips, with a different ciphertext each time", () => {
    const a = encryptToken("a4b945687g-access", key);
    const b = encryptToken("a4b945687g-access", key);
    expect(a).not.toBe(b);
    expect(a).not.toContain("a4b945687g");
    expect(a.startsWith("v1.")).toBe(true);
    expect(decryptToken(a, key)).toBe("a4b945687g-access");
    expect(decryptToken(b, key)).toBe("a4b945687g-access");
  });

  it("round-trips non-ASCII and empty strings", () => {
    for (const plain of ["", "żółć ✓", "x".repeat(2000)]) {
      expect(decryptToken(encryptToken(plain, key), key)).toBe(plain);
    }
  });

  it("rejects a tampered ciphertext, tag or IV", () => {
    const value = encryptToken("secret", key);
    const [v, iv, tag, data] = value.split(".");
    const flip = (part: string) => {
      const bytes = Buffer.from(part, "base64url");
      bytes[0] ^= 1;
      return bytes.toString("base64url");
    };
    expect(() => decryptToken([v, iv, tag, flip(data)].join("."), key)).toThrow();
    expect(() => decryptToken([v, iv, flip(tag), data].join("."), key)).toThrow();
    expect(() => decryptToken([v, flip(iv), tag, data].join("."), key)).toThrow();
  });

  it("rejects another key and malformed values", () => {
    const value = encryptToken("secret", key);
    expect(() => decryptToken(value, randomBytes(32))).toThrow();
    expect(() => decryptToken("secret", key)).toThrow();
    expect(() => decryptToken(`v2.${value.slice(3)}`, key)).toThrow();
  });

  it("reads a 32-byte base64 key from STRAVA_TOKEN_KEY and refuses anything else", () => {
    vi.stubEnv("STRAVA_TOKEN_KEY", key.toString("base64"));
    expect(parseTokenKey().equals(key)).toBe(true);
    expect(decryptToken(encryptToken("from env"))).toBe("from env");

    vi.stubEnv("STRAVA_TOKEN_KEY", "");
    expect(() => parseTokenKey()).toThrow(/must be set/);
    vi.stubEnv("STRAVA_TOKEN_KEY", randomBytes(16).toString("base64"));
    expect(() => parseTokenKey()).toThrow(/32 bytes/);
  });
});
