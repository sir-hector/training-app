"use client";

import { useActionState } from "react";
import Link from "next/link";
import { acceptInvite, type AcceptInviteState } from "@/app/invite/[token]/actions";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const initial: AcceptInviteState = { status: "idle" };

/** Accept (writes, then redirects to settings) or Decline (just leaves). */
export function AcceptInviteForm({ token }: { token: string }) {
  const [state, formAction, pending] = useActionState(acceptInvite, initial);
  return (
    <form action={formAction} className="flex flex-col items-center gap-3">
      <input type="hidden" name="token" value={token} />
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? "Accepting…" : "Accept"}
        </Button>
        {/* A real link: declining is just leaving. */}
        <Link href="/app" className={cn(buttonVariants({ variant: "outline" }))}>
          Decline
        </Link>
      </div>
      {state.status === "error" && (
        <p role="alert" className="text-destructive text-sm">
          {state.message}
        </p>
      )}
    </form>
  );
}
