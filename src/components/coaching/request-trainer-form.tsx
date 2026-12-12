"use client";

import { useActionState } from "react";
import { Send } from "lucide-react";
import { sendCoachingRequest, type RequestTrainerState } from "@/app/app/settings/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const initial: RequestTrainerState = { status: "idle" };

/**
 * "Request a trainer by email". On success the server re-renders the page
 * with the pending request in this form's place, so the only state kept
 * here is an error.
 */
export function RequestTrainerForm() {
  const [state, formAction, pending] = useActionState(sendCoachingRequest, initial);
  return (
    <form action={formAction} className="flex flex-col gap-2">
      <Label htmlFor="trainer-email">Request a trainer by email</Label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          id="trainer-email"
          name="email"
          type="email"
          required
          maxLength={254}
          autoComplete="off"
          placeholder="trainer@example.com"
          aria-invalid={state.status === "error" || undefined}
        />
        <Button type="submit" disabled={pending} className="shrink-0 self-start">
          <Send data-icon="inline-start" />
          {pending ? "Sending…" : "Send request"}
        </Button>
      </div>
      <p className="text-muted-foreground text-xs">
        They&apos;ll see your request in the app when they sign in with that address.
      </p>
      {state.status === "error" && (
        <p role="alert" className="text-destructive text-sm">
          {state.message}
        </p>
      )}
    </form>
  );
}
