/**
 * Firebase web identifiers are public. Keep service account credentials server-side.
 * Project wibez-515310 holds Hosting, Auth, AI Logic, App Check and Remote Config.
 * (The earlier project, wibez-8e13b, is retired.)
 */
export const firebasePublicConfig = {
  apiKey: "AIzaSyAJ2C5_9HB9iFLBKAPngV4Fnqgdu7-i74M",
  authDomain: "wibez-515310.firebaseapp.com",
  projectId: "wibez-515310",
  storageBucket: "wibez-515310.firebasestorage.app",
  messagingSenderId: "1074505873539",
  appId: "1:1074505873539:web:8de60b5d4ab5597c6f83b6",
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
