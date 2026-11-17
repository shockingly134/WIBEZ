import { Alert, Platform } from "react-native";

/** React Native Alert has no web implementation. Keep confirmations usable on both. */
export function notify(title: string, message: string) {
  if (Platform.OS === "web") globalThis.alert(`${title}\n\n${message}`);
  else Alert.alert(title, message);
}
export function confirmAction(
  title: string, message: string, onConfirm: () => void | Promise<void>, label = "Confirm",
  /** `destructive: false` for a confirmation that is not a loss; `dismissLabel` names the way out ("Keep plan"). */
  options: { destructive?: boolean; dismissLabel?: string } = {},
) {
  const { destructive = true, dismissLabel = "Cancel" } = options;
  if (Platform.OS === "web") {
    if (globalThis.confirm(`${title}\n\n${message}`)) void onConfirm();
  } else Alert.alert(title, message, [
    { text: dismissLabel, style: "cancel" },
    { text: label, style: destructive ? "destructive" : "default", onPress: () => { void onConfirm(); } },
  ]);
}
