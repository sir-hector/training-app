import type { AcceptRequestError, InviteError, RequestError } from "./index";

/** What to tell the user when an invite link can't be accepted. */
export function inviteErrorMessage(reason: InviteError): string {
  switch (reason) {
    case "not_found":
      return "This invite link isn't valid. Ask your trainer for a new one.";
    case "expired":
      return "This invite link has expired. Ask your trainer for a new one.";
    case "used":
      return "This invite link has already been used. Ask your trainer for a new one.";
    case "own_link":
      return "This is your own invite link. Share it with the person you want to coach.";
    case "already_coached":
      return "You already have a trainer. End that coaching first, then open this link again.";
  }
}

/**
 * What to tell the sender when a coaching request can't be sent. None of
 * these depend on whether the address has an account.
 */
export function requestErrorMessage(reason: RequestError): string {
  switch (reason) {
    case "own_email":
      return "That's your own email address. Enter the address of the person you want as your trainer.";
    case "has_trainer":
      return "You already have a trainer. End that coaching first to ask someone else.";
    case "already_pending":
      return "You already have a pending request. Cancel it to ask someone else.";
    case "rate_limited":
      return "You've sent the most requests allowed for one day. Try again tomorrow.";
  }
}

/** What to tell the addressee when accepting a coaching request fails. */
export function acceptRequestErrorMessage(reason: AcceptRequestError): string {
  switch (reason) {
    case "not_found":
      return "This request is no longer open. It may have been cancelled.";
    case "already_coached":
      return "This person already has a trainer now. They can end that coaching and ask again.";
  }
}
