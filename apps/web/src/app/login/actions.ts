"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ApiClientError, createClient, looksLikeCode, looksLikeEmail } from "@wibez/core";
import { SESSION_COOKIE } from "@/lib/session";

const baseUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";

/** Unauthenticated: asking for a code and handing one back are both public. */
const api = () => createClient({ baseUrl, fetch });

export type LoginState = {
  step: "email" | "code" | "register";
  email?: string;
  ticket?: string;
  message?: string;
  error?: string;
};

/**
 * The cookie the console runs on.
 *
 * `httpOnly` so no script on this origin can read the token, `sameSite: lax` so
 * it survives following a link into the console, and `secure` only where there
 * is TLS — a Secure cookie is dropped over plain HTTP and local development has
 * none.
 */
async function setSession(token: string, expiresAt: string) {
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: new Date(expiresAt),
  });
}

const message = (err: unknown, fallback: string) =>
  err instanceof ApiClientError ? err.message : fallback;

export async function requestCode(_prev: LoginState, form: FormData): Promise<LoginState> {
  const email = String(form.get("email") ?? "").trim();
  if (!looksLikeEmail(email)) {
    return { step: "email", email, error: "That does not look like an email address." };
  }

  try {
    const result = await api().requestCode(email);
    return { step: "code", email, message: result.message };
  } catch (err) {
    return { step: "email", email, error: message(err, "Could not send that code.") };
  }
}

export async function submitCode(_prev: LoginState, form: FormData): Promise<LoginState> {
  const email = String(form.get("email") ?? "").trim();
  const code = String(form.get("code") ?? "").trim();
  if (!looksLikeCode(code)) {
    return { step: "code", email, error: "Codes are six digits." };
  }

  let next: Awaited<ReturnType<ReturnType<typeof api>["verifyCode"]>>;
  try {
    next = await api().verifyCode(email, code);
  } catch (err) {
    return { step: "code", email, error: message(err, "That code did not work.") };
  }

  if (next.registration_required) {
    return { step: "register", email, ticket: next.signup_ticket, message: next.message };
  }

  await setSession(next.token, next.expires_at);
  // Redirect rather than render: a signed-in person on the sign-in page is a
  // dead end, and the back button should not return them to a spent code.
  redirect("/admin");
}

export async function completeRegistration(
  _prev: LoginState,
  form: FormData,
): Promise<LoginState> {
  const email = String(form.get("email") ?? "").trim();
  const ticket = String(form.get("ticket") ?? "");
  const display_name = String(form.get("display_name") ?? "").trim();
  const dob = String(form.get("dob") ?? "").trim();

  if (display_name.length < 2) {
    return { step: "register", email, ticket, error: "What should we call you?" };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob)) {
    return { step: "register", email, ticket, error: "We need your date of birth." };
  }

  try {
    const result = await api().register({ signup_ticket: ticket, display_name, dob });
    if (result.token && result.expires_at) await setSession(result.token, result.expires_at);
  } catch (err) {
    // The 18+ refusal arrives here, and it is shown as it was written rather
    // than flattened into "something went wrong".
    return { step: "register", email, ticket, error: message(err, "Could not finish signing up.") };
  }

  redirect("/admin");
}

export async function signOut() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) {
    // Revoke server-side too. Deleting only the cookie leaves a live token in
    // the database that anybody holding a copy could keep using.
    await createClient({ baseUrl, getSessionToken: () => token, fetch })
      .logout()
      .catch(() => {});
  }
  jar.delete(SESSION_COOKIE);
  redirect("/login");
}
