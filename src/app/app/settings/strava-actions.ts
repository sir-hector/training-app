"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { isStravaEnabled, strava } from "@/lib/strava";

export type StravaActionResult = { ok: true; message: string } | { ok: false; message: string };

const NOT_SIGNED_IN = "You must be signed in.";
const NOT_AVAILABLE = "Strava isn't available.";

/** "Sync now": re-import the signed-in user's last 30 days from Strava. */
export async function syncStrava(): Promise<StravaActionResult> {
  if (!isStravaEnabled()) return { ok: false, message: NOT_AVAILABLE };
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return { ok: false, message: NOT_SIGNED_IN };

  let result: { imported: number } | null;
  try {
    result = await strava.sync(userId);
  } catch (error) {
    console.error("Strava sync failed", error);
    return { ok: false, message: "Couldn't reach Strava. Try again in a minute." };
  }
  if (!result) return { ok: false, message: "Strava isn't connected." };

  revalidatePath("/app/settings");
  const n = result.imported;
  return {
    ok: true,
    message: `Synced ${n} ${n === 1 ? "activity" : "activities"} from the last 30 days.`,
  };
}

/**
 * "Disconnect": revoke the app on Strava and delete every stored Strava row
 * for the signed-in user, even if Strava can't be reached.
 */
export async function disconnectStrava(): Promise<StravaActionResult> {
  if (!isStravaEnabled()) return { ok: false, message: NOT_AVAILABLE };
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return { ok: false, message: NOT_SIGNED_IN };

  await strava.disconnect(userId);
  revalidatePath("/app/settings");
  return { ok: true, message: "Strava disconnected. Your Strava data was deleted." };
}
