import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Crypto from "expo-crypto";
import { ApiClientError } from "@wibez/core";
import { currentDevUser, currentSessionToken } from "./session";

/** Cache only composer context, scoped to the active credential. Authentication
 * failures never fall back to it. Money writes always go through the API. */
export async function walletCached<T>(resource: string, fetcher: () => Promise<T>): Promise<T> {
  const credential = currentSessionToken() ?? currentDevUser();
  if (!credential) return fetcher();
  const scope = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, credential);
  const key = `wibez.wallet.context.${scope}.${resource}`;
  try {
    const result = await fetcher();
    await AsyncStorage.setItem(key, JSON.stringify({ saved_at: Date.now(), data: result })).catch(() => undefined);
    return result;
  } catch (error) {
    if (error instanceof ApiClientError) throw error;
    const cached = await AsyncStorage.getItem(key).catch(() => null);
    if (cached) {
      try { const value = JSON.parse(cached) as { saved_at: number; data: T }; if (Date.now() - value.saved_at < 30 * 86400_000) return value.data; } catch { /* Malformed cache is not trusted as context. */ }
    }
    throw error;
  }
}
