"use client";

import { useActionState, useState, useTransition } from "react";
import { format, parseISO } from "date-fns";
import { Flag, Plus, Save, Trash2 } from "lucide-react";
import { createEvent, deleteEvent, updateEvent, type SaveEventState } from "@/app/app/actions";
import type { CalendarEvent } from "@/db/schema";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { countdownText } from "@/lib/events/countdown";
import {
  EVENT_KINDS,
  EVENT_KIND_LABEL,
  EVENT_NAME_MAX_LENGTH,
  EVENT_NOTES_MAX_LENGTH,
  formatEventDistance,
  kindTakesDistance,
  type EventKind,
} from "@/lib/events/kinds";
import { AddKindToggle } from "./add-kind-toggle";
import { useCalendar } from "./calendar-context";

const initial: SaveEventState = { status: "idle" };
const KIND_ITEMS = EVENT_KINDS.map((k) => ({ value: k, label: EVENT_KIND_LABEL[k] }));

/** 42195 → "42.195", for the distance input. */
function kmValue(distanceM: number | null): string {
  return distanceM === null ? "" : formatEventDistance(distanceM).replace(" km", "");
}

type Props = {
  /** "YYYY-MM-DD" of the cell that opened the dialog (add mode). */
  dateIso: string;
  /** Present when opening an existing event. */
  event?: CalendarEvent;
  /** "YYYY-MM-DD" in the viewer's time zone, for the countdown. */
  todayIso: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Add mode on the owner's calendar: switch the dialog back to "Add workout". */
  onAddWorkout?: () => void;
};

/**
 * Add, edit or view an event. Only the calendar's owner gets the form; a
 * trainer sees the event read-only (the actions are owner-only too). The
 * parent remounts this per opening (via `key`), so form state never leaks.
 */
