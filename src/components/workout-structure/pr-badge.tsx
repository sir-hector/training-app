import { cn } from "@/lib/utils";

/**
 * The small "PR" (personal record) badge: on the calendar's workout card,
 * in the workout dialog and in an exercise's session table. `label` says
 * what the record was, for screen readers and as a tooltip.
 */
export function PrBadge({ label, className }: { label: string; className?: string }) {
  return (
    <span
      data-slot="pr-badge"
      role="img"
      aria-label={label}
      title={label}
      className={cn(
        "bg-brand text-brand-foreground inline-flex h-3.5 shrink-0 items-center rounded-sm px-0.5 text-[0.6rem] leading-none font-bold tracking-wide sm:h-4 sm:px-1",
        className,
      )}
    >
      PR
    </span>
  );
}
