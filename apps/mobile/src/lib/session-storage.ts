import AsyncStorage from "@react-native-async-storage/async-storage";
const key = "wibez.session_token";
export const readStoredSession = () => AsyncStorage.getItem(key);
export const writeStoredSession = (token: string) => AsyncStorage.setItem(key, token);
export const clearStoredSession = () => AsyncStorage.removeItem(key);
