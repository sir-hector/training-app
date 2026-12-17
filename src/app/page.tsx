import Link from "next/link";
import { auth } from "@/auth";
import { SignInButton } from "@/components/auth/sign-in-button";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { APP_NAME, LogoMark } from "@/components/brand/logo";
import { Button } from "@/components/ui/button";
import { displayName } from "@/lib/display-name";

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ callbackUrl?: string }>;
}) {
  const [session, { callbackUrl }] = await Promise.all([auth(), searchParams]);

  return (
    <main className="flex min-h-svh items-center justify-center p-8">
      <div className="flex flex-col items-center gap-6 text-center">
        <div className="flex flex-col items-center">
          <LogoMark className="text-primary mb-5 size-20" />
          <h1 className="text-4xl font-semibold tracking-tight">{APP_NAME}</h1>
          <p className="text-muted-foreground mt-3 text-sm">
            {session ? `Hi ${displayName(session.user)}` : "Plan and track your training."}
          </p>
        </div>

        {session ? (
          <div className="flex items-center gap-3">
            <Button nativeButton={false} render={<Link href="/app" />}>
              Open calendar
            </Button>
            <SignOutButton />
          </div>
        ) : (
          <SignInButton callbackUrl={callbackUrl ?? "/app"} />
        )}
      </div>
    </main>
  );
}
