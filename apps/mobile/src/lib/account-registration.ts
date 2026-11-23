import type { RegisterUser } from "@wibez/core";
import { safeAuthReturn } from "./email-verification";

/** Persist the real session before routing a newly registered member to setup. */
export async function registerWithOnboarding(
  register: (body: RegisterUser & { signup_ticket: string }) => Promise<{ token: string }>,
  saveSession: (token: string) => Promise<void>,
  body: RegisterUser & { signup_ticket: string }, returnTo?: string,
) {
  const session = await register(body);
  await saveSession(session.token);
  return { pathname: "/onboarding" as const, params: { returnTo: safeAuthReturn(returnTo) } };
}
