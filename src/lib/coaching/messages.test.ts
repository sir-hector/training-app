import { describe, expect, it } from "vitest";
import type { InviteError } from "./index";
import { inviteErrorMessage } from "./messages";

describe("inviteErrorMessage", () => {
  it("has a distinct, non-empty message for every reason", () => {
    const reasons: InviteError[] = ["not_found", "expired", "used", "own_link", "already_coached"];
    const messages = reasons.map(inviteErrorMessage);
    expect(messages.every((m) => m.length > 0)).toBe(true);
    expect(new Set(messages).size).toBe(reasons.length);
  });
});
