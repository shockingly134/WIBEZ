/**
 * Dev-only switches for the hybrid layer (CLAUDE.md rule 11): each needs a
 * development build AND its env flag set to exactly "true". A production build
 * has `__DEV__` false, so a flag left on cannot ship.
 */

export const devOnlyFlag = (isDevBuild: boolean, flag: string | undefined) => isDevBuild && flag === "true";

/** Prints an App Check debug token to the console so it can be registered in Firebase. */
export const appCheckDebugEnabled = (
  isDevBuild: boolean = typeof __DEV__ !== "undefined" && __DEV__,
  flag: string | undefined = process.env.EXPO_PUBLIC_APPCHECK_DEBUG,
) => devOnlyFlag(isDevBuild, flag);

/** A stable local token is permitted only behind the development build/flag gate. */
export function appCheckDebugToken(isDevBuild: boolean, flag: string | undefined, token?: string): string | boolean | undefined {
  return appCheckDebugEnabled(isDevBuild, flag) ? token?.trim() || true : undefined;
}
