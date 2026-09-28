"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import {
  completeRegistration, requestCode, submitCode, type LoginState,
} from "./actions";

/**
 * Sign in.
 *
 * Three steps in one page, driven by the state the server action returns:
 * address, then the six-digit code, then — only for an address nobody has used
 * yet — a name and a date of birth.
 *
 * The third step exists because verifying a code cannot create an account: an
 * account with no date of birth would walk straight past the 18+ check.
 */
export default function LoginPage() {
  const [state, act, pending] = useActionState<LoginState, FormData>(
    async (prev, form) => {
      const step = String(form.get("step") ?? "email");
      // Back to a blank address field, carrying nothing forward from the
      // attempt that went to the wrong place.
      if (step === "restart") return { step: "email" };
      if (step === "code") return submitCode(prev, form);
      if (step === "register") return completeRegistration(prev, form);
      return requestCode(prev, form);
    },
    { step: "email" },
  );

  return (
    <main className="min-h-screen bg-neutral-950 text-neutral-100 flex items-center justify-center px-6">
      <div className="w-full max-w-sm">
        <p className="text-xs font-semibold text-neutral-500 uppercase tracking-widest mb-8">
          WIBEZ
        </p>

        <h1 className="text-2xl font-semibold mb-2">
          {state.step === "email" && "Sign in"}
          {state.step === "code" && "Check your email"}
          {state.step === "register" && "One more thing"}
        </h1>

        <p className="text-sm text-neutral-400 mb-8 leading-relaxed">
          {state.step === "email" && "We'll email you a six-digit code. No password to forget."}
          {/* The address is shown, not just the generic confirmation: it is the
              only way to notice you mistyped it. */}
          {state.step === "code" && `Sent to ${state.email}. It expires in 10 minutes.`}
          {state.step === "register" && "We haven't seen that address before."}
        </p>

        <form action={act} className="flex flex-col gap-3">
          <input type="hidden" name="step" value={state.step} />

          {state.step === "email" && (
            <Field
              name="email" type="email" label="Email" autoFocus
              defaultValue={state.email} placeholder="you@gmail.com"
              autoComplete="email"
            />
          )}

          {state.step === "code" && (
            <>
              <input type="hidden" name="email" value={state.email ?? ""} />
              <Field
                name="code" label="Six-digit code" autoFocus
                inputMode="numeric" maxLength={6} placeholder="000000"
                // Lets the browser and iOS fill it straight from the email.
                autoComplete="one-time-code"
                className="tracking-[0.5em] text-center text-lg"
              />
            </>
          )}

          {state.step === "register" && (
            <>
              <input type="hidden" name="email" value={state.email ?? ""} />
              <input type="hidden" name="ticket" value={state.ticket ?? ""} />
              <Field name="display_name" label="Your name" autoFocus autoComplete="name" />
              <Field name="dob" type="date" label="Date of birth" />
              <p className="text-xs text-neutral-500 -mt-1">
                WIBEZ is 18+. We check this and never show it to anybody else.
              </p>
            </>
          )}

          {state.error && (
            <p className="text-sm text-red-400 bg-red-500/10 rounded px-3 py-2">{state.error}</p>
          )}

          <Submit step={state.step} />
        </form>

        {/* Both steps past the first need a way out. Without it a typo in the
            address was a dead end: the only control resent the code to the same
            wrong place. */}
        {state.step !== "email" && (
          <div className="mt-4 flex gap-4">
            {state.step === "code" && (
              <form action={act}>
                <input type="hidden" name="step" value="email" />
                <input type="hidden" name="email" value={state.email ?? ""} />
                <button
                  type="submit" disabled={pending}
                  className="text-sm text-neutral-400 hover:text-neutral-200 underline underline-offset-4"
                >
                  Send another code
                </button>
              </form>
            )}
            <form action={act}>
              <input type="hidden" name="step" value="restart" />
              <button
                type="submit" disabled={pending}
                className="text-sm text-neutral-400 hover:text-neutral-200 underline underline-offset-4"
              >
                Use a different email
              </button>
            </form>
          </div>
        )}
      </div>
    </main>
  );
}

function Field({
  name, label, className = "", ...rest
}: { name: string; label: string; className?: string } &
  React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-xs font-medium text-neutral-400">{label}</span>
      <input
        name={name}
        required
        className={`bg-neutral-900 border border-neutral-800 rounded px-3 py-2.5 text-neutral-100
                    outline-none focus:border-neutral-600 transition-colors ${className}`}
        {...rest}
      />
    </label>
  );
}

/** Separate so `useFormStatus` reports this form's own submission. */
function Submit({ step }: { step: LoginState["step"] }) {
  const { pending } = useFormStatus();
  const label = step === "email" ? "Email me a code"
    : step === "code" ? "Sign in"
    : "Create my account";
  return (
    <button
      type="submit" disabled={pending}
      className="bg-neutral-100 text-neutral-900 font-medium rounded px-3 py-2.5 mt-1
                 hover:bg-white disabled:opacity-50 transition-colors"
    >
      {pending ? "…" : label}
    </button>
  );
}
