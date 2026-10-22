import { Stack } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { useTheme } from "@/components/theme";
import { useReducedMotion } from "@/lib/motion";
export default function WalletToolsLayout() {
  const { t } = useTheme(), reduced = useReducedMotion();
  return <SafeAreaView edges={["top", "bottom", "left", "right"]} style={{ flex: 1, backgroundColor: t.bg }}>
    <Stack screenOptions={{ headerShown: false, animation: reduced ? "none" : "slide_from_right", contentStyle: { backgroundColor: t.bg } }} />
  </SafeAreaView>;
}
