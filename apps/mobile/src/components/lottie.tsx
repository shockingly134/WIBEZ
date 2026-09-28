import { useEffect, useRef } from "react";
import { View, type ViewStyle } from "react-native";
import LottieView from "lottie-react-native";

export type LottieProps = {
  source: unknown;
  /** Square edge in points. These scenes are authored square. */
  size?: number;
  loop?: boolean;
  /** Restarts whenever this changes — for replaying a one-shot on an event. */
  playKey?: string | number;
  style?: ViewStyle;
};

/**
 * Native Lottie. `lottie.web.tsx` is the browser twin — Metro picks the right
 * one per platform, so screens import `@/components/lottie` and never branch.
 */
export function Lottie({ source, size = 120, loop = false, playKey, style }: LottieProps) {
  const ref = useRef<LottieView>(null);

  useEffect(() => {
    if (playKey === undefined) return;
    ref.current?.reset();
    ref.current?.play();
  }, [playKey]);

  return (
    <View style={[{ width: size, height: size }, style]}>
      <LottieView
        ref={ref}
        source={source as never}
        autoPlay
        loop={loop}
        style={{ width: size, height: size }}
      />
    </View>
  );
}
