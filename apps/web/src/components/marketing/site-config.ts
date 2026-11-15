/** Env-driven values shared by the marketing layout, sitemap and robots. */

export function siteUrl(): URL {
  return new URL(process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000");
}

export function contactEmail(): string | null {
  const v = process.env.NEXT_PUBLIC_CONTACT_EMAIL?.trim();
  return v ? v : null;
}

/** The waitlist form shows only when it is switched on and a contact address exists. */
export function waitlistEnabled(): boolean {
  return process.env.NEXT_PUBLIC_WAITLIST_ENABLED === "true" && contactEmail() !== null;
}

export function apiUrl(): string {
  return process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";
}
