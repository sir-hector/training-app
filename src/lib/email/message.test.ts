import { describe, expect, it } from "vitest";
import { buildMessage, cleanName, escapeHtml } from "./message";

describe("escapeHtml", () => {
  it("escapes the five HTML-special characters", () => {
    expect(escapeHtml(`<a href="x">Tom & Jerry's</a>`)).toBe(
      "&lt;a href=&quot;x&quot;&gt;Tom &amp; Jerry&#39;s&lt;/a&gt;",
    );
  });
});

describe("cleanName", () => {
  it("collapses whitespace and line breaks", () => {
    expect(cleanName("  Ola\r\n  Nowak\t ")).toBe("Ola Nowak");
  });

  it("caps long names at 80 characters", () => {
    const name = cleanName("x".repeat(200));
    expect(name).toHaveLength(80);
    expect(name.endsWith("…")).toBe(true);
  });
});

describe("buildMessage", () => {
  const message = buildMessage({
    subject: "Hello\nthere",
    paragraphs: ["<b>Ola</b> says hi.", "Second line."],
    link: { label: "Open Students", url: "https://app.example/app/students" },
  });

  it("keeps the subject on one line", () => {
    expect(message.subject).toBe("Hello there");
  });

  it("escapes paragraphs in the HTML body and links once", () => {
    expect(message.html).toContain("<p>&lt;b&gt;Ola&lt;/b&gt; says hi.</p>");
    expect(message.html).not.toContain("<b>");
    expect(message.html).toContain('<a href="https://app.example/app/students">Open Students</a>');
    expect(message.html).toContain("Inlane");
  });

  it("has a text body with the same words and the bare link", () => {
    expect(message.text).toBe(
      [
        "<b>Ola</b> says hi.",
        "Second line.",
        "Open Students: https://app.example/app/students",
        "— Inlane",
      ].join("\n\n"),
    );
  });

  it("rejects a link that isn't an absolute URL", () => {
    expect(() =>
      buildMessage({ subject: "s", paragraphs: [], link: { label: "l", url: "/relative" } }),
    ).toThrow();
  });
});
