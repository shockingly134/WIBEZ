import { getApps, initializeApp } from "firebase-admin/app";
import { getAuth, type DecodedIdToken } from "firebase-admin/auth";
import { looksLikeEmail, normaliseEmail } from "@wibez/core";
import { env, firebaseConfigured } from "../env";
import { conflict, forbidden, unauthorized } from "../http";
import { sql } from "../db";
import { firebaseAdminOptions } from "./firebase-admin-options";

/** The Admin SDK validates signature, issuer/project, expiry, revocation and disabled users. */
export async function verifyFirebaseIdentity(token: string): Promise<DecodedIdToken> {
  if (!token || token.length > 8192) throw unauthorized("Invalid or expired token");
  if (!firebaseConfigured()) throw unauthorized("Firebase is not configured on this server");
  const name = "wibez-api-auth";
  const app = getApps().find(app => app.name === name) ?? initializeApp(firebaseAdminOptions({
    projectId: env.FIREBASE_PROJECT_ID, mode: env.FIREBASE_AUTH_CREDENTIAL_MODE,
    clientEmail: env.FIREBASE_CLIENT_EMAIL, privateKey: env.FIREBASE_PRIVATE_KEY,
  }), name);
  const identity = await getAuth(app).verifyIdToken(token, true).catch(() => null);
  if (!identity || !identity.uid || identity.uid.length > 128) throw unauthorized("Invalid or expired token");
  if (identity.email_verified !== true || !identity.email || !looksLikeEmail(identity.email)) {
    throw forbidden("email_not_verified", "Verify your email before signing in.");
  }
  return identity;
}

/** Verified email can link an unlinked account, never replace an existing uid. */
export async function userForFirebaseIdentity(identity: DecodedIdToken) {
  const email = normaliseEmail(identity.email!);
  try {
    return await sql.begin(async tx => {
      // Lock both identities so first sign-ins across replicas cannot create duplicates.
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${'firebase-uid:' + identity.uid}, 0))`;
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${'firebase-email:' + email}, 0))`;
      const [linked] = await tx`SELECT id, firebase_uid, role, display_name, deleted_at FROM users WHERE firebase_uid=${identity.uid} FOR UPDATE`;
      if (linked) {
        if (linked.deleted_at) throw forbidden("account_unavailable", "This account is no longer available");
        return linked;
      }
      const [existing] = await tx`SELECT id, firebase_uid, role, display_name FROM users WHERE lower(email)=${email} AND deleted_at IS NULL FOR UPDATE`;
      if (existing) {
        if (existing.firebase_uid !== null) throw conflict("identity_already_linked", "This account is linked to another sign-in identity. Contact support.");
        const [updated] = await tx`UPDATE users SET firebase_uid=${identity.uid}, email_verified_at=coalesce(email_verified_at, now())
          WHERE id=${existing.id} AND firebase_uid IS NULL RETURNING id, firebase_uid, role, display_name`;
        if (!updated) throw conflict("identity_already_linked", "This account is already linked. Sign in again.");
        return updated;
      }
      const displayName = (typeof identity.name === "string" ? identity.name : "").replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 60) || "WIBEZ member";
      const [created] = await tx`INSERT INTO users (firebase_uid, email, email_verified_at, display_name)
        VALUES (${identity.uid}, ${email}, now(), ${displayName}) RETURNING id, firebase_uid, role, display_name`;
      await tx`INSERT INTO wibez_scores(user_id) VALUES (${created!.id})`;
      return created!;
    });
  } catch (error) {
    // Legacy sign-up routes do not take these locks. Unique constraints remain authoritative.
    if ((error as { code?: string }).code === "23505") throw conflict("identity_already_linked", "This account changed during sign-in. Sign in again.");
    throw error;
  }
}
