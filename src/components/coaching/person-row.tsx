import type { ReactNode } from "react";
import { displayName } from "@/lib/display-name";
import { formatDate } from "@/lib/format-date";

type Props = {
  person: { name: string | null; email: string | null };
  startedAt: Date;
  endedAt: Date | null;
  timeZone: string;
  /** Right-hand side, e.g. an End coaching button. */
  children?: ReactNode;
};

/** One line of a trainer/student list: name, email, since (and until) dates. */
export function PersonRow({ person, startedAt, endedAt, timeZone, children }: Props) {
  const name = displayName(person);
  const showEmail = person.email && person.email !== name;
  return (
    <div className="flex items-center gap-3">
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-medium">{name}</span>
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
