import Link from "next/link";
import { ArrowLeft, CalendarDays, ChartColumn, type LucideIcon } from "lucide-react";
import { AppNav } from "@/components/app-nav";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { HomeLogo } from "@/components/brand/logo";

type Tab = "calendar" | "stats";

const TABS: { tab: Tab; label: string; icon: LucideIcon; suffix: string }[] = [
  { tab: "calendar", label: "Calendar", icon: CalendarDays, suffix: "" },
  { tab: "stats", label: "Stats", icon: ChartColumn, suffix: "/stats" },
];

type Props = {
  /** The student's display name. */
  name: string;
  /** "/app/students/{id}". */
  basePath: string;
  current: Tab;
  /** The trainer, for the main navigation. */
  viewerId: string;
};

/**
 * Header for a trainer's view of a student: a persistent banner saying whose
 * calendar this is with a way back, the main navigation, and Calendar/Stats
 * tabs that stay within the student's pages.
 */
export function StudentHeader({ name, basePath, current, viewerId }: Props) {
  return (
    <>
      <div
        role="status"
        data-slot="student-banner"
        className="bg-brand/10 border-brand/30 text-foreground flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm"
      >
        <span className="min-w-0 truncate">
          Viewing <span className="font-semibold">{name}</span>&rsquo;s calendar
        </span>
        <Link
          href="/app"
          className="hover:text-foreground inline-flex shrink-0 items-center gap-1 underline underline-offset-4"
        >
          <ArrowLeft className="size-3.5" aria-hidden />
          Back to mine
        </Link>
      </div>
      <header className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <HomeLogo />
          <h1 className="font-heading min-w-0 truncate text-2xl font-bold tracking-tight sm:text-3xl">
            {name}
          </h1>
        </div>
        <AppNav current="students" userId={viewerId} />
      </header>
      <nav className="flex items-center gap-1.5 sm:gap-2" aria-label={`${name}'s pages`}>
        {TABS.map(({ tab, label, icon: Icon, suffix }) => (
          <Link
            key={tab}
            href={`${basePath}${suffix}`}
            aria-current={tab === current ? "page" : undefined}
            className={cn(
              buttonVariants({ variant: tab === current ? "secondary" : "outline", size: "sm" }),
            )}
          >
            <Icon data-icon="inline-start" aria-hidden />
            {label}
          </Link>
        ))}
      </nav>
    </>
  );
}
