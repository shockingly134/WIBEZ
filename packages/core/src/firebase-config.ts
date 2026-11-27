/**
 * Firebase web identifiers are public. Keep service account credentials server-side.
 * Project wibezhackathon holds Auth (email-link verification), AI Logic, App
 * Check, Remote Config and Hosting. The backend's FIREBASE_PROJECT_ID and
 * service account must come from the same project, or ID tokens will not verify.
 * (The earlier projects, wibez-515310 and wibez-8e13b, are retired.)
 */
export const firebasePublicConfig = {
  apiKey: "AIzaSyCRfTWa5joTHFoDPvjziT71u209wf2A_SQ",
  authDomain: "wibezhackathon.firebaseapp.com",
  projectId: "wibezhackathon",
  storageBucket: "wibezhackathon.firebasestorage.app",
  messagingSenderId: "289607347225",
  appId: "1:289607347225:web:e60109cec3e3dcf81a0e88",
} as const;

/** Explain deployment setup failures without treating them as account failures. */
export function firebaseEmailError(error: unknown, projectId: string): string {
  const code = typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
  switch (code) {
    case "auth/configuration-not-found":
      return `Email verification is not set up for Firebase project ${projectId}. In Firebase Console, open Authentication, select Get started, then enable Email/Password and Email link sign-in. Your .env file cannot enable these project settings.`;
    case "auth/operation-not-allowed":
      return `Email link sign-in is disabled for Firebase project ${projectId}. Enable Email/Password and Email link in Firebase Console > Authentication > Sign-in method.`;
    case "auth/unauthorized-continue-uri":
    case "auth/unauthorized-domain":
      return `The verification website is not authorized for Firebase project ${projectId}. Add its hostname under Firebase Console > Authentication > Settings > Authorized domains.`;
    default:
      return error instanceof Error ? error.message : "Could not send the verification email. Try again.";
  }
}
