"use client";

import { useState, useTransition } from "react";
import { X } from "lucide-react";
import { cancelCoachingRequest } from "@/app/app/settings/actions";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/format-date";

type Props = {
  request: { id: string; trainerEmail: string; createdAt: Date };
  timeZone: string;
};

/** The sender's pending coaching request, with Cancel. The page revalidates on success. */
export function PendingRequest({ request, timeZone }: Props) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const cancel = () => {
    setError(null);
    start(async () => {
      const result = await cancelCoachingRequest(request.id);
      if (!result.ok) setError(result.message);
    });
  };

  return (
    <div className="flex flex-col gap-2" role="group" aria-label="Pending request">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
        <div className="flex min-w-0 flex-1 flex-col">
          {/* The address is the point here, so wrap it rather than truncate. */}
          <span className="font-medium break-all">Request sent to {request.trainerEmail}</span>
          <span className="text-muted-foreground text-sm">
            Waiting for them to accept · sent {formatDate(request.createdAt, timeZone)}
          </span>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={cancel}
          disabled={pending}
          aria-label="Cancel request"
          className="self-start"
        >
          <X data-icon="inline-start" />
          {pending ? "Cancelling…" : "Cancel"}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
    </div>
  );
}
