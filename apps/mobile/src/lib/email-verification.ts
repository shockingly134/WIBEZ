export type EmailPurpose = "registration" | "recovery";

export function safeAuthReturn(value: unknown): string {
  return typeof value === "string" && /^\/join\/[A-Za-z0-9_-]+$/.test(value) ? value : "/(tabs)/groups";
}

/** Browser signup always finishes on the origin that started it. */
export function emailVerificationTarget(origin: string, purpose: EmailPurpose, returnTo?: string): string {
  const target = new URL("/auth/complete", origin);
  if (target.protocol !== "https:" && !(target.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(target.hostname))) {
    throw new Error("Email verification URL must use HTTPS, except on localhost.");
  }
  target.searchParams.set("purpose", purpose);
  const destination = safeAuthReturn(returnTo);
  if (destination !== "/(tabs)/groups") target.searchParams.set("returnTo", destination);
  return target.toString();
}

export function emailVerificationContext(link: string): { purpose: EmailPurpose; returnTo: string } {
  const url = new URL(link);
  let continued: URL | undefined;
  try { continued = new URL(url.searchParams.get("continueUrl") ?? ""); } catch { /* Direct callback. */ }
  return {
    purpose: (url.searchParams.get("purpose") ?? continued?.searchParams.get("purpose")) === "recovery" ? "recovery" : "registration",
    returnTo: safeAuthReturn(url.searchParams.get("returnTo") ?? continued?.searchParams.get("returnTo")),
  };
}
