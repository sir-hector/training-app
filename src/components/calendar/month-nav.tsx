import type { ReactNode } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { nextMonth, previousMonth } from "@/lib/calendar-grid";

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** `basePath` is where the calendar lives: "/app", or a student's page. */
export function monthHref(basePath: string, { year, month }: { year: number; month: number }) {
  return `${basePath}?month=${year}-${String(month).padStart(2, "0")}`;
}

export function MonthNav({
  year,
  month,
  basePath = "/app",
  actions,
}: {
  year: number;
  month: number;
  basePath?: string;
  /** Calendar-wide actions (e.g. "Copy week"), shown beside "Next month". */
  actions?: ReactNode;
}) {
  return (
    <nav className="flex items-center justify-between gap-2" aria-label="Month navigation">
      <Button
        variant="outline"
        size="icon"
        aria-label="Previous month"
        nativeButton={false}
        render={<Link href={monthHref(basePath, previousMonth(year, month))} />}
      >
        <ChevronLeft />
      </Button>
      <h2 className="font-heading text-lg font-semibold tracking-tight tabular-nums sm:text-xl">
        {MONTHS[month - 1]} {year}
      </h2>
      <div className="flex items-center gap-2">
        {actions}
        <Button
          variant="outline"
          size="icon"
          aria-label="Next month"
          nativeButton={false}
          render={<Link href={monthHref(basePath, nextMonth(year, month))} />}
        >
          <ChevronRight />
        </Button>
      </div>
    </nav>
  );
}