export function EventDialog({ dateIso, event, todayIso, open, onOpenChange, onAddWorkout }: Props) {
  const calendar = useCalendar();
  const readOnly = calendar.access !== "owner";
  const editing = event !== undefined;
  const [kind, setKind] = useState<EventKind | null>(event?.kind ?? "race");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleting, startDelete] = useTransition();
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [state, formAction, pending] = useActionState(
    async (prev: SaveEventState, formData: FormData) => {
      const result = await (event ? updateEvent : createEvent)(prev, formData);
      if (result.status === "success") onOpenChange(false);
      return result;
    },
    initial,
  );

  const confirmDelete = () => {
    if (!event) return;
    setDeleteError(null);
    startDelete(async () => {
      const result = await deleteEvent(event.id);
      if (result.ok) {
        setConfirmOpen(false);
        onOpenChange(false);
      } else {
        setDeleteError(result.message);
      }
    });
  };

  const errors = state.status === "error" ? state.fieldErrors : undefined;
  const busy = pending || deleting;
  const displayDate = event?.date ?? dateIso;
  const title = readOnly && event ? event.name : editing ? "Edit event" : "Add event";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)_auto] transition-[scale,opacity] data-[nested-dialog-open]:scale-95 data-[nested-dialog-open]:opacity-40 sm:max-w-md">
        <form action={formAction} className="contents">
          {event && <input type="hidden" name="eventId" value={event.id} />}
          {!editing && <input type="hidden" name="date" value={dateIso} />}
          <DialogHeader>
            {onAddWorkout && !editing && (
              <AddKindToggle
                value="event"
                onChange={(next) => next === "workout" && onAddWorkout()}
                disabled={busy}
              />
            )}
            <DialogTitle className="flex min-w-0 items-center gap-2">
              <Flag className="text-brand size-4 shrink-0" aria-hidden />
              <span className="min-w-0 truncate">{title}</span>
            </DialogTitle>
            <DialogDescription>
              {format(parseISO(displayDate), "EEEE, d MMMM yyyy")}
              {editing && (
                <>
                  {" · "}
                  <span data-slot="event-countdown" className="text-foreground font-medium">
                    {countdownText(event.date, todayIso)}
                  </span>
                </>
              )}
            </DialogDescription>
          </DialogHeader>

          <div className="-mx-4 flex min-h-0 flex-col gap-4 overflow-y-auto px-4 py-0.5">
            {readOnly && event ? (
              <dl
                data-slot="event-details"
                className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm"
              >
                <dt className="text-muted-foreground">Kind</dt>
                <dd>{EVENT_KIND_LABEL[event.kind]}</dd>
                {event.distanceM !== null && (
                  <>
                    <dt className="text-muted-foreground">Distance</dt>
                    <dd className="tabular-nums">{formatEventDistance(event.distanceM)}</dd>
                  </>
                )}
                {event.notes && (
                  <>
                    <dt className="text-muted-foreground">Notes</dt>
                    <dd className="break-words whitespace-pre-wrap">{event.notes}</dd>
                  </>
                )}
              </dl>
            ) : (
              <FieldGroup>
                <Field data-invalid={errors?.name ? true : undefined}>
                  <FieldLabel htmlFor="event-name">Name</FieldLabel>
                  <Input
                    id="event-name"
                    name="name"
                    required
                    maxLength={EVENT_NAME_MAX_LENGTH}
                    placeholder="e.g. Berlin Marathon"
                    defaultValue={event?.name ?? ""}
                    aria-invalid={!!errors?.name}
                    disabled={busy}
                  />
                  {errors?.name && <FieldError>{errors.name}</FieldError>}
                </Field>

                {editing && (
                  <Field data-invalid={errors?.date ? true : undefined}>
                    <FieldLabel htmlFor="event-date">Date</FieldLabel>
                    <input
                      id="event-date"
                      name="date"
                      type="date"
                      required
                      defaultValue={event.date}
                      aria-invalid={!!errors?.date}
                      disabled={busy}
                      className="border-input focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:border-destructive dark:bg-input/30 h-8 w-full rounded-lg border bg-transparent px-2.5 text-sm outline-none focus-visible:ring-3 dark:scheme-dark"
                    />
                    {errors?.date && <FieldError>{errors.date}</FieldError>}
                  </Field>
                )}

                <Field data-invalid={errors?.kind ? true : undefined}>
                  <FieldLabel htmlFor="event-kind">Kind</FieldLabel>
                  <Select
                    items={KIND_ITEMS}
                    name="kind"
                    value={kind}
                    onValueChange={(v) => setKind(v as EventKind | null)}
                    required
                    disabled={busy}
                  >
                    <SelectTrigger id="event-kind" aria-invalid={!!errors?.kind}>
                      <SelectValue placeholder="Pick a kind" />
                    </SelectTrigger>
                    <SelectContent>
                      {EVENT_KINDS.map((k) => (
                        <SelectItem key={k} value={k}>
                          {EVENT_KIND_LABEL[k]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {errors?.kind && <FieldError>{errors.kind}</FieldError>}
                </Field>

                {kind && kindTakesDistance(kind) && (
                  <Field data-invalid={errors?.distanceM ? true : undefined}>
                    <FieldLabel htmlFor="event-distance">Distance (km, optional)</FieldLabel>
                    <Input
                      id="event-distance"
                      name="distanceKm"
                      inputMode="decimal"
                      autoComplete="off"
                      placeholder="e.g. 42.195"
                      defaultValue={kmValue(event?.distanceM ?? null)}
                      aria-invalid={!!errors?.distanceM}
                      disabled={busy}
                    />
                    {errors?.distanceM && <FieldError>{errors.distanceM}</FieldError>}
                  </Field>
                )}

                <Field data-invalid={errors?.notes ? true : undefined}>
                  <FieldLabel htmlFor="event-notes">Notes</FieldLabel>
                  <Textarea
                    id="event-notes"
                    name="notes"
                    rows={3}
                    maxLength={EVENT_NOTES_MAX_LENGTH}
                    placeholder="e.g. Goal: sub 3:30"
                    defaultValue={event?.notes ?? ""}
                    aria-invalid={!!errors?.notes}
                    disabled={busy}
                  />
                  {errors?.notes && <FieldError>{errors.notes}</FieldError>}
                </Field>
              </FieldGroup>
            )}

            {state.status === "error" && !errors && (
              <p role="alert" className="text-destructive text-sm">
                {state.message}
              </p>
            )}
          </div>

          <DialogFooter className="sm:justify-between">
            {editing && !readOnly ? (
              <Button
                type="button"
                variant="destructive"
                onClick={() => setConfirmOpen(true)}
                disabled={busy}
              >
                <Trash2 data-icon="inline-start" />
                Delete
              </Button>
            ) : (
              <span className="hidden sm:block" />
            )}
            <div className="flex flex-col-reverse gap-2 sm:flex-row">
              <Button
                type="button"
                variant="ghost"
                onClick={() => onOpenChange(false)}
                disabled={busy}
              >
                {readOnly ? "Close" : "Cancel"}
              </Button>
              {!readOnly && (
                <Button type="submit" disabled={busy || !kind}>
                  {editing ? <Save data-icon="inline-start" /> : <Plus data-icon="inline-start" />}
                  {pending ? "Saving…" : editing ? "Save changes" : "Add event"}
                </Button>
              )}
            </div>
          </DialogFooter>
        </form>
      </DialogContent>

      {event && !readOnly && (
        <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete this event?</AlertDialogTitle>
              <AlertDialogDescription>
                {`${event.name} on ${format(parseISO(event.date), "d MMMM yyyy")} will be removed. This can't be undone.`}
              </AlertDialogDescription>
            </AlertDialogHeader>
            {deleteError && (
              <p role="alert" className="text-destructive text-sm">
                {deleteError}
              </p>
            )}
            <AlertDialogFooter>
              <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
              <AlertDialogAction variant="destructive" onClick={confirmDelete} disabled={deleting}>
                {deleting ? "Deleting…" : "Delete"}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </Dialog>
  );
}
