"use client";

import { useState, useTransition } from "react";
import { Check, Copy, Link2 } from "lucide-react";
import { createInviteLink } from "@/app/app/settings/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatDate } from "@/lib/format-date";

type Created = { url: string; expiresAt: Date };

/**
 * "Create invite link": asks the server for a fresh single-use link and shows
 * it with its expiry and a copy button. Each click makes a new link; old ones
 * stay valid until used or expired.
 */
export function InviteLink({ timeZone }: { timeZone: string }) {
  const [created, setCreated] = useState<Created | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [pending, start] = useTransition();

  const create = () => {
    setError(null);
    setCopied(false);
    start(async () => {
      const result = await createInviteLink();
      if (!result.ok) setError(result.message);
      else setCreated({ url: result.url, expiresAt: new Date(result.expiresAt) });
    });
  };

  const copy = async () => {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(created.url);
      setCopied(true);
    } catch {
      setError("Couldn't copy. Select the link and copy it by hand.");
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <Button type="button" onClick={create} disabled={pending} className="self-start">
        <Link2 data-icon="inline-start" />
        {pending ? "Creating…" : created ? "Create another link" : "Create invite link"}
      </Button>
      {created && (
        <div className="flex flex-col gap-2" role="group" aria-label="Invite link">
          <div className="flex gap-2">
            <Input
              readOnly
              value={created.url}
              aria-label="Invite link"
              onFocus={(e) => e.currentTarget.select()}
              className="font-mono text-xs"
            />
            <Button type="button" variant="outline" onClick={copy} className="shrink-0">
              {copied ? <Check data-icon="inline-start" /> : <Copy data-icon="inline-start" />}
              {copied ? "Copied" : "Copy"}
            </Button>
          </div>
          <p className="text-muted-foreground text-xs">
            Works once, until {formatDate(created.expiresAt, timeZone)}. Send it to the person you
            want to coach.
          </p>
        </div>
      )}
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
    </div>
  );
}
