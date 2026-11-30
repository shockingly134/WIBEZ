import type { StyleProp, ViewStyle } from "react-native";
import Svg, { Path } from "react-native-svg";
import { useTheme } from "./theme";

/**
 * The mark: a flat W in one solid colour. No gloss, no loop, no sparkle.
 * Drawn as a single stroked path so it stays crisp at tab-bar and sign-in sizes.
 */
export function WMark({ size = 32, color, style, label }: {
  size?: number; color?: string; style?: StyleProp<ViewStyle>; label?: string;
}) {
  const { t } = useTheme();
  return (
    <Svg
      width={size} height={size} viewBox="0 0 32 32" style={style}
      accessible={!!label} accessibilityRole={label ? "image" : undefined} accessibilityLabel={label}
    >
      <Path
        d="M4 8 L10 24 L16 12 L22 24 L28 8"
        fill="none" stroke={color ?? t.brand} strokeWidth={4} strokeLinecap="round" strokeLinejoin="round"
      />
    </Svg>
  );
}

export function Logo({ size = 32, style }: { size?: number; style?: StyleProp<ViewStyle> }) {
  return <WMark size={size} style={style} label="WIBEZ" />;
}

/** Kept for the sign-in screen: the same flat mark, static. */
export function LogoAnimation({ size = 96, style }: {
  size?: number; playKey?: string | number; style?: StyleProp<ViewStyle>;
}) {
  return <WMark size={size} style={style} label="WIBEZ" />;
}
