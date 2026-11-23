"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { authenticate, type LoginState } from "./actions";
import { PENDING_EMAIL_KEY, VERIFIED_EMAIL_KEY, sendFirebaseEmailLink } from "@/lib/firebase-email";
export default function LoginPage() {
  const [state, setState] = useState<LoginState>({ step: "login" });
  const [pending, setPending] = useState(false);
  const submitting = useRef(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const form = new FormData(event.currentTarget);
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    if (submitter instanceof HTMLButtonElement && submitter.name) {
      form.set(submitter.name, submitter.value);
    }
    submitting.current = true;
    setPending(true);
    try {
      const action = String(form.get("action") ?? state.step);
      if (action === "email" || action === "resend") {
        const email = String(form.get("email") ?? state.email ?? "").trim();
        const purpose = state.purpose ?? "registration";
        await sendFirebaseEmailLink(email, purpose, returnTo);
        setState({ step: "sent", purpose, email, message: `Verification link sent to ${email}. Open it to continue.` });
        return;
      }
      if (action === "restart" || action === "change-email") {
        window.sessionStorage.removeItem(VERIFIED_EMAIL_KEY);
        window.sessionStorage.removeItem(PENDING_EMAIL_KEY);
      }
      const next = await authenticate(state, form);
      if ((action === "register" && next.redirectTo) || (action === "reset" && next.step === "login")) {
        window.sessionStorage.removeItem(VERIFIED_EMAIL_KEY);
      }
      if (next.redirectTo) {
        window.location.assign(next.redirectTo);
        return;
      }
      setState(next);
    } catch {
      setState((current) => ({ ...current, error: "Could not complete this step. Try again." }));
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }
  const [showPassword, setShowPassword] = useState(false);
  const [returnTo, setReturnTo] = useState("");
  const errorRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    setReturnTo(new URLSearchParams(window.location.search).get("returnTo") ?? "");
    try {
      const proof = window.sessionStorage.getItem(VERIFIED_EMAIL_KEY);
      if (!proof) return;
      const verified = JSON.parse(proof) as { email: string; purpose: "registration" | "recovery"; ticket: string; returnTo?: string };
      if (!verified.email || !verified.ticket) return;
      setState({ step: verified.purpose === "registration" ? "register" : "reset",
        email: verified.email, purpose: verified.purpose, ticket: verified.ticket });
      if (verified.returnTo) setReturnTo(verified.returnTo);
    } catch { window.sessionStorage.removeItem(VERIFIED_EMAIL_KEY); }
  }, []);
  useEffect(() => { if (state.error) errorRef.current?.focus(); }, [state.error]);
  const freshPassword = state.step === "register" || state.step === "reset";
  const label = state.step === "login" ? "Sign in" : state.step === "email" ? "Email me a link"
    : state.step === "register" ? "Create account" : "Reset password";
  const secondary = "min-h-12 px-3 py-3 rounded text-sm underline underline-offset-4 focus-visible:outline focus-visible:outline-2 disabled:opacity-50";
  return <main className="wz-auth min-h-screen bg-neutral-950 text-neutral-100 flex items-center justify-center px-6 py-12">
    <div className="w-full max-w-sm">
      <a href="/" aria-label="WIBEZ home" className="wz-auth-brand"><img src="/brand/logo-dark.png" alt="" width="40" height="48" />WIBEZ</a>
      <h1 className="text-2xl font-semibold mb-2">{state.step === "sent" ? "Check your email"
        : state.step === "email" ? state.purpose === "recovery" ? "Recover password" : "Create account" : label}</h1>
      <p className="text-sm text-neutral-300 mb-6 leading-relaxed">{state.step === "login" ? "Welcome back. Sign in with email and password."
        : state.step === "sent" ? `Open the verification link sent to ${state.email}.`
        : freshPassword ? "Use 12–128 characters. Password managers and paste are supported."
        : state.purpose === "recovery" ? "Verify your email to reset your password. Existing accounts can set a new password here."
        : "Verify your email, then choose your name and password."}</p>
      <form onSubmit={submit} className="flex flex-col gap-3" aria-busy={pending}>
        <input type="hidden" name="returnTo" value={returnTo} />
        {(state.step === "login" || state.step === "email") ? <Field name="email" type="email" label="Email"
          defaultValue={state.email} autoComplete="username" disabled={pending} />
          : <input type="hidden" name="email" value={state.email ?? ""} />}
        {state.step === "register" && <Field name="display_name" label="Your name" autoComplete="name" minLength={2} maxLength={60} disabled={pending} />}
        {(state.step === "login" || freshPassword) && <>
          <Field name="password" label={freshPassword ? "New password" : "Password"} type={showPassword ? "text" : "password"}
            autoComplete={freshPassword ? "new-password" : "current-password"} minLength={freshPassword ? 12 : 1} maxLength={128} disabled={pending} />
          {freshPassword && <Field name="confirmation" label="Confirm password" type={showPassword ? "text" : "password"}
            autoComplete="new-password" minLength={12} maxLength={128} disabled={pending} />}
          <button type="button" onClick={() => setShowPassword(!showPassword)} aria-pressed={showPassword}
            className={secondary} disabled={pending}>{showPassword ? "Hide password" : "Show password"}</button>
        </>}
        {state.error && <p ref={errorRef} tabIndex={-1} role="alert" className="text-sm text-red-300 bg-red-500/10 rounded px-3 py-3 focus:outline focus:outline-2">{state.error}</p>}
        {state.message && <p role="status" className="text-sm text-neutral-300">{state.message}</p>}
        {state.step !== "sent" && <button name="action" value={state.step} disabled={pending}
          className="wz-auth-submit min-h-12 font-medium rounded px-3 py-3 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 disabled:opacity-50">
          {pending ? "Please wait…" : label}</button>}
        {state.step === "login" ? <>
          <button name="action" value="signup" formNoValidate className={secondary} disabled={pending}>Create account</button>
          <button name="action" value="recover" formNoValidate className={secondary} disabled={pending}>Forgot password?</button>
        </> : <>
          {state.step === "sent" && <button name="action" value="resend" formNoValidate className={secondary} disabled={pending}>Send another link</button>}
          {state.step !== "email" && <button name="action" value="change-email" formNoValidate className={secondary} disabled={pending}>Use a different email</button>}
          <button name="action" value="restart" formNoValidate className={secondary} disabled={pending}>Back to sign in</button>
        </>}
      </form>
    </div>
  </main>;
}
function Field({ label, ...props }: { label: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return <label className="flex flex-col gap-1.5"><span className="text-sm font-medium text-neutral-300">{label}</span>
    <input required {...props} className="min-h-12 bg-neutral-900 border border-neutral-600 rounded px-3 py-3 text-base text-neutral-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50" />
  </label>;
}
