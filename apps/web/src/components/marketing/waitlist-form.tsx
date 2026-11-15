"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import type { FormEvent } from "react";

type Status = "idle" | "submitting" | "success" | "error" | "limited";
type FieldError = "email" | "consent" | null;

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const TIMEOUT_MS = 15000;

export function WaitlistForm({ apiUrl }: { apiUrl: string }) {
  const uid = useId();
  const emailId = `${uid}-email`;
  const emailErrId = `${uid}-email-err`;
  const consentId = `${uid}-consent`;
  const consentErrId = `${uid}-consent-err`;
  const statusId = `${uid}-status`;

  const emailRef = useRef<HTMLInputElement>(null);
  const consentRef = useRef<HTMLInputElement>(null);

  const [email, setEmail] = useState("");
  const [consent, setConsent] = useState(false);
  const [status, setStatus] = useState<Status>("idle");
  const [fieldError, setFieldError] = useState<FieldError>(null);
  const [message, setMessage] = useState("");
  // Until the page has hydrated the submit handler is not attached, and a native
  // submit would put the address in the URL. The button stays disabled until then.
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  const doneRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (status === "success") doneRef.current?.focus();
  }, [status]);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (status === "submitting") return;

    const trimmed = email.trim();
    if (!EMAIL_SHAPE.test(trimmed)) {
      setFieldError("email");
      setMessage("Enter an email address like name@example.com.");
      setStatus("idle");
      emailRef.current?.focus();
      return;
    }
    if (!consent) {
      setFieldError("consent");
      setMessage("Tick the box to agree to be emailed about the beta.");
      setStatus("idle");
      consentRef.current?.focus();
      return;
    }

    setFieldError(null);
    setMessage("");
    setStatus("submitting");

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(`${apiUrl}/waitlist`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: trimmed, consent: true, source: "site" }),
        signal: controller.signal,
      });
      if (res.status === 429) {
        setStatus("limited");
        setMessage("Too many tries just now. Wait a little, then try again.");
        return;
      }
      const body: unknown = await res.json().catch(() => null);
      const ok =
        res.ok &&
        typeof body === "object" &&
        body !== null &&
        "data" in body &&
        typeof body.data === "object" &&
        body.data !== null &&
        "ok" in body.data &&
        body.data.ok === true;
      if (ok) {
        setStatus("success");
        setMessage("You are on the list.");
        return;
      }
      setStatus("error");
      setMessage("That did not go through. Check the address and try again.");
    } catch {
      setStatus("error");
      setMessage("Could not reach the server. Your address is still here. Try again in a moment.");
    } finally {
      clearTimeout(timer);
    }
  }

  const problem = status === "error" || status === "limited";

  return (
    <div id="waitlist" className="wz-waitlist">
      <p className="wz-kicker wz-mono">Waitlist</p>
      {status === "success" ? null : (
      <form className="wz-wl-form" method="post" onSubmit={onSubmit} noValidate>
        <div className="wz-wl-field">
          <label htmlFor={emailId}>Email address</label>
          <input
            ref={emailRef}
            id={emailId}
            name="email"
            type="email"
            inputMode="email"
            autoComplete="email"
            required
            value={email}
            onChange={(ev) => setEmail(ev.target.value)}
            aria-invalid={fieldError === "email"}
            aria-describedby={fieldError === "email" ? emailErrId : undefined}
            disabled={status === "submitting"}
          />
          {fieldError === "email" ? (
            <p id={emailErrId} className="wz-wl-err">
              {message}
            </p>
          ) : null}
        </div>

        <div className="wz-wl-field">
          <label className="wz-wl-check" htmlFor={consentId}>
            <input
              ref={consentRef}
              id={consentId}
              name="consent"
              type="checkbox"
              required
              checked={consent}
              onChange={(ev) => setConsent(ev.target.checked)}
              aria-invalid={fieldError === "consent"}
              aria-describedby={fieldError === "consent" ? consentErrId : undefined}
              disabled={status === "submitting"}
            />
            <span>
              I agree to be emailed about the WIBEZ beta. See the{" "}
              <Link href="/privacy">privacy notice</Link>.
            </span>
          </label>
          {fieldError === "consent" ? (
            <p id={consentErrId} className="wz-wl-err">
              {message}
            </p>
          ) : null}
        </div>

        <button className="wz-btn wz-wl-submit" type="submit" disabled={!ready || status === "submitting"}>
          {status === "submitting" ? "Sending" : "Join the waitlist"}
        </button>

      </form>
      )}
      <p
        ref={doneRef}
        tabIndex={status === "success" ? -1 : undefined}
        id={statusId}
        className={status === "success" ? "wz-wl-done" : problem ? "wz-wl-err" : "wz-sr"}
        role="status"
        aria-live="polite"
      >
        {status === "success" ? "You are on the list." : problem ? message : status === "submitting" ? "Sending." : ""}
      </p>
    </div>
  );
}
