import { describe, expect, it } from "vitest";
import { ApiError } from "@google/genai";
import { geminiFailure } from "./gemini";
import { DRAFT_REPLY_JSON_SCHEMA, JSON_SCHEMA_KEYWORDS } from "./response";

/** Every keyword used anywhere in a schema (property names under `properties` aren't keywords). */
function keywordsOf(schema: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(schema)) {
    for (const item of schema) keywordsOf(item, out);
  } else if (schema && typeof schema === "object") {
    for (const [key, value] of Object.entries(schema)) {
      out.add(key);
      if (key === "properties") {
        for (const property of Object.values(value as object)) keywordsOf(property, out);
      } else if (key !== "enum") {
        keywordsOf(value, out);
      }
    }
  }
  return out;
}

describe("DRAFT_REPLY_JSON_SCHEMA", () => {
  it("only uses keywords Gemini's structured output supports", () => {
    const unsupported = [...keywordsOf(DRAFT_REPLY_JSON_SCHEMA)].filter(
      (k) => !JSON_SCHEMA_KEYWORDS.has(k),
    );
    expect(unsupported).toEqual([]);
  });

  it("puts no numeric bounds or array lengths in the schema", () => {
    // Gemini refuses such a schema as having "too many states for serving";
    // the Zod schema enforces the limits instead.
    const used = keywordsOf(DRAFT_REPLY_JSON_SCHEMA);
    for (const k of ["minimum", "maximum", "minItems", "maxItems"]) expect(used.has(k)).toBe(false);
  });
});

describe("geminiFailure", () => {
  it("tells the free tier's quota apart from other failures", () => {
    expect(geminiFailure(new ApiError({ message: "quota", status: 429 }))).toBe("rate_limited");
    expect(geminiFailure(new ApiError({ message: "down", status: 503 }))).toBe("unavailable");
    expect(geminiFailure(new Error("timeout"))).toBe("unavailable");
  });
});
