/**
 * Tells people about coaching requests outside the app, by email. The
 * coaching module calls it after each write, once the response is out, and
 * swallows failures, so a broken sender never breaks the action. Without
 * `RESEND_API_KEY` the email sender only logs (see `@/lib/email`).
 */
import { appOrigin } from "@/lib/app-origin";
import { getEmailSender, type EmailSender } from "@/lib/email";
import { requestAcceptedEmail, requestDeclinedEmail, requestSentEmail } from "./emails";
import type { CoachingPerson, CoachingRequestView } from "./index";

export type RequestSentEvent = { request: CoachingRequestView; student: CoachingPerson };
export type RequestDecidedEvent = {
  request: CoachingRequestView;
  student: CoachingPerson;
  trainer: CoachingPerson;
};

export interface CoachingNotifier {
  /** A student sent a request to `request.trainerEmail`. */
  requestSent(event: RequestSentEvent): Promise<void>;
  /** The addressee accepted; the relationship now exists. */
  requestAccepted(event: RequestDecidedEvent): Promise<void>;
  /** The addressee declined. */
  requestDeclined(event: RequestDecidedEvent): Promise<void>;
}

/**
 * Emails the addressee when a request arrives, and the student when it is
 * decided. A student without an email address is skipped.
 */
export function emailNotifier(
  sender: () => EmailSender = getEmailSender,
  origin: () => string = appOrigin,
): CoachingNotifier {
  return {
    async requestSent({ request, student }) {
      await sender().send({
        to: request.trainerEmail,
        ...requestSentEmail(student, origin()),
        idempotencyKey: `coaching-request-sent/${request.id}`,
      });
    },
    async requestAccepted({ request, student, trainer }) {
      if (!student.email) return;
      await sender().send({
        to: student.email,
        ...requestAcceptedEmail(trainer, origin()),
        idempotencyKey: `coaching-request-accepted/${request.id}`,
      });
    },
    async requestDeclined({ request, student }) {
      if (!student.email) return;
      await sender().send({
        to: student.email,
        ...requestDeclinedEmail(request.trainerEmail, origin()),
        idempotencyKey: `coaching-request-declined/${request.id}`,
      });
    },
  };
}

export function getNotifier(): CoachingNotifier {
  return emailNotifier();
}
