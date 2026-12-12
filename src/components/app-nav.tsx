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
 * Students only shows for users who coach someone; the lookup happens here
 * so pages don't each need it.
 */
export async function AppNav({ current, userId }: { current: Section; userId: string }) {
  const hasStudents = (await coaching.studentsOf(userId)).length > 0;
  const links = LINKS.filter(
    (l) => l.section !== current && (l.section !== "students" || hasStudents),
  );
  return (
    <nav className="flex items-center gap-1.5 sm:gap-2" aria-label="Main">
      {links.map(({ href, label, icon: Icon }) => (
        // A real link (not role="button"): this is navigation. cn() resolves the
        // conflicting border classes buttonVariants emits, as Button does.
        <Link
          key={href}
          href={href}
          title={label}
          className={cn(buttonVariants({ variant: "outline" }), "max-sm:px-2")}
        >
          <Icon data-icon="inline-start" aria-hidden />
          <span className="max-sm:sr-only">{label}</span>
        </Link>
      ))}
      <SignOutButton />
    </nav>
  );
}
