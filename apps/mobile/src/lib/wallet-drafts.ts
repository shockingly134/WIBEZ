import AsyncStorage from "@react-native-async-storage/async-storage";
import { WalletExpenseSchema, type WalletExpenseInput } from "@wibez/core";
export type OfflineWalletDraft = { id: string; label: string; expense: WalletExpenseInput; updated_at: string };
const key = (userId: string) => `wibez.wallet.drafts.${userId}`;
/** Account-scoped, expiring, explicit-review drafts. Never automatic ledger sync. */
export async function readWalletDrafts(userId: string): Promise<OfflineWalletDraft[]> {
  const raw = await AsyncStorage.getItem(key(userId));
  if (!raw) return [];
  try {
    const values = JSON.parse(raw) as OfflineWalletDraft[];
    return Array.isArray(values) ? values.filter((value) => typeof value.id === "string" && typeof value.label === "string" && Date.now() - new Date(value.updated_at).getTime() < 30 * 86400_000 && WalletExpenseSchema.safeParse(value.expense).success).slice(0, 30) : [];
  } catch { return []; }
}
export async function saveWalletDraft(userId: string, draft: OfflineWalletDraft) {
  WalletExpenseSchema.parse(draft.expense);
  const values = await readWalletDrafts(userId);
  await AsyncStorage.setItem(key(userId), JSON.stringify([draft, ...values.filter((value) => value.id !== draft.id)].slice(0, 30)));
}
export async function removeWalletDraft(userId: string, id: string) {
  const values = await readWalletDrafts(userId);
  await AsyncStorage.setItem(key(userId), JSON.stringify(values.filter((value) => value.id !== id)));
}
