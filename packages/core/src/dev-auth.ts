/**
 * The single rule deciding whether dev authentication is allowed — CLAUDE.md
 * rule 11.
 *
 * Pure, and shared by the API and the Expo app so the two cannot disagree. Both
 * conditions are required: a build with the flag accidentally left on still
 * fails closed in production, and a development environment without the flag
 * never opens the door by itself.
 */
export type DevAuthContext = {
  /** `__DEV__` in Expo; `NODE_ENV !== "production"` on the server. */
  isDevBuild: boolean;
  /** The raw env value. Only the exact string "true" counts. */
  flag: string | undefined;
};

/** Marker for the account provisioned by local setup; credentials cannot ship. */
export const LOCAL_ADMIN_UID = "wibez-local-admin";

export function devAuthAllowed({ isDevBuild, flag }: DevAuthContext): boolean {
  return isDevBuild && flag === "true";
}
