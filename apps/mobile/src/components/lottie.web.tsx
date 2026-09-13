import { useEffect, useRef } from "react";
import { View } from "react-native";
import LottieWeb, { type LottieRefCurrentProps } from "lottie-react";
import type { LottieProps } from "./lottie";

/**
 * Browser twin of `lottie.tsx`.
 *
 * `lottie-react-native` has no web renderer, and the Expo web build is the only
 * place these can be looked at on this machine, so the web target gets
 * `lottie-react` behind the same props. Screens import `@/components/lottie`
 * and Metro resolves the right file.
 */
export function Lottie({ source, size = 120, loop = false, playKey, style }: LottieProps) {
  const ref = useRef<LottieRefCurrentProps>(null);

  useEffect(() => {
    if (playKey === undefined) return;
    ref.current?.stop();
    ref.current?.play();
  }, [playKey]);

  return (
    <View style={[{ width: size, height: size }, style]}>
      <LottieWeb
        lottieRef={ref}
        animationData={source as object}
        autoplay
        loop={loop}
        style={{ width: size, height: size }}
      />
    </View>
  );
}
