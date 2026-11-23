import { Linking, Text, View } from "react-native";
import { Touchable } from "./ui";
import { useTheme } from "./theme";
export function LocationPicker({ address }: { address: string; onAddress: (v: string) => void }) {
  const { t } = useTheme();
  return <View style={{ gap: 8 }}><Touchable accessibilityLabel="Look up a Singapore location in Google Maps" onPress={() => void Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address || "Singapore")}`)} style={{ padding: 16, backgroundColor: t.violetSoft, borderRadius: 16 }}><Text style={{ color: t.violet, fontWeight: "600" }}>Look up a location in Google Maps</Text></Touchable><Text style={{ color: t.muted, lineHeight: 20 }}>Choose your district below. You can copy an address from Maps into the address field.</Text></View>;
}
