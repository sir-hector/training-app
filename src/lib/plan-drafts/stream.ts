/**
 * The progress stream of one AI draft: newline-delimited JSON events from
 * `POST /app/api/plan-drafts`. Pure, so the client reads what the route
 * writes with the same types.
 */
import type { DraftStage } from "@/lib/ai";
import type { DraftRefusal } from "./index";

export type DraftEvent =
  /** The drafter started (or retried after an invalid plan). */
  | { type: "stage"; stage: DraftStage }
  /** Sent every few seconds while the drafter thinks, so proxies keep the connection. */
  | { type: "ping" }
  | { type: "done"; planId: string }
  | { type: "error"; reason: DraftRefusal | "failed"; message: string };

export function encodeDraftEvent(event: DraftEvent): string {
  return `${JSON.stringify(event)}\n`;
}

/** Split streamed text into events: complete lines become events, the rest is carried over. */
export function decodeDraftEvents(buffer: string): { events: DraftEvent[]; rest: string } {
  const lines = buffer.split("\n");
  const rest = lines.pop() ?? "";
  const events = lines.filter((l) => l.trim() !== "").map((l) => JSON.parse(l) as DraftEvent);
  return { events, rest };
}
