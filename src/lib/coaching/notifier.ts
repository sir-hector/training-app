/**
 * Hook for telling people about coaching requests outside the app (email,
 * later). This slice ships a no-op; the email slice only replaces the body
 * of `getNotifier()`. The coaching module calls it after each write and
 * swallows failures, so a broken sender never breaks the action.
 */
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

export const noopNotifier: CoachingNotifier = {
  async requestSent() {},
  async requestAccepted() {},
  async requestDeclined() {},
};

export function getNotifier(): CoachingNotifier {
  return noopNotifier;
}
