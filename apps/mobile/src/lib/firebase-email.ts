import { Platform } from "react-native";
import { firebaseEmailError, firebasePublicConfig } from "@wibez/core";
import { getApp, getApps, initializeApp } from "firebase/app";
import { getAuth, isSignInWithEmailLink, sendSignInLinkToEmail, signInWithEmailLink, signOut } from "firebase/auth";
import { emailVerificationTarget, type EmailPurpose } from "./email-verification";

function emailLinkAuth() {
  const app = getApps().length ? getApp() : initializeApp(firebasePublicConfig);
  return getAuth(app);
}

export async function sendFirebaseEmailLink(email: string, purpose: EmailPurpose, returnTo?: string) {
  const origin = Platform.OS === "web" && typeof window !== "undefined"
    ? window.location.origin : process.env.EXPO_PUBLIC_AUTH_WEB_URL?.trim();
  if (!origin) throw new Error("Set EXPO_PUBLIC_AUTH_WEB_URL to the HTTPS address of the main WIBEZ app.");
  const target = emailVerificationTarget(origin, purpose, returnTo);
  const auth = emailLinkAuth();
  try {
    await sendSignInLinkToEmail(auth, email, { url: target, handleCodeInApp: true });
  } catch (error) {
    throw new Error(firebaseEmailError(error, auth.app.options.projectId ?? firebasePublicConfig.projectId));
  }
}

/** Firebase proves mailbox access; only the API can issue a WIBEZ account/session. */
export async function verifyFirebaseEmailLink(email: string, link: string): Promise<string> {
  const auth = emailLinkAuth();
  if (!isSignInWithEmailLink(auth, link)) throw new Error("This verification link is invalid or expired. Request a new link.");
  const result = await signInWithEmailLink(auth, email.trim(), link);
  try { return await result.user.getIdToken(); }
  finally { await signOut(auth).catch(() => {}); }
}
