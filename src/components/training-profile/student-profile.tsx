import { ChevronDown, ClipboardList } from "lucide-react";
import type { TrainingProfileRecord } from "@/lib/training-profile";
import { GOAL_KIND_LABEL } from "@/lib/training-profile/schema";
import { ProfileSummary } from "./profile-summary";

/**
 * A student's training profile on their trainer's view of their calendar:
 * read-only, folded to one line so the calendar stays in view.
 */
export function StudentProfile({
  record,
  name,
}: {
  record: TrainingProfileRecord | null;
  /** The student's display name. */
  name: string;
}) {
  if (!record) {
    return (
      <p
        data-slot="student-profile"
        className="text-muted-foreground flex items-center gap-2 text-sm"
      >
        <ClipboardList className="size-4 shrink-0" aria-hidden />
        <span>{`${name} hasn't filled in their training profile yet.`}</span>
      </p>
    );
  }
  const { goal } = record.profile;
  const goalLine = [GOAL_KIND_LABEL[goal.kind], record.goalEvent?.name, goal.target]
    .filter(Boolean)
    .join(" · ");
  return (
    <details data-slot="student-profile" className="group bg-card rounded-xl border">
      <summary className="hover:bg-muted/50 focus-visible:ring-ring/50 flex cursor-pointer list-none items-center gap-2 rounded-xl px-3 py-2 text-sm outline-none focus-visible:ring-3 sm:px-4 [&::-webkit-details-marker]:hidden">
        <ClipboardList className="text-brand size-4 shrink-0" aria-hidden />
        <span className="font-medium">Training profile</span>
        <span className="text-muted-foreground min-w-0 flex-1 truncate">{goalLine}</span>
        <ChevronDown
          className="text-muted-foreground size-4 shrink-0 transition-transform group-open:rotate-180"
          aria-hidden
        />
      </summary>
      <div className="border-t p-3 sm:p-4">
        <ProfileSummary record={record} />
      </div>
    </details>
  );
}
