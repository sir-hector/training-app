import type { InviteError } from "./index";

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
