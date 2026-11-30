import { createContext, createElement, useContext, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { StyleSheet, useColorScheme } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { applyBrowserTheme } from "@/lib/browser-theme";

/**
 * The mobile app's visual language.
 *
 * Two palettes, switchable at runtime and persisted. The default follows the
 * phone: somebody who has set their phone to dark has already said what they
 * want, and asking again is a worse first impression than guessing right.
 *
 * Screens never import a palette directly. They call `useTheme()` for values
 * used inline and `makeStyles()` for a stylesheet, and both re-run when the
 * scheme changes — a `StyleSheet.create` at module scope captures its colours
 * once at import and would keep them forever.
 */

/* ── runtime ──────────────────────────────────────────────────────────────── */


type Palette = Record<
  | "bg" | "surface" | "surfaceAlt" | "border"
  | "text" | "muted" | "dim" | "onBrand" | "onBrandSoft"
  | "brand" | "brandDeep" | "brandSoft" | "brandText"
  | "amber" | "amberSoft" | "green" | "greenSoft"
  | "red" | "redSoft" | "blue" | "blueSoft"
  | "shadow" | "violet" | "violetSoft" | "sun" | "onSun" | "warm" | "warmDeep"
  | "walletStart" | "walletEnd" | "onWallet" | "walletMuted" | "qrInk" | "onViolet" | "focus",
  string
>;

const light: Palette = {
  /** The floor. A warm off-white, like paper under evening light. */
  bg:         "#F6F3EE",
  /** Cards, rows, bubbles. One step, not two tints stacked. */
  surface:    "#FFFFFF",
  /** Inputs, chips, pressed states. */
  surfaceAlt: "#EFEBE4",
  /** Hairlines only. Spacing separates things first. */
  border:     "#E3DDD3",

  text:       "#1F1B16",
  /** Secondary copy. Readable, not shouted. */
  muted:      "#5E554A",
  /** Timestamps, counts, the quiet layer. */
  dim:        "#6B6256",
  /** Anything sitting on the brand fill: ink, because white on the logo orange is only 2.75:1. */
  onBrand:    "#1F1B16",
  /** Secondary text on the brand fill: timestamps and quotes in your own bubbles. */
  onBrandSoft: "rgba(31,27,22,0.72)",

  /** The logo's own orange (#EE7D3A). Ink on it reads at 6.2:1. */
  brand:      "#EE7D3A",
  brandDeep:  "#DC6A27",
  brandSoft:  "#FBE6D6",
  /** Orange as text on light surfaces, darkened to 4.7:1 on the page. */
  brandText:  "#A75829",

  amber:      "#8D5300",
  amberSoft:  "rgba(255,163,26,0.16)",
  green:      "#087848",
  greenSoft:  "rgba(24,190,128,0.14)",
  red:        "#C72935",
  redSoft:    "rgba(217,49,59,0.10)",
  blue:       "#145FAD",
  blueSoft:   "rgba(40,150,240,0.13)",

  /** Elevation. One soft neutral shadow on cards that lift off the floor. */
  shadow:     "#1F1B16",
  /** Ink for icons, links and selected states. Not a colour: the accent stays rare. */
  violet: "#2B2620", violetSoft: "#EFEBE4", onViolet: "#FFFFFF", focus: "#A75829",
  sun: "#F3E7C8", onSun: "#3A2C0F", warm: "#AF3D1F", warmDeep: "#84250F",
  walletStart: "#2B2620", walletEnd: "#1F1B16", onWallet: "#FFFFFF", walletMuted: "#E6DED2", qrInk: "#1F1B16",
};

const dark: Palette = {
  bg:         "#16130F",
  surface:    "#1F1B16",
  surfaceAlt: "#2A2520",
  border:     "#383128",

  text:       "#F1EBE0",
  muted:      "#B8AFA2",
  dim:        "#A8A094",
  onBrand:    "#16130F",
  onBrandSoft: "rgba(22,19,15,0.72)",

  /** The logo orange; the dark page behind it reads at 6.6:1. */
  brand:      "#EE7D3A",
  brandDeep:  "#F39A63",
  brandSoft:  "#3A2418",
  brandText:  "#F39A63",

  amber:      "#FFB020",
  amberSoft:  "rgba(255,176,32,0.14)",
  green:      "#2FD48F",
  greenSoft:  "rgba(47,212,143,0.14)",
  red:        "#FF5A5F",
  redSoft:    "rgba(255,90,95,0.12)",
  blue:       "#4CC2FF",
  blueSoft:   "rgba(76,194,255,0.14)",

  shadow:     "#000000",
  violet: "#F1EBE0", violetSoft: "#2A2520", onViolet: "#1F1B16", focus: "#F39A63",
  sun: "#F3E7C8", onSun: "#3A2C0F", warm: "#AF3D1F", warmDeep: "#84250F",
  walletStart: "#2A2520", walletEnd: "#1F1B16", onWallet: "#FFFFFF", walletMuted: "#E6DED2", qrInk: "#1F1B16",
};

export const palettes = { light, dark } as const;

export type Scheme = keyof typeof palettes;
/** `system` is a real choice, not the absence of one — it keeps following. */
export type ThemeMode = Scheme | "system";

export type { Palette };

export const radius = {
  sm: 10, md: 14, lg: 20, xl: 26, pill: 999,
} as const;

export const space = {
  xs: 4, sm: 8, md: 12, lg: 16, xl: 22, xxl: 32,
} as const;

/**
 * A card's lift.
 *
 * Light surfaces need a shadow to read as raised; dark ones get that from the
 * surface step alone, and a shadow on near-black is a smudge. So the opacity
 * follows the palette rather than being one number for both.
 */
export const elevationFor = (p: Palette) => ({
  shadowColor: p.shadow,
  shadowOpacity: p === dark ? 0.35 : 0.05,
  shadowRadius: 12,
  shadowOffset: { width: 0, height: 4 },
  elevation: 2,
});

/**
 * Type scale. Headings carry negative tracking because at large sizes the
 * system font's default spacing reads loose and cheap.
 */
export const type = {
  display: { fontSize: 36, fontWeight: "600" as const, letterSpacing: -0.7 },
  title:   { fontSize: 24, fontWeight: "600" as const, letterSpacing: -0.3 },
  heading: { fontSize: 17, fontWeight: "600" as const, letterSpacing: 0 },
  body:    { fontSize: 16, fontWeight: "400" as const, letterSpacing: 0 },
  bodyMed: { fontSize: 16, fontWeight: "600" as const, letterSpacing: 0 },
  small:   { fontSize: 14, fontWeight: "400" as const },
  smallMed:{ fontSize: 14, fontWeight: "600" as const },
  micro:   { fontSize: 12, fontWeight: "600" as const, letterSpacing: 0.2 },
  /** Section labels. Sentence case, quiet; size and colour carry the hierarchy. */
  label:   { fontSize: 13, fontWeight: "600" as const, letterSpacing: 0.1 },
} as const;

/**
 * Avatar gradients, picked by name so a person looks the same everywhere in the
 * app without storing anything. Deep enough to hold white initials on a light
 * background, and deliberately clear of the brand orange so avatars never compete
 * with the one accent that means "act on this".
 */
const AVATAR_GRADIENTS: readonly (readonly [string, string])[] = [
  ["#A75463", "#9A4858"],
  ["#86700A", "#786300"],
  ["#4C8141", "#417437"],
  ["#00866E", "#007762"],
  ["#008295", "#007486"],
  ["#3077AD", "#246A9E"],
  ["#6669B0", "#5A5DA2"],
  ["#8E5B99", "#814F8C"],
];

/** Initials on the avatar tones above: all are dark enough for white (Lc ≥ 60). */
export const ON_AVATAR = "#FFFFFF";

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

const MODE_KEY = "wibez.theme_mode";

type ThemeValue = {
  /** The active palette. */
  t: Palette;
  scheme: Scheme;
  /** What the person chose, which is not the same as what is showing. */
  mode: ThemeMode;
  setMode: (mode: ThemeMode) => void;
  elevation: ReturnType<typeof elevationFor>;
};

const ThemeContext = createContext<ThemeValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  // Re-reads on its own when the phone flips, so `system` keeps meaning system
  // rather than "whatever it was when the app started".
  const system = useColorScheme();
  const [mode, setModeState] = useState<ThemeMode>("system");

  useEffect(() => {
    void AsyncStorage.getItem(MODE_KEY)
      .then((stored) => {
        if (stored === "light" || stored === "dark" || stored === "system") {
          setModeState(stored);
        }
      })
      .catch(() => {});
  }, []);

  const value = useMemo<ThemeValue>(() => {
    const scheme: Scheme = mode === "system" ? (system === "dark" ? "dark" : "light") : mode;
    const palette = palettes[scheme];
    return {
      t: palette,
      scheme,
      mode,
      elevation: elevationFor(palette),
      setMode: (next) => {
        setModeState(next);
        void AsyncStorage.setItem(MODE_KEY, next).catch(() => {});
      },
    };
  }, [mode, system]);

  useEffect(() => {
    applyBrowserTheme({ focus: value.t.focus, text: value.t.text, surfaceAlt: value.t.surfaceAlt, violetSoft: value.t.violetSoft }, value.scheme);
  }, [value.t, value.scheme]);

  return createElement(ThemeContext.Provider, { value }, children);
}

