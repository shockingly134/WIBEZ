import { Redirect, useLocalSearchParams } from "expo-router";
export default function WalletHistoryScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  return <Redirect href={id ? `/expenses/${id}?history=true` as never : "/(tabs)/wallet"} />;
}
