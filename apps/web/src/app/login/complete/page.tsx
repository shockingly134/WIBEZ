"use client";

import { useEffect, useState } from "react";
import { isSignInWithEmailLink, signInWithEmailLink, signOut } from "firebase/auth";
import { createClient } from "@wibez/core";
import { emailLinkAuth, PENDING_EMAIL_KEY, VERIFIED_EMAIL_KEY, type EmailPurpose } from "@/lib/firebase-email";

const api = createClient({ baseUrl: process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001", fetch });

export default function CompleteEmailLink() {
  const [email, setEmail] = useState("");
  const [purpose, setPurpose] = useState<EmailPurpose>("registration");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [returnTo, setReturnTo] = useState("");

  useEffect(() => {
    let pending: { email?: string; purpose?: EmailPurpose; returnTo?: string } = {};
    try { pending = JSON.parse(window.sessionStorage.getItem(PENDING_EMAIL_KEY) ?? "{}"); } catch { /* other device */ }
    const params = new URLSearchParams(window.location.search);
    let continued: URL | null = null;
    try { if (params.get("continueUrl")) continued = new URL(params.get("continueUrl")!); } catch { /* malformed */ }
    const requestedPurpose = params.get("purpose") ?? continued?.searchParams.get("purpose") ?? pending.purpose;
    setPurpose(requestedPurpose === "recovery" ? "recovery" : "registration");
    setEmail(pending.email ?? "");
    setReturnTo(pending.returnTo ?? "");
  }, []);

  async function complete(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(""); setBusy(true);
    try {
      const auth = emailLinkAuth();
      if (!isSignInWithEmailLink(auth, window.location.href)) throw new Error("This verification link is invalid or expired.");
      const result = await signInWithEmailLink(auth, email.trim(), window.location.href);
      const proof = await api.verifyFirebaseLink(await result.user.getIdToken(), purpose);
      await signOut(auth);
      const ticket = purpose === "registration" ? proof.signup_ticket : proof.recovery_ticket;
      if (!ticket) throw new Error("Could not complete email verification.");
      window.sessionStorage.setItem(VERIFIED_EMAIL_KEY, JSON.stringify({
        email: proof.email, purpose, ticket, returnTo,
      }));
      window.sessionStorage.removeItem(PENDING_EMAIL_KEY);
      window.location.replace("/login");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not verify this link. Request a new one.");
    } finally { setBusy(false); }
  }

  return <main className="min-h-screen bg-neutral-950 text-neutral-100 flex items-center justify-center px-6 py-12">
    <form onSubmit={complete} className="w-full max-w-sm flex flex-col gap-4">
      <h1 className="text-2xl font-semibold">Verify your email</h1>
      <p className="text-neutral-300">Enter the address that received the link. This also works if you opened it on another device.</p>
      <label className="flex flex-col gap-2">Email
        <input type="email" required autoComplete="email" value={email} onChange={event => setEmail(event.target.value)}
          className="min-h-12 rounded bg-neutral-900 border border-neutral-600 px-3 text-white" />
      </label>
      {error && <p role="alert" className="text-red-300">{error}</p>}
      <button disabled={busy} className="min-h-12 rounded bg-white text-neutral-900 disabled:opacity-50">
        {busy ? "Verifying…" : "Continue"}
      </button>
      <a href="/login" className="underline">Request a new link</a>
    </form>
  </main>;
}
