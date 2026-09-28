import { z } from "zod";

/**
 * A human-visible string that is actually a string.
 *
 * `z.string().min(1)` accepts "   ", which is how a group ended up named three
 * spaces. Everything a person will read back — a name, a title, a comment — is
 * trimmed first and then required to have survived.
 */
export const text = (max: number) =>
  z.string().trim().min(1, "This cannot be blank").max(max);

/** The same, but blank collapses to null rather than failing. */
export const optionalText = (max: number) =>
  z.string().trim().max(max).transform((v) => (v === "" ? null : v));
