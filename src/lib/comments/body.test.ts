import { describe, expect, it } from "vitest";
import { COMMENT_BODY_MAX_LENGTH, parseCommentBody } from "./body";

describe("parseCommentBody", () => {
  it("trims the text", () => {
    expect(parseCommentBody("  drop 5 kg next time \n")).toEqual({
      ok: true,
      body: "drop 5 kg next time",
    });
  });

  it("keeps line breaks inside the text", () => {
    expect(parseCommentBody("felt my knee\non rep 3")).toEqual({
      ok: true,
      body: "felt my knee\non rep 3",
    });
  });

  it("rejects an empty or blank comment", () => {
    expect(parseCommentBody("")).toEqual({ ok: false, message: "Write something first." });
    expect(parseCommentBody("   \n ")).toEqual({ ok: false, message: "Write something first." });
  });

  it("accepts exactly the maximum and rejects one more", () => {
    expect(parseCommentBody("a".repeat(COMMENT_BODY_MAX_LENGTH)).ok).toBe(true);
    expect(parseCommentBody("a".repeat(COMMENT_BODY_MAX_LENGTH + 1))).toEqual({
      ok: false,
      message: `Comments can be at most ${COMMENT_BODY_MAX_LENGTH} characters.`,
    });
  });

  it("rejects anything that isn't a string", () => {
    expect(parseCommentBody(null).ok).toBe(false);
    expect(parseCommentBody(42).ok).toBe(false);
  });
});
