/**
 * The emails sent about coaching requests. Pure: they take the origin to
 * link to, so they can be tested without the environment.
 */
import { displayName } from "@/lib/display-name";
import { buildMessage, cleanName, type Message } from "@/lib/email/message";
import type { CoachingPerson } from "./index";

/** To the addressee of a coaching request: someone asks them to be their trainer. */
export function requestSentEmail(student: CoachingPerson, origin: string): Message {
  const name = cleanName(displayName(student));
  return buildMessage({
    subject: `${name} wants you as their trainer`,
    paragraphs: [
      `${name} sent you a coaching request: they would like you to be their trainer.`,
      "Sign in with this email address to accept or decline it.",
    ],
    link: { label: "Open Students", url: new URL("/app/students", origin).toString() },
  });
}

/** To the student: the addressee accepted and is now their trainer. */
export function requestAcceptedEmail(trainer: CoachingPerson, origin: string): Message {
  const name = cleanName(displayName(trainer));
  return buildMessage({
    subject: `${name} accepted your coaching request`,
    paragraphs: [`${name} is now your trainer. They can see and plan your training.`],
    link: { label: "Open Settings", url: new URL("/app/settings", origin).toString() },
  });
}

/**
 * To the student: the addressee declined. Names the address they asked
 * rather than the account behind it; that is all the student gave us.
 */
export function requestDeclinedEmail(trainerEmail: string, origin: string): Message {
  const address = cleanName(trainerEmail);
  return buildMessage({
    subject: "Your coaching request was declined",
    paragraphs: [
      `Your coaching request to ${address} was declined.`,
      "You can ask someone else from Settings.",
    ],
    link: { label: "Open Settings", url: new URL("/app/settings", origin).toString() },
  });
}
