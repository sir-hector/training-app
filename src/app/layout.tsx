import type { Metadata, Viewport } from "next";
import "./globals.css";
import { Bricolage_Grotesque } from "next/font/google";
import { APP_NAME } from "@/components/brand/logo";
import { TimeZoneSync } from "@/components/time-zone-sync";
import { cn } from "@/lib/utils";

// One typeface for the whole app. The optical-size axis keeps the small
// calendar numerals crisp while headings get the full grotesque character.
const bricolage = Bricolage_Grotesque({
  subsets: ["latin", "latin-ext"],
  variable: "--font-sans",
  axes: ["opsz", "wdth"],
});

export const metadata: Metadata = {
  title: { default: APP_NAME, template: `%s · ${APP_NAME}` },
  description: "Plan and track your training",
  appleWebApp: { title: APP_NAME },
};

// Browser chrome (mobile address bar, installed app title bar) matches the
// page background in each color scheme.
export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#fdfaf6" },
    { media: "(prefers-color-scheme: dark)", color: "#0c0f16" },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={cn("font-sans", bricolage.variable)}>
      <body className="bg-background text-foreground min-h-svh antialiased">
        <TimeZoneSync />
        {children}
      </body>
    </html>
  );
}
