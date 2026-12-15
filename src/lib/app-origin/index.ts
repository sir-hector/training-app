/**
 * The public origin links that leave the app are built on (invite links,
 * calendar feed URLs). Only ever `AUTH_URL`: the request's Host header is
 * attacker-controlled, and a link built from it could point at a look-alike
 * site.
 */
export function appOrigin(): string {
  const url = process.env.AUTH_URL;
  if (!url) throw new Error("AUTH_URL is not set; it is needed to build links to the app.");
  return new URL(url).origin;
}
