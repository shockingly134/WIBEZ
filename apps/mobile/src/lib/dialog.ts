import { Alert, Platform } from "react-native";

/** React Native Alert has no web implementation. Keep confirmations usable on both. */
export function notify(title: string, message: string) {
  if (Platform.OS === "web") globalThis.alert(`${title}\n\n${message}`);
  else Alert.alert(title, message);
}
export function confirmAction(title: string, message: string, onConfirm: () => void | Promise<void>, label = "Confirm") {
  if (Platform.OS === "web") {
    if (globalThis.confirm(`${title}\n\n${message}`)) void onConfirm();
  } else Alert.alert(title, message, [
    { text: "Cancel", style: "cancel" },
    { text: label, style: "destructive", onPress: () => { void onConfirm(); } },
  ]);
}
