import { describe, expect, it } from "vitest";
import { STATE_TTL_MS, signState, verifyState } from "./state";

const secret = "test-auth-secret";
const now = new Date("2026-12-15T12:00:00Z");
const later = (ms: number) => new Date(now.getTime() + ms);

describe("OAuth state", () => {
  it("verifies for the same user within ten minutes", () => {
    const state = signState("user-1", now, secret);
    expect(verifyState(state, "user-1", now, secret)).toBe(true);
    expect(verifyState(state, "user-1", later(STATE_TTL_MS - 1000), secret)).toBe(true);
  });

  it("differs on every Connect click", () => {
    expect(signState("user-1", now, secret)).not.toBe(signState("user-1", now, secret));
  });

  it("rejects an expired state", () => {
    const state = signState("user-1", now, secret);
    expect(verifyState(state, "user-1", later(STATE_TTL_MS), secret)).toBe(false);
    expect(verifyState(state, "user-1", later(STATE_TTL_MS + 60_000), secret)).toBe(false);
  });

  it("rejects another user's state", () => {
    const state = signState("user-1", now, secret);
    expect(verifyState(state, "user-2", now, secret)).toBe(false);
  });

  it("rejects a tampered payload or signature", () => {
    const state = signState("user-1", now, secret);
    const [payload, signature] = state.split(".");
    const forged = Buffer.from(
      JSON.stringify({ u: "user-2", e: now.getTime() + STATE_TTL_MS, n: "x" }),
    ).toString("base64url");
    expect(verifyState(`${forged}.${signature}`, "user-2", now, secret)).toBe(false);
    // Every other last character, including ones that differ only in
    // base64url's unused bits and so decode to the same bytes.
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    for (const c of alphabet.replace(signature.slice(-1), "")) {
      const flipped = `${signature.slice(0, -1)}${c}`;
      expect(verifyState(`${payload}.${flipped}`, "user-1", now, secret)).toBe(false);
    }
  });

  it("rejects a state signed with another secret", () => {
    const state = signState("user-1", now, "other-secret");
    expect(verifyState(state, "user-1", now, secret)).toBe(false);
  });

  it("rejects junk", () => {
    for (const junk of [undefined, null, 42, "", "abc", "a.b.c", ".", "x".repeat(600)]) {
      expect(verifyState(junk, "user-1", now, secret)).toBe(false);
    }
  });
});
