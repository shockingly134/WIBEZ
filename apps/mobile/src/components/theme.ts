/**
 * The mobile app's visual language.
 *
 * Dark, but not flat black. Three surface steps give depth without borders
 * everywhere — a bordered box on every element is what made the first pass read
 * as a spreadsheet. Brand pink is an accent, not a paint: it marks the one thing
 * on a screen that is yours to act on.
 */

export const t = {
  /** The floor. Everything sits on this. */
  bg:        "#08080A",
  /** Cards, rows, bubbles. One step up, not two near-blacks stacked. */
  surface:   "#131318",
  /** Pressed states, inputs, the composer. */
  surfaceAlt:"#1C1C22",
  /** Hairlines only. Used sparingly — spacing separates things first. */
  border:    "#232329",

  text:      "#FFFFFF",
  /** Secondary copy. Readable, not shouted. */
  muted:     "#9A9AA5",
  /** Timestamps, counts, the quiet layer. */
  dim:       "#61616D",

  brand:     "#FF4D6D",
  brandDeep: "#C9184A",
  brandSoft: "rgba(255,77,109,0.14)",

  amber:     "#FFB020",
  amberSoft: "rgba(255,176,32,0.14)",
  green:     "#2FD48F",
  greenSoft: "rgba(47,212,143,0.14)",
  red:       "#FF5A5F",
  redSoft:   "rgba(255,90,95,0.12)",
  blue:      "#4CC2FF",
  blueSoft:  "rgba(76,194,255,0.14)",
} as const;

export const radius = {
  sm: 10, md: 14, lg: 20, xl: 26, pill: 999,
} as const;

export const space = {
  xs: 4, sm: 8, md: 12, lg: 16, xl: 22, xxl: 32,
} as const;

/**
 * Type scale. Headings carry negative tracking because at large sizes the
 * system font's default spacing reads loose and cheap.
 */
export const type = {
  display: { fontSize: 30, fontWeight: "800" as const, letterSpacing: -0.7 },
  title:   { fontSize: 22, fontWeight: "700" as const, letterSpacing: -0.4 },
  heading: { fontSize: 17, fontWeight: "700" as const, letterSpacing: -0.2 },
  body:    { fontSize: 15, fontWeight: "400" as const, letterSpacing: -0.1 },
  bodyMed: { fontSize: 15, fontWeight: "600" as const, letterSpacing: -0.1 },
  small:   { fontSize: 13, fontWeight: "400" as const },
  smallMed:{ fontSize: 13, fontWeight: "600" as const },
  micro:   { fontSize: 11, fontWeight: "600" as const, letterSpacing: 0.3 },
  /** Section labels. Uppercase at this size needs the extra tracking. */
  label:   { fontSize: 11, fontWeight: "700" as const, letterSpacing: 1.1 },
} as const;

/**
 * Avatar gradients, picked by name so a person looks the same everywhere in the
 * app without storing anything. Deliberately desaturated next to the brand pink
 * so avatars never compete with the one accent that means "act on this".
 */
const AVATAR_GRADIENTS: readonly (readonly [string, string])[] = [
  ["#FF6B8A", "#C9184A"],
  ["#7B7BFF", "#4B3BCB"],
  ["#2FD48F", "#12876B"],
  ["#FFB020", "#E06C00"],
  ["#4CC2FF", "#1E6FB8"],
  ["#FF8A5B", "#D64545"],
  ["#B57BFF", "#6B33C9"],
  ["#3FD0C9", "#127E86"],
];

export function avatarGradient(seed: string): readonly [string, string] {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  return AVATAR_GRADIENTS[Math.abs(hash) % AVATAR_GRADIENTS.length]!;
}

export function initials(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0] ?? "")
    .join("")
    .toUpperCase();
}
