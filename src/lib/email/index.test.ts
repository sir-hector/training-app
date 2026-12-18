import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const resend = vi.hoisted(() => ({
  constructed: vi.fn(),
  send: vi.fn(),
}));

vi.mock("resend", () => ({
  Resend: class {
    emails = { send: resend.send };
    constructor(key: string) {
      resend.constructed(key);
    }
  },
}));

import { getEmailSender, isEmailEnabled } from "./index";

const email = {
  to: "marek@example.com",
  subject: "Hi",
  html: "<p>Hi</p>",
  text: "Hi",
  idempotencyKey: "test/1",
};

beforeEach(() => {
  resend.constructed.mockReset();
  resend.send.mockReset();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("without RESEND_API_KEY", () => {
  it("sends nothing and logs the would-be email", async () => {
    vi.stubEnv("RESEND_API_KEY", "");
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    expect(isEmailEnabled()).toBe(false);
    await getEmailSender().send(email);
    expect(resend.constructed).not.toHaveBeenCalled();
    expect(resend.send).not.toHaveBeenCalled();
    expect(info).toHaveBeenCalledOnce();
    expect(info.mock.calls[0][0]).toContain("to=marek@example.com subject=Hi");
  });

  it("treats a blank key as unset", () => {
    vi.stubEnv("RESEND_API_KEY", "   ");
    expect(isEmailEnabled()).toBe(false);
  });
});

describe("with RESEND_API_KEY", () => {
  beforeEach(() => {
    vi.stubEnv("RESEND_API_KEY", "re_test");
    vi.stubEnv("EMAIL_FROM", "Inlane <noreply@mail.example>");
  });

  it("sends through Resend from EMAIL_FROM with the idempotency key", async () => {
    resend.send.mockResolvedValue({ data: { id: "e1" }, error: null });
    await getEmailSender().send(email);
    expect(resend.constructed).toHaveBeenCalledWith("re_test");
    expect(resend.send).toHaveBeenCalledWith(
      {
        from: "Inlane <noreply@mail.example>",
        to: "marek@example.com",
        subject: "Hi",
        html: "<p>Hi</p>",
        text: "Hi",
      },
      { idempotencyKey: "test/1" },
    );
  });

  it("throws when Resend returns an error", async () => {
    resend.send.mockResolvedValue({
      data: null,
      error: { name: "validation_error", message: "bad from" },
    });
    await expect(getEmailSender().send(email)).rejects.toThrow(/validation_error.*bad from/);
  });

  it("refuses to run without EMAIL_FROM", () => {
    vi.stubEnv("EMAIL_FROM", "");
    expect(() => getEmailSender()).toThrow(/EMAIL_FROM/);
  });
});
