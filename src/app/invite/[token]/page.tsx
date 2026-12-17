import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { auth } from "@/auth";
import { SignInButton } from "@/components/auth/sign-in-button";
import { AcceptInviteForm } from "@/components/coaching/accept-invite-form";
import { buttonVariants } from "@/components/ui/button";
import { coaching, isTokenFormat } from "@/lib/coaching";
import { inviteErrorMessage } from "@/lib/coaching/messages";
import { displayName } from "@/lib/display-name";
import { cn } from "@/lib/utils";
import { APP_NAME, LogoMark } from "@/components/brand/logo";

export const metadata: Metadata = {
  title: "Invite",
};

/**
 * Lives outside /app on purpose: the proxy's redirect would lose the invite.
 * Signed-out visitors sign in and come straight back here.
 */
export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const [session, { token }] = await Promise.all([auth(), params]);
  // Only strings `createInvite` could have produced reach the database.
  if (!isTokenFormat(token)) notFound();

  let body: React.ReactNode;
  if (!session) {
    body = (
      <>
        <p className="text-muted-foreground text-sm">
          Someone wants to be your trainer. Sign in to see who and decide.
        </p>
        <SignInButton callbackUrl={`/invite/${token}`} />
      </>
    );
  } else {
    const preview = await coaching.previewInvite(session.user.id, token);
    if (preview.ok) {
      body = (
        <>
          <p className="text-lg">
            Let <span className="font-semibold">{displayName(preview.trainer)}</span> coach you?
          </p>
          <p className="text-muted-foreground max-w-sm text-sm">
            Your trainer will see your calendar and can add workouts to it. You stay in charge: only
            you mark workouts done, and you can end the coaching any time in Settings.
          </p>
          <AcceptInviteForm token={token} />
        </>
      );
    } else {
      body = (
        <>
          <p role="alert" className="text-destructive max-w-sm text-sm">
            {inviteErrorMessage(preview.reason)}
          </p>
          <Link
            href={preview.reason === "already_coached" ? "/app/settings" : "/app"}
            className={cn(buttonVariants({ variant: "outline" }))}
          >
            {preview.reason === "already_coached" ? "Open settings" : "Back to the app"}
          </Link>
        </>
      );
    }
  }

  return (
    <main className="flex min-h-svh items-center justify-center p-8">
      <div className="flex flex-col items-center gap-6 text-center">
        <LogoMark className="text-primary size-14" label={APP_NAME} />
        <h1 className="text-3xl font-semibold tracking-tight">Coaching invite</h1>
        {body}
      </div>
    </main>
  );
}
