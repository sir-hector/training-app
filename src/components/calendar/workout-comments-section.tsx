"use client";

import { useEffect, useState, useTransition, type KeyboardEvent } from "react";
import { format, formatDistanceToNowStrict } from "date-fns";
import { Send, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { deleteWorkoutComment, postWorkoutComment } from "@/app/app/actions";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { COMMENT_BODY_MAX_LENGTH } from "@/lib/comments/body";
import type { WorkoutComment } from "@/lib/comments";
import { cn } from "@/lib/utils";
import { useCalendar } from "./calendar-context";

/** "just now", "5 minutes ago", "2 days ago". */
function relativeTime(date: Date): string {
  if (Date.now() - date.getTime() < 60_000) return "just now";
  return formatDistanceToNowStrict(date, { addSuffix: true });
}

/** As the dialog holds it: `createdAt` arrives as a string from the route, a Date from an action. */
type ThreadComment = Omit<WorkoutComment, "createdAt"> & { createdAt: string | Date };

type Thread =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; comments: ThreadComment[] };

/** Load the thread and mark it read (`POST /app/api/workouts/{id}/comments`). */
async function openThread(workoutId: string, owner: string | undefined): Promise<Thread> {
  const res = await fetch(`/app/api/workouts/${encodeURIComponent(workoutId)}/comments`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(owner ? { owner } : {}),
  });
  const data: { comments?: ThreadComment[]; error?: string } = await res.json().catch(() => ({}));
  if (!res.ok || !data.comments) {
    return { status: "error", message: data.error ?? "Couldn't load comments." };
  }
  return { status: "ready", comments: data.comments };
}

/**
 * "Comments": the thread between the calendar's owner and their trainer on
 * one workout. Loads when the dialog opens, which also marks it read. Lives
 * inside the workout dialog's form, so nothing here has a `name` or submits
 * it: Post and Delete are plain buttons calling their own actions.
 * No realtime: others' new comments show on the next open.
 */
export function WorkoutCommentsSection({ workoutId }: { workoutId: string }) {
  const calendar = useCalendar();
  // The card's flag as the dialog opened; refreshing clears it, so read it once.
  const [hadUnread] = useState(() => calendar.comments[workoutId]?.unread ?? false);
  const [thread, setThread] = useState<Thread>({ status: "loading" });
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [posting, startPost] = useTransition();
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [, startDelete] = useTransition();

  const router = useRouter();

  // A fetch, not a Server Action: those run one at a time, and this would
  // hold up anything the user does in the dialog while it loads.
  useEffect(() => {
    let cancelled = false;
    openThread(workoutId, calendar.ownerId)
      .catch((): Thread => ({ status: "error", message: "Couldn't load comments." }))
      .then((next) => {
        if (cancelled) return;
        setThread(next);
        // Now read: refresh the calendar so the card's dot goes.
        if (next.status === "ready" && hadUnread) router.refresh();
      });
    return () => {
      cancelled = true;
    };
  }, [workoutId, calendar.ownerId, hadUnread, router]);

  const comments = thread.status === "ready" ? thread.comments : [];
  const canPost = draft.trim().length > 0 && !posting && thread.status === "ready";

  const post = () => {
    if (!canPost) return;
    setError(null);
    startPost(async () => {
      const result = await postWorkoutComment(workoutId, calendar.ownerId, draft);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setDraft("");
      setThread((t) =>
        t.status === "ready" ? { status: "ready", comments: [...t.comments, result.comment] } : t,
      );
    });
  };

  const remove = (comment: ThreadComment) => {
    setError(null);
    setDeletingId(comment.id);
    startDelete(async () => {
      const result = await deleteWorkoutComment(comment.id, calendar.ownerId);
      setDeletingId(null);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setThread((t) =>
        t.status === "ready"
          ? { status: "ready", comments: t.comments.filter((c) => c.id !== comment.id) }
          : t,
      );
    });
  };

  // Ctrl/Cmd+Enter posts; Enter alone is a new line.
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      post();
    }
  };

  return (
    <section
      data-slot="workout-comments"
      aria-labelledby="workout-comments-title"
      aria-busy={thread.status === "loading" || posting || undefined}
      className="flex flex-col gap-2 border-t pt-3"
    >
      <h3 id="workout-comments-title" className="text-sm font-medium">
        Comments
      </h3>
      {thread.status === "loading" && (
        <p className="text-muted-foreground text-xs">Loading comments…</p>
      )}
      {thread.status === "error" && (
        <p role="alert" className="text-destructive text-sm">
          {thread.message}
        </p>
      )}
      {thread.status === "ready" && comments.length === 0 && (
        <p className="text-muted-foreground text-xs">
          No comments yet.{" "}
          {calendar.access === "trainer"
            ? "Leave a note for your student."
            : "Leave a note for yourself or your trainer."}
        </p>
      )}
      {comments.length > 0 && (
        <ul aria-label="Comments" className="flex flex-col gap-1.5">
          {comments.map((c) => {
            const created = new Date(c.createdAt);
            return (
              <li
                key={c.id}
                data-slot="workout-comment"
                data-mine={c.mine || undefined}
                className={cn(
                  "rounded-lg px-3 py-2",
                  c.mine ? "bg-muted" : "bg-muted/40 border",
                  deletingId === c.id && "opacity-50",
                )}
              >
                <div className="flex items-center gap-2 text-xs">
                  <span className="min-w-0 truncate font-medium">{c.authorName}</span>
                  <time
                    dateTime={created.toISOString()}
                    title={format(created, "d MMM yyyy, HH:mm")}
                    className="text-muted-foreground shrink-0"
                  >
                    {relativeTime(created)}
                  </time>
                  {c.mine && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      onClick={() => remove(c)}
                      disabled={deletingId !== null}
                      aria-label="Delete your comment"
                      className="text-muted-foreground hover:text-destructive -my-1 ml-auto"
                    >
                      <Trash2 data-icon="inline-start" />
                      Delete
                    </Button>
                  )}
                </div>
                <p className="mt-0.5 text-sm break-words whitespace-pre-wrap">{c.body}</p>
              </li>
            );
          })}
        </ul>
      )}
      <Textarea
        aria-label="Add a comment"
        placeholder="Add a comment…"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={onKeyDown}
        maxLength={COMMENT_BODY_MAX_LENGTH}
        disabled={posting || thread.status !== "ready"}
        rows={2}
        className="min-h-14"
      />
      <div className="flex items-start justify-between gap-2">
        {error ? (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        ) : (
          <span />
        )}
        <Button type="button" size="sm" variant="outline" onClick={post} disabled={!canPost}>
          <Send data-icon="inline-start" />
          {posting ? "Posting…" : "Post"}
        </Button>
      </div>
    </section>
  );
}
