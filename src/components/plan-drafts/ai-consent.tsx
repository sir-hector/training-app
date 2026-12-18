"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { consentToAiDrafts } from "@/app/app/plans/draft/actions";
import { Button, buttonVariants } from "@/components/ui/button";

/**
 * The one-time consent before a user's first AI draft: what is sent, to
 * whom, and what never is. Agreeing reloads the page, which then shows the
 * draft form.
 */
export function AiConsent({ provider, external }: { provider: string; external: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const agree = () => {
    setError(null);
    start(async () => {
      const result = await consentToAiDrafts();
      if (result.ok) router.refresh();
      else setError("Couldn't save that. Sign in again and retry.");
    });
  };

  return (
    <section
      aria-labelledby="ai-consent-title"
      data-slot="ai-consent"
      className="bg-card flex flex-col gap-4 rounded-xl border p-4 text-sm sm:p-5"
    >
      <div className="flex items-start gap-3">
        <ShieldCheck className="text-brand mt-0.5 size-5 shrink-0" aria-hidden />
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id="ai-consent-title" className="font-heading text-lg font-semibold">
            Before your first draft
          </h2>
          <p className="text-muted-foreground">
            To draft a plan, Inlane sends your training data to {provider}.
          </p>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <h3 className="font-medium">What is sent</h3>
          <ul className="text-muted-foreground list-disc space-y-1 pl-5">
            <li>Your goal and target; for a race, its distance and weekday</li>
            <li>Your experience, running numbers and lifts</li>
            <li>Your limitations, as you wrote them</li>
            <li>The days and minutes you can train, sessions per sport and equipment</li>
          </ul>
        </div>
        <div className="flex flex-col gap-1.5">
          <h3 className="font-medium">What is never sent</h3>
          <ul className="text-muted-foreground list-disc space-y-1 pl-5">
            <li>Your name, email or account</li>
            <li>Your events’ names and dates</li>
            <li>Your workouts, check-ins, body weight or Strava data</li>
          </ul>
        </div>
      </div>

      {external && (
        <p className="text-muted-foreground">
          On the free tier, Google may use what it is sent to improve its products. Only write
          limitations you are happy to share.
        </p>
      )}

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Link href="/app/plans" className={buttonVariants({ variant: "outline" })}>
          Not now
        </Link>
        <Button type="button" onClick={agree} disabled={pending}>
          {pending ? "Saving…" : "Agree and continue"}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </section>
  );
}
