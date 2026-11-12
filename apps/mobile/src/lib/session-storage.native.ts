import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";
const key = "wibez.session_token";
const options = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };
export async function readStoredSession() {
  const encrypted = await SecureStore.getItemAsync(key, options);
  if (encrypted) { await AsyncStorage.removeItem(key); return encrypted; }
  // One-time migration from earlier beta builds, only after the secure write succeeds.
  const legacy = await AsyncStorage.getItem(key);
  if (legacy) { await writeStoredSession(legacy); await AsyncStorage.removeItem(key); }
  return legacy;
}
export const writeStoredSession = (token: string) => SecureStore.setItemAsync(key, token, options);
export async function clearStoredSession() {
  await SecureStore.deleteItemAsync(key, options);
  await AsyncStorage.removeItem(key);
}
