import { z } from "zod";
import { isIsoDate } from "@/lib/plan-dates";

/**
 * Validation for moving a workout to another day (drag and drop). Pure, so
 * the server action stays thin and this is unit-tested. The date comes from
 * the browser, so it must be a real calendar day, not just "YYYY-MM-DD"-shaped.
 */
const moveSchema = z.object({
  workoutId: z.uuid(),
  date: z.string().refine(isIsoDate, "Invalid date"),
});

export type MoveRequest = z.infer<typeof moveSchema>;

export function parseMoveRequest(workoutId: unknown, date: unknown): MoveRequest | null {
  const parsed = moveSchema.safeParse({ workoutId, date });
  return parsed.success ? parsed.data : null;
}