/**
 * The group chat's own palettes: a pale sky surface in light mode and a deep
 * navy in dark mode, so a conversation feels lighter than the rest of the app.
 * Only the surfaces and the greys that sit on them change; text, the orange and
 * status colours stay the same. Defined once so stylesheets cache them.
 */
const skyLight: Palette = {
  ...palettes.light,
  bg: "#E3F2FF",
  surfaceAlt: "#D2E6F8",
  border: "#C8DAEA",
  muted: "#4F5D68",
  dim: "#56636E",
  violetSoft: "#D2E6F8",
};
const skyLightElevation = elevationFor(skyLight);

/** Greys lifted so they still read on the navy chips (APCA Lc 63-70). */
const skyDark: Palette = {
  ...palettes.dark,
  bg: "#071523",
  surface: "#111F2E",
  surfaceAlt: "#1C2D3E",
  border: "#2D3C4C",
  muted: "#BAC6D1",
  dim: "#B4BFCA",
  violetSoft: "#1C2D3E",
};
const skyDarkElevation = elevationFor(skyDark);

export function ChatPalette({ children }: { children: ReactNode }) {
  const parent = useTheme();
  const value = useMemo<ThemeValue>(
    () => parent.scheme === "light"
      ? { ...parent, t: skyLight, elevation: skyLightElevation }
      : { ...parent, t: skyDark, elevation: skyDarkElevation },
    [parent],
  );
  return createElement(ThemeContext.Provider, { value }, children);
}

export function useTheme(): ThemeValue {
  const value = useContext(ThemeContext);
  if (!value) {
    throw new Error("useTheme needs a <ThemeProvider> above it — see app/_layout.tsx");
  }
  return value;
}

/**
 * A stylesheet that follows the palette.
 *
 * `StyleSheet.create` at module scope runs once at import and captures whatever
 * colours were current then, so a theme switch would leave every screen on the
 * palette the app booted with. This rebuilds the sheet when — and only when —
 * the palette actually changes, and caches one sheet per palette so flipping
 * back and forth does not rebuild anything.
 */
export function makeStyles<T extends StyleSheet.NamedStyles<T>>(
  factory: (t: Palette) => T,
): () => T {
  const cache = new Map<Palette, T>();
  return function useStyles(): T {
    const { t } = useTheme();
    return useMemo(() => {
      const hit = cache.get(t);
      if (hit) return hit;
      const sheet = StyleSheet.create(factory(t));
      cache.set(t, sheet);
      return sheet;
    }, [t]);
  };
}
