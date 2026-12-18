"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { ClipboardList, X } from "lucide-react";
import { dismissProfileReminder } from "@/app/app/training-profile/actions";
import { Button } from "@/components/ui/button";

/**
 * "Tell us about your training": a small reminder on the owner's calendar
 * while their training profile is incomplete. Closing it hides it at once
 * and for good.
 */
export function ProfileReminder() {
  const [hidden, setHidden] = useState(false);
  const [, start] = useTransition();
  if (hidden) return null;

  const dismiss = () => {
    setHidden(true);
    start(async () => {
      await dismissProfileReminder();
    });
  };

  return (
    <section
      aria-label="Training profile reminder"
      data-slot="profile-reminder"
      className="bg-card border-brand/40 flex items-center gap-2 rounded-lg border py-1.5 pr-1.5 pl-3 text-sm"
    >
      <ClipboardList className="text-brand size-4 shrink-0" aria-hidden />
      <p className="min-w-0 flex-1 leading-snug">
        <Link
          href="/app/training-profile"
          className="font-medium underline underline-offset-4 hover:no-underline"
        >
          Tell us about your training
        </Link>
        <span className="text-muted-foreground max-sm:hidden">
          {" "}
          · your goal, where you are now and when you can train
        </span>
      </p>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        onClick={dismiss}
        aria-label="Dismiss reminder"
        title="Dismiss"
      >
        <X aria-hidden />
      </Button>
    </section>
  );
}
