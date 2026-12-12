import { describe, expect, it } from "vitest";
import { displayName } from "./index";

describe("displayName", () => {
  it("prefers the name", () => {
    expect(displayName({ name: "Ola", email: "ola@example.com" })).toBe("Ola");
  });

  it("falls back to the email when the name is missing or blank", () => {
    expect(displayName({ name: null, email: "ola@example.com" })).toBe("ola@example.com");
    expect(displayName({ name: "   ", email: "ola@example.com" })).toBe("ola@example.com");
    expect(displayName({ email: "ola@example.com" })).toBe("ola@example.com");
  });

  it("has a neutral label when both are missing", () => {
    expect(displayName({ name: null, email: null })).toBe("Unknown user");
  });
});
