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
  | "text" | "muted" | "dim" | "onBrand"
  | "brand" | "brandDeep" | "brandSoft" | "brandText"
  | "amber" | "amberSoft" | "green" | "greenSoft"
  | "red" | "redSoft" | "blue" | "blueSoft"
  | "shadow" | "violet" | "violetSoft" | "sun" | "onSun" | "warm" | "warmDeep"
  | "walletStart" | "walletEnd" | "onWallet" | "walletMuted" | "qrInk" | "onViolet" | "focus",
  string
>;

const light: Palette = {
  /** The floor. Everything sits on this. */
  bg:         "#F8F6FD",
  /** Cards, rows, bubbles. One step, not two tints stacked. */
  surface:    "#FFFFFF",
  /** Inputs, chips, pressed states. */
  surfaceAlt: "#EEEAF7",
  /** Hairlines only. Spacing separates things first. */
  border:     "#DCD6EA",

  text:       "#20162F",
  /** Secondary copy. Readable, not shouted. */
  muted:      "#62596E",
  /** Timestamps, counts, the quiet layer. */
  dim:        "#70647E",
  /** Anything sitting on the brand gradient. */
  onBrand:    "#FFFFFF",

  brand:      "#C83A4F",
  brandDeep:  "#AC2444",
  brandSoft:  "#FBE6EC",
  brandText:  "#B72742",

  amber:      "#8D5300",
  amberSoft:  "rgba(255,163,26,0.16)",
  green:      "#087848",
  greenSoft:  "rgba(24,190,128,0.14)",
  red:        "#C72935",
  redSoft:    "rgba(217,49,59,0.10)",
  blue:       "#145FAD",
  blueSoft:   "rgba(40,150,240,0.13)",

  /** Elevation. One soft shadow, used on cards that lift off the floor. */
  shadow:     "#2A1B3D",
  violet: "#6730CA", violetSoft: "#E9DDFB", onViolet: "#FFFFFF", focus: "#6730CA",
  sun: "#FFE28A", onSun: "#36220A", warm: "#AF3D1F", warmDeep: "#84250F",
  walletStart: "#6730CA", walletEnd: "#38206F", onWallet: "#FFFFFF", walletMuted: "#F1E7FF", qrInk: "#34303B",
};

const dark: Palette = {
  bg:         "#0D0A14",
  surface:    "#181321",
  surfaceAlt: "#251D32",
  border:     "#3A2F4B",

  text:       "#FCF8FF",
  muted:      "#BBB0C8",
  dim:        "#B0A1C2",
  onBrand:    "#FFFFFF",

  brand:      "#CE3453",
  brandDeep:  "#B9254B",
  brandSoft:  "#3B1929",
  brandText:  "#FF8AA0",

  amber:      "#FFB020",
  amberSoft:  "rgba(255,176,32,0.14)",
  green:      "#2FD48F",
  greenSoft:  "rgba(47,212,143,0.14)",
  red:        "#FF5A5F",
  redSoft:    "rgba(255,90,95,0.12)",
  blue:       "#4CC2FF",
  blueSoft:   "rgba(76,194,255,0.14)",

  shadow:     "#000000",
  violet: "#C2A2FF", violetSoft: "#342248", onViolet: "#211035", focus: "#C2A2FF",
  sun: "#FFE28A", onSun: "#36220A", warm: "#AF3D1F", warmDeep: "#84250F",
  walletStart: "#743AD6", walletEnd: "#39206E", onWallet: "#FFFFFF", walletMuted: "#F1E7FF", qrInk: "#34303B",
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
  shadowOpacity: p === dark ? 0.35 : 0.06,
  shadowRadius: 14,
  shadowOffset: { width: 0, height: 4 },
  elevation: 2,
});

/**
 * Type scale. Headings carry negative tracking because at large sizes the
 * system font's default spacing reads loose and cheap.
 */
export const type = {
  display: { fontSize: 36, fontWeight: "800" as const, letterSpacing: -1.1 },
  title:   { fontSize: 24, fontWeight: "700" as const, letterSpacing: -0.6 },
  heading: { fontSize: 17, fontWeight: "700" as const, letterSpacing: -0.2 },
  body:    { fontSize: 16, fontWeight: "400" as const, letterSpacing: -0.1 },
  bodyMed: { fontSize: 16, fontWeight: "600" as const, letterSpacing: -0.1 },
  small:   { fontSize: 14, fontWeight: "400" as const },
  smallMed:{ fontSize: 14, fontWeight: "600" as const },
  micro:   { fontSize: 12, fontWeight: "600" as const, letterSpacing: 0.3 },
  /** Section labels. Uppercase at this size needs the extra tracking. */
  label:   { fontSize: 12, fontWeight: "700" as const, letterSpacing: 1.1 },
} as const;

/**
 * Avatar gradients, picked by name so a person looks the same everywhere in the
 * app without storing anything. Deep enough to hold white initials on a light
 * background, and deliberately clear of the brand pink so avatars never compete
 * with the one accent that means "act on this".
 */
const AVATAR_GRADIENTS: readonly (readonly [string, string])[] = [
  ["#79508D", "#533361"],
  ["#6259B4", "#443B89"],
  ["#247858", "#16543E"],
  ["#94601D", "#704611"],
  ["#356F9C", "#254F77"],
  ["#9D5139", "#763B29"],
  ["#7850B1", "#52347F"],
  ["#257778", "#195456"],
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
