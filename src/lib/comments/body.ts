import { z } from "zod";

/**
 * Workout comment text rules, shared by the schema's check constraint, the
 * server action and the dialog's textarea. Pure: no I/O, safe in a client
 * bundle (the repo in `./index` imports the database and must not be).
 */

/** Longest comment body, in characters. The database enforces it too. */
export const COMMENT_BODY_MAX_LENGTH = 1000;

/** Trimmed, non-empty, at most `COMMENT_BODY_MAX_LENGTH` characters. */
export const commentBodySchema = z
  .string()
  .trim()
  .min(1, "Write something first.")
  .max(COMMENT_BODY_MAX_LENGTH, `Comments can be at most ${COMMENT_BODY_MAX_LENGTH} characters.`);

export type CommentBodyResult = { ok: true; body: string } | { ok: false; message: string };

export function parseCommentBody(raw: unknown): CommentBodyResult {
  const parsed = commentBodySchema.safeParse(raw);
  if (parsed.success) return { ok: true, body: parsed.data };
  return { ok: false, message: parsed.error.issues[0]?.message ?? "Invalid comment." };
}
