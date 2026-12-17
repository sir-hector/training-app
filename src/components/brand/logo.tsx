import Link from "next/link";
import { cn } from "@/lib/utils";

/** The app's name, wherever it is written out. */
export const APP_NAME = "Inlane";

/**
 * The logo: a running track with you on it (the brand dot). The track takes
 * the current text color, so it is navy on light and paper on dark; the dot
 * is always the brand tartan. Sources and the fixed-color files for icons
 * are in `docs/brand`.
 */
export function LogoMark({ className, label }: { className?: string; label?: string }) {
  return (
    <svg
      viewBox="0 0 64 64"
      className={className}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <rect
        x="5"
        y="15"
        width="54"
        height="34"
        rx="17"
        fill="none"
        stroke="currentColor"
        strokeWidth="5"
      />
      <rect
        x="15"
        y="25"
        width="34"
        height="14"
        rx="7"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        opacity="0.45"
      />
      <circle cx="44" cy="15" r="7" className="fill-brand" />
    </svg>
  );
}

/**
 * The logo at the start of every app header, linking home to the calendar.
 * Its name avoids the word "Calendar": the nav has a "Calendar" link too.
 */
export function HomeLogo() {
  return (
    <Link
      href="/app"
      aria-label={`${APP_NAME} home`}
      title={APP_NAME}
      className="text-primary focus-visible:ring-ring/50 shrink-0 rounded-md outline-none focus-visible:ring-3"
    >
      <LogoMark className={cn("size-8 sm:size-9")} />
    </Link>
  );
}
