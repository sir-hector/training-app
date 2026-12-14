import type { ReactNode } from "react";
import Link from "next/link";
import { displayName } from "@/lib/display-name";
import { formatDate } from "@/lib/format-date";

type Props = {
  person: { name: string | null; email: string | null };
  startedAt: Date;
  endedAt: Date | null;
  timeZone: string;
  /** Makes the name a link, e.g. to the student's calendar. */
  href?: string;
  /** Right-hand side, e.g. an End coaching button. */
  children?: ReactNode;
};

/** One line of a trainer/student list: name, email, since (and until) dates. */
export function PersonRow({ person, startedAt, endedAt, timeZone, href, children }: Props) {
  const name = displayName(person);
  const showEmail = person.email && person.email !== name;
  return (
    <div className="flex items-center gap-3">
      <div className="flex min-w-0 flex-1 flex-col">
        {href ? (
          <Link
            href={href}
            className="hover:text-brand truncate font-medium underline-offset-4 hover:underline"
          >
            {name}
          </Link>
        ) : (
          <span className="truncate font-medium">{name}</span>
        )}
        <span className="text-muted-foreground truncate text-sm">
          {showEmail && <>{person.email} · </>}
          {endedAt
            ? `${formatDate(startedAt, timeZone)} – ${formatDate(endedAt, timeZone)}`
            : `since ${formatDate(startedAt, timeZone)}`}
        </span>
      </div>
      {children}
    </div>
  );
}
