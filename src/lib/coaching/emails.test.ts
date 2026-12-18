import { describe, expect, it } from "vitest";
import { requestAcceptedEmail, requestDeclinedEmail, requestSentEmail } from "./emails";

const origin = "https://inlane.example";
const ola = { id: "s1", name: "Ola Nowak", email: "ola@example.com" };
const marek = { id: "t1", name: "Marek", email: "marek@example.com" };

describe("requestSentEmail", () => {
  it("names the student and links to Students", () => {
    const m = requestSentEmail(ola, origin);
    expect(m.subject).toBe("Ola Nowak wants you as their trainer");
    expect(m.html).toContain("Ola Nowak sent you a coaching request");
    expect(m.html).toContain('href="https://inlane.example/app/students"');
    expect(m.text).toContain("Open Students: https://inlane.example/app/students");
    expect(m.text).toContain("Inlane");
  });

  it("falls back to the student's email when they have no name", () => {
    const m = requestSentEmail({ ...ola, name: null }, origin);
    expect(m.subject).toBe("ola@example.com wants you as their trainer");
  });

  it("escapes a hostile name in HTML and keeps the subject on one line", () => {
    const m = requestSentEmail(
      { ...ola, name: `<img src=x onerror="alert(1)">\nBcc: evil@example.com` },
      origin,
    );
    expect(m.html).not.toContain("<img");
    expect(m.html).toContain(
      "&lt;img src=x onerror=&quot;alert(1)&quot;&gt; Bcc: evil@example.com",
    );
    expect(m.subject).not.toMatch(/[\r\n]/);
    // The text body is plain text: the name is there verbatim, minus the line break.
    expect(m.text).toContain(`<img src=x onerror="alert(1)"> Bcc: evil@example.com sent you`);
  });
});

describe("requestAcceptedEmail", () => {
  it("names the trainer and links to Settings", () => {
    const m = requestAcceptedEmail(marek, origin);
    expect(m.subject).toBe("Marek accepted your coaching request");
    expect(m.html).toContain("Marek is now your trainer.");
    expect(m.html).toContain('href="https://inlane.example/app/settings"');
    expect(m.text).toContain("Open Settings: https://inlane.example/app/settings");
  });

  it("escapes the trainer's name", () => {
    const m = requestAcceptedEmail({ ...marek, name: "Tom & <Jerry>" }, origin);
    expect(m.html).toContain("Tom &amp; &lt;Jerry&gt; is now your trainer.");
    expect(m.subject).toBe("Tom & <Jerry> accepted your coaching request");
  });
});

describe("requestDeclinedEmail", () => {
  it("names the address asked, not the account, and links to Settings", () => {
    const m = requestDeclinedEmail("marek@example.com", origin);
    expect(m.subject).toBe("Your coaching request was declined");
    expect(m.html).toContain("Your coaching request to marek@example.com was declined.");
    expect(m.html).not.toContain("Marek ");
    expect(m.text).toContain("Open Settings: https://inlane.example/app/settings");
  });
});
