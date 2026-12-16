import type { StravaStatus } from "@/lib/strava";
import { StravaConnectedActions } from "./strava-connected-actions";

/** What `/api/strava/callback` reports back through `?strava=`. */
const OUTCOMES: Record<string, { text: string; error: boolean }> = {
  connected: { text: "Strava connected.", error: false },
  partial: {
    text: "Strava connected, but the import didn't finish. Try Sync now.",
    error: true,
  },
  denied: { text: "You didn't allow access on Strava, so nothing was connected.", error: true },
  scope: {
    text: "Strava needs permission to read your activities. Connect again and keep that box ticked.",
    error: true,
  },
  expired: { text: "That Strava link expired. Connect again.", error: true },
  failed: { text: "Couldn't connect to Strava. Try again in a minute.", error: true },
};

type Props = {
  status: StravaStatus | null;
  /** The `strava` search param, if any. */
  outcome?: string;
};

/**
 * The Strava card on Settings: the official Connect button, or who is
 * connected and how many activities are stored. Only the owner ever sees
 * this; render it only when `isStravaEnabled()`.
 */
export function StravaCard({ status, outcome }: Props) {
  const message = outcome ? OUTCOMES[outcome] : undefined;

  return (
    <section aria-labelledby="strava-heading" className="flex flex-col gap-3">
      <h2 id="strava-heading" className="text-lg font-semibold">
        Strava
      </h2>
      <div
        className="bg-card flex flex-col gap-3 rounded-xl border p-3 sm:p-4"
        data-slot="strava-card"
      >
        {message && (
          <p
            role={message.error ? "alert" : "status"}
            className={message.error ? "text-destructive text-sm" : "text-sm"}
          >
            {message.text}
          </p>
        )}
        {status ? (
          <>
            <p className="text-sm">
              Connected as <span className="font-medium">{status.athleteName}</span> ·{" "}
              <span data-slot="strava-count">
                {status.activityCount} {status.activityCount === 1 ? "activity" : "activities"}{" "}
                synced
              </span>
            </p>
            <p className="text-muted-foreground text-xs sm:text-sm">
              Your Strava activities are visible only to you, never to your trainer.
            </p>
            <StravaConnectedActions />
          </>
        ) : (
          <>
            <p className="text-muted-foreground text-sm">
              Import your recent activities from Strava (and anything that syncs to it, like
              Garmin). Only you see them; your trainer never does.
            </p>
            {/* A plain link: the route signs a state and sends the browser to Strava. */}
            <a
              href="/api/strava/connect"
              className="focus-visible:ring-ring/50 self-start rounded-md outline-none focus-visible:ring-3"
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- Strava's official button asset, as provided */}
              <img
                src="/strava/connect-with-strava.svg"
                alt="Connect with Strava"
                width={237}
                height={48}
                className="h-12 w-auto"
              />
            </a>
          </>
        )}
        <PoweredByStrava />
      </div>
    </section>
  );
}

/** Strava's "Powered by Strava" mark, black on light backgrounds and white on dark. */
function PoweredByStrava() {
  return (
    <picture className="self-end">
      <source srcSet="/strava/powered-by-strava-white.svg" media="(prefers-color-scheme: dark)" />
      <img
        src="/strava/powered-by-strava-black.svg"
        alt="Powered by Strava"
        width={365}
        height={37}
        className="h-3.5 w-auto"
      />
    </picture>
  );
}
