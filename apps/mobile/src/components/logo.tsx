import { Image, type ImageStyle, type StyleProp } from "react-native";
import { logoDarkAnimation, logoLightAnimation } from "@/animations";
import { Lottie } from "./lottie";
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

const SCENES = {
  light: logoLightAnimation,
  dark:  logoDarkAnimation,
} as const;

/**
 * The mark, animated.
 *
 * Plays once. The W rises and settles, the drop shadow slides out from behind
 * it, and the loop fades up last — the eye reads the letter, then its depth,
 * then the thing that completes it.
 *
 * One place only: the first screen of the session. A logo that replays every
 * time a screen mounts stops being an arrival and becomes a tic.
 */
export function LogoAnimation({
  size = 96, playKey, style,
}: { size?: number; playKey?: string | number; style?: StyleProp<ImageStyle> }) {
  const { scheme } = useTheme();
  return (
    <Lottie
      source={SCENES[scheme]}
      size={size}
      playKey={playKey ?? scheme}
      style={style as never}
    />
  );
}
