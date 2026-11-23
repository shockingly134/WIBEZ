import { firebaseEmailError, firebasePublicConfig } from "@wibez/core";
import { getApp, getApps, initializeApp } from "firebase/app";
import { getAuth, sendSignInLinkToEmail } from "firebase/auth";

export type EmailPurpose = "registration" | "recovery";
export const PENDING_EMAIL_KEY = "wibez.email-link.pending";
export const VERIFIED_EMAIL_KEY = "wibez.email-link.verified";

export function emailLinkAuth() {
  const app = getApps().length ? getApp() : initializeApp(firebasePublicConfig);
  return getAuth(app);
}

export async function sendFirebaseEmailLink(email: string, purpose: EmailPurpose, returnTo: string) {
  const target = new URL("/login/complete", window.location.origin);
  target.searchParams.set("purpose", purpose);
  window.sessionStorage.setItem(PENDING_EMAIL_KEY, JSON.stringify({ email, purpose, returnTo }));
  const auth = emailLinkAuth();
  try {
    await sendSignInLinkToEmail(auth, email, {
      url: target.toString(),
      handleCodeInApp: true,
    });
  } catch (error) {
    throw new Error(firebaseEmailError(error, auth.app.options.projectId ?? firebasePublicConfig.projectId));
  }
}
