import { describe, expect, it } from "vitest";
import type { Email, EmailSender } from "@/lib/email";
import { emailNotifier } from "./notifier";

function recording() {
  const sent: Email[] = [];
  const sender: EmailSender = {
    async send(email) {
      sent.push(email);
    },
  };
  const notifier = emailNotifier(
    () => sender,
    () => "https://inlane.example",
  );
  return { sent, notifier };
}

const request = { id: "r1", trainerEmail: "marek@example.com", createdAt: new Date() };
const student = { id: "s1", name: "Ola", email: "ola@example.com" };
const trainer = { id: "t1", name: "Marek", email: "marek@example.com" };

describe("emailNotifier", () => {
  it("emails the addressee when a request is sent", async () => {
    const { sent, notifier } = recording();
    await notifier.requestSent({ request, student });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      to: "marek@example.com",
      subject: "Ola wants you as their trainer",
      idempotencyKey: "coaching-request-sent/r1",
    });
    expect(sent[0].text).toContain("https://inlane.example/app/students");
  });

  it("emails the student when the request is accepted or declined", async () => {
    const { sent, notifier } = recording();
    await notifier.requestAccepted({ request, student, trainer });
    await notifier.requestDeclined({ request, student, trainer });
    expect(sent.map((e) => [e.to, e.subject, e.idempotencyKey])).toEqual([
      ["ola@example.com", "Marek accepted your coaching request", "coaching-request-accepted/r1"],
      ["ola@example.com", "Your coaching request was declined", "coaching-request-declined/r1"],
    ]);
  });

  it("skips a student without an email address", async () => {
    const { sent, notifier } = recording();
    const noEmail = { ...student, email: null };
    await notifier.requestAccepted({ request, student: noEmail, trainer });
    await notifier.requestDeclined({ request, student: noEmail, trainer });
    expect(sent).toEqual([]);
  });
});
