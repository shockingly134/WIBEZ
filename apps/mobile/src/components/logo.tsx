import { Image, type ImageStyle, type StyleProp } from "react-native";
import { useTheme } from "./theme";

/**
 * The mark.
 *
 * Two files rather than one tinted image: the logo is two colours, and the one
 * that has to change between palettes is the drop shadow and the loop, not the
 * orange. A single-colour tint would flatten it.
 *
 * On light the shadow and loop are ink; on dark they are cream, so the depth
 * survives instead of disappearing into the background.
 */
const MARKS = {
  light: require("../../assets/brand/logo-light.png"),
  dark:  require("../../assets/brand/logo-dark.png"),
} as const;

export function Logo({ size = 32, style }: { size?: number; style?: StyleProp<ImageStyle> }) {
  const { scheme } = useTheme();
  return (
    <Image
      source={MARKS[scheme]}
      style={[{ width: size, height: size }, style]}
      resizeMode="contain"
      accessibilityRole="image"
      accessibilityLabel="WIBEZ"
    />
  );
}
