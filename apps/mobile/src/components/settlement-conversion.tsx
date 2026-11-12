import { Text, View } from "react-native";
import { formatForeignMinor, settlementRateLabel, type SettlementForeignPayment } from "@wibez/core";
import { money } from "@/lib/format";
import { useTheme } from "./theme";

export function SettlementConversion({ payment, sgdCents }: { payment: SettlementForeignPayment; sgdCents: number }) {
  const { t } = useTheme();
  return <View style={{ gap: 4 }}>
    <Text style={{ color: t.text, fontSize: 14, lineHeight: 21, fontWeight: "600" }}>{formatForeignMinor(payment.amount_minor, payment.currency, payment.minor_digits)} · {money(sgdCents)} recorded</Text>
    <Text style={{ color: t.muted, fontSize: 13, lineHeight: 20 }}>{settlementRateLabel(payment)}</Text>
    <Text style={{ color: t.muted, fontSize: 12, lineHeight: 18 }}>{payment.source} · Published {payment.rate_date}</Text>
    <Text style={{ color: t.muted, fontSize: 12, lineHeight: 18 }}>Payment date {payment.payment_date} · Rate locked when recorded</Text>
  </View>;
}
