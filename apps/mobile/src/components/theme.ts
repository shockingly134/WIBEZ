/**
 * Screen-level tokens. `packages/ui` holds the shared primitives; this is the
 * mobile app's local shorthand so every screen does not re-declare the palette.
 */
export const t = {
  bg:        "#000000",
  surface:   "#111113",
  border:    "#1F1F23",
  text:      "#FFFFFF",
  muted:     "#8A8A93",
  dim:       "#5A5A63",
  brand:     "#FF4D6D",
  brandDark: "#C9184A",
  amber:     "#FFB703",
  green:     "#34D399",
  red:       "#F87171",
} as const;

export const radius = { sm: 8, md: 12, lg: 16, xl: 20 } as const;
export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
