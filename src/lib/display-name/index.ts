/**
 * What to call a user in the UI. `users.name` is nullable (Google may not
 * send one), so fall back to the email and finally to a neutral label.
 */
export function displayName(user: { name?: string | null; email?: string | null }): string {
  const name = user.name?.trim();
  if (name) return name;
  const email = user.email?.trim();
  if (email) return email;
  return "Unknown user";
}
