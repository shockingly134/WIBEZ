import { StyleSheet, View } from "react-native";
import { useTheme } from "./theme";

/** The shared floor: one flat warm neutral, no washes or gradients. */
export function ElectricBackground() {
  const { t } = useTheme();
  return (
    <View
      pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={[StyleSheet.absoluteFill, { backgroundColor: t.bg }]}
    />
  );
}
