"use client";

import { useState, useTransition } from "react";
import { Check, X } from "lucide-react";
import { acceptCoachingRequest, declineCoachingRequest } from "@/app/app/students/actions";
import { Button } from "@/components/ui/button";
import { displayName } from "@/lib/display-name";
import { formatDate } from "@/lib/format-date";

type Props = {
  request: { id: string; student: { name: string | null; email: string | null }; createdAt: Date };
  timeZone: string;
};

/** One incoming coaching request: who asks, when, Accept and Decline. */
export function RequestRow({ request, timeZone }: Props) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const name = displayName(request.student);
  const showEmail = request.student.email && request.student.email !== name;

  const decide = (
    action: (id: string) => Promise<{ ok: true } | { ok: false; message: string }>,
  ) => {
    setError(null);
    start(async () => {
      const result = await action(request.id);
      if (!result.ok) setError(result.message);
    });
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-3">
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate font-medium">{name}</span>
          <span className="text-muted-foreground truncate text-sm">
            {showEmail && <>{request.student.email} · </>}
            asked {formatDate(request.createdAt, timeZone)}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            type="button"
            size="sm"
            onClick={() => decide(acceptCoachingRequest)}
            disabled={pending}
            aria-label={`Accept request from ${name}`}
          >
            <Check data-icon="inline-start" />
            Accept
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => decide(declineCoachingRequest)}
            disabled={pending}
            aria-label={`Decline request from ${name}`}
          >
            <X data-icon="inline-start" />
            Decline
          </Button>
        </div>
      </div>
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
    </div>
  );
}
