import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { AppNav } from "@/components/app-nav";
import { StatsView } from "@/components/stats/stats-view";
import { getToday } from "@/lib/today/server";

export const metadata: Metadata = {
  title: "Stats · Training App",
};

export default async function StatsPage() {
  // The proxy already redirects anonymous visitors; this is the real check.
  const session = await auth();
  if (!session) redirect("/?callbackUrl=/app/stats");
  const userId = session.user.id;

  // Same "today" as the calendar: the user's timezone (see lib/today).
  const today = await getToday();

  return (
    <main className="mx-auto flex min-h-svh w-full max-w-5xl flex-col gap-6 px-3 py-4 sm:p-8">
      <header className="flex items-center justify-between gap-2">
        <h1 className="font-heading text-2xl font-bold tracking-tight sm:text-3xl">Stats</h1>
        <AppNav current="stats" userId={userId} />
      </header>
      <StatsView scope={{ viewerId: userId, ownerId: userId, access: "owner" }} today={today} />
    </main>
  );
}
