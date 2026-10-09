"use server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ApiClientError, createClient } from "@wibez/core";
import { SESSION_COOKIE } from "@/lib/session";
const baseUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";
const api = () => createClient({ baseUrl, fetch });
export type LoginState = {
  step: "login" | "email" | "code" | "register" | "reset";
  purpose?: "registration" | "recovery";
  email?: string; ticket?: string; message?: string; error?: string; redirectTo?: string;
};
async function setSession(token: string, expiresAt: string) {
  (await cookies()).set(SESSION_COOKIE, token, { httpOnly: true, sameSite: "lax",
    secure: process.env.NODE_ENV === "production", path: "/", expires: new Date(expiresAt) });
}
export async function authenticate(previous: LoginState, form: FormData): Promise<LoginState> {
  const action = String(form.get("action") ?? previous.step);
  const email = String(form.get("email") ?? previous.email ?? "").trim();
  const password = String(form.get("password") ?? "");
  const purpose = previous.purpose ?? "registration";
  const state = { ...previous, email, error: undefined, message: undefined };
  let session: { token: string; expires_at: string; user: { role?: string } } | null = null;
  try {
    if (action === "signup") return { step: "email", purpose: "registration", email };
    if (action === "recover") return { step: "email", purpose: "recovery", email };
    if (action === "restart") return { step: "login", email };
    if (action === "change-email") return { step: "email", purpose, email };
    if (action === "email" || action === "resend") {
      const result = await api().requestCode(email, purpose);
      return { step: "code", purpose, email, message: result.message };
    }
    if (action === "code") {
      const code = String(form.get("code") ?? "").trim();
      if (purpose === "registration") {
        const result = await api().verifyCode(email, code);
        return { step: "register", purpose, email, ticket: result.signup_ticket };
      }
      const result = await api().verifyRecoveryCode(email, code);
      return { step: "reset", purpose, email, ticket: result.recovery_ticket };
    }
    if (action === "login") session = await api().login(email, password);
    else if (action === "register" || action === "reset") {
      if (password !== String(form.get("confirmation") ?? "")) return { ...state, error: "Passwords do not match." };
      if (action === "register") {
        session = await api().register({ signup_ticket: previous.ticket ?? "",
          display_name: String(form.get("display_name") ?? "").trim(), password });
      } else {
        const result = await api().resetPassword(previous.ticket ?? "", password);
        return { step: "login", email, message: result.message };
      }
    }
  } catch (error) {
    return { ...state, error: error instanceof ApiClientError ? error.message : "Could not complete this step. Try again." };
  }
  if (!session) return { ...state, error: "Choose a sign-in action." };
  await setSession(session.token, session.expires_at);
  const returnTo = String(form.get("returnTo") ?? "");
  return { step: "login", redirectTo: /^\/join\/[A-Za-z0-9_-]+$/.test(returnTo) ? returnTo : session.user.role === "admin" ? "/admin" : "/feed" };
}
export async function signOut() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) await createClient({ baseUrl, getSessionToken: () => token, fetch }).logout().catch(() => {});
  jar.delete(SESSION_COOKIE);
  redirect("/login");
}
