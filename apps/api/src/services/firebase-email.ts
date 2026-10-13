import { firebasePublicConfig, looksLikeEmail, normaliseEmail } from "@wibez/core";
import { unauthorized } from "../http";

type FirebaseAccount = {
  email?: string;
  emailVerified?: boolean;
  disabled?: boolean;
};

/** Firebase validates the ID token against this project's API key. */
export async function verifiedFirebaseEmail(idToken: string, now = Date.now()): Promise<{ email: string; issued: number }> {
  const invalid = () => unauthorized("Email verification expired. Open a new link.");
  if (idToken.length > 8192) throw invalid();
  let claims: { aud?: string; iss?: string; auth_time?: number };
  try {
    claims = JSON.parse(Buffer.from(idToken.split(".")[1] ?? "", "base64url").toString("utf8"));
  } catch { throw invalid(); }
  const issued = Number(claims.auth_time) * 1000;
  if (claims.aud !== firebasePublicConfig.projectId
    || claims.iss !== `https://securetoken.google.com/${firebasePublicConfig.projectId}`
    || !Number.isFinite(issued) || issued > now + 60_000 || issued < now - 10 * 60_000) throw invalid();

  let response: Response;
  try {
    response = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${firebasePublicConfig.apiKey}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ idToken }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch { throw new Error("Firebase verification is temporarily unavailable"); }
  if (!response.ok) throw invalid();
  const body = await response.json() as { users?: FirebaseAccount[] };
  const account = body.users?.[0];
  if (!account?.emailVerified || account.disabled || !account.email || !looksLikeEmail(account.email)) throw invalid();
  return { email: normaliseEmail(account.email), issued };
}
