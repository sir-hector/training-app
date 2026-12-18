import Link from "next/link";
import {
  CalendarDays,
  ChartColumn,
  ListChecks,
  Settings,
  Users,
  type LucideIcon,
} from "lucide-react";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { buttonVariants } from "@/components/ui/button";
import { coaching } from "@/lib/coaching";
import { cn } from "@/lib/utils";

type Section = "calendar" | "plans" | "stats" | "students" | "settings";

const LINKS: { section: Section; href: string; label: string; icon: LucideIcon }[] = [
  { section: "calendar", href: "/app", label: "Calendar", icon: CalendarDays },
  { section: "plans", href: "/app/plans", label: "Plans", icon: ListChecks },
  { section: "stats", href: "/app/stats", label: "Stats", icon: ChartColumn },
  { section: "students", href: "/app/students", label: "Students", icon: Users },
  { section: "settings", href: "/app/settings", label: "Settings", icon: Settings },
];

/**
 * Header navigation: links to the other app sections, then sign out. On
 * phones the links are icon-only (the label stays as the accessible name)
 * so the header fits on one line at 375px.
 *
 * Students only shows for users who coach someone or have a coaching request
 * waiting, with a count badge for the latter; the lookups happen here so
 * pages don't each need them.
 */
export async function AppNav({ current, userId }: { current?: Section; userId: string }) {
  const [students, requestCount] = await Promise.all([
    coaching.studentsOf(userId),
    coaching.pendingRequestCount(userId),
  ]);
  const showStudents = students.length > 0 || requestCount > 0;
  const links = LINKS.filter(
    (l) => l.section !== current && (l.section !== "students" || showStudents),
  );
  return (
    <nav className="flex items-center gap-1.5 sm:gap-2" aria-label="Main">
      {links.map(({ section, href, label, icon: Icon }) => (
        // A real link (not role="button"): this is navigation. cn() resolves the
        // conflicting border classes buttonVariants emits, as Button does.
        <Link
          key={href}
          href={href}
          title={label}
          className={cn(buttonVariants({ variant: "outline" }), "relative max-sm:px-2")}
        >
          <Icon data-icon="inline-start" aria-hidden />
          <span className="max-sm:sr-only">{label}</span>
          {section === "students" && requestCount > 0 && (
            // Overlaid on the corner so it adds no width: the header already fills
            // 375px. Visible when the label is icon-only; the sr-only text names it.
            <span
              data-testid="requests-badge"
              className="bg-primary text-primary-foreground ring-background absolute -top-1.5 -right-1.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[0.7rem] leading-none font-semibold tabular-nums ring-2"
            >
              <span aria-hidden>{requestCount}</span>
              <span className="sr-only">
                {requestCount === 1 ? "1 pending request" : `${requestCount} pending requests`}
              </span>
            </span>
          )}
        </Link>
      ))}
      <SignOutButton />
    </nav>
  );
}
