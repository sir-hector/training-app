import { cn } from "@/lib/utils";

/**
 * Strava's "Powered by Strava" mark, black on light backgrounds and white on
 * dark. Required next to anything shown from Strava.
 */
export function PoweredByStrava({ className }: { className?: string }) {
  return (
    <picture className={cn("shrink-0", className)}>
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
