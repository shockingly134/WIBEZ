import { useMemo, useRef, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import QRCode from "react-native-qrcode-svg";
import { notify } from "@/lib/dialog";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { money } from "@/lib/format";
import { Button, Card, Loading, Screen, SectionLabel } from "@/components/ui";
import { makeStyles, radius, space, type, useTheme } from "@/components/theme";

/**
 * Paying somebody back.
 *
 * WIBEZ is not in this transaction. The QR goes to their bank account, the
 * money moves bank to bank, and nothing here ever learns whether it arrived —
 * which is why the button says "I've sent it" and only they can confirm it.
 *
 * Their bank display name sits above the QR on purpose: it is the one thing the
 * payer can check against their own banking app before the money is gone.
 */
export default function SettleScreen() {
  const { t } = useTheme();
  const styles = useStylesSheet();
  const { groupId, userId, amount } = useLocalSearchParams<{
    groupId: string; userId: string; amount?: string;
  }>();
  const amountCents = Number(amount ?? 0);

  const qr = useApi(
    () => api.money.peerPaynow(groupId!, userId!, amountCents),
    [groupId, userId, amountCents],
  );
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  // A short non-secret intent ID survives failed requests and repeated taps.
  const intentKey = useMemo(() => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`, [groupId, userId, amountCents]);
  const sending = useRef(false);
  const intentMethod = useRef<"paynow" | "cash" | "other" | null>(null);

  async function markSent(method: "paynow" | "cash" | "other") {
    if (sending.current || sent) return;
    sending.current = true;
    intentMethod.current ??= method;
    setBusy(true);
    try {
      await api.money.settle(groupId!, {
        to_user_id: userId!, amount_cents: amountCents, method: intentMethod.current,
        // One key per attempt at this screen: two taps are one settlement.
        idempotency_key: intentKey,
      });
      setSent(true);
    } catch (e) {
      notify("Couldn't record that", e instanceof Error ? e.message : "Try again");
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  if (sent) {
    return (
      <Screen>
        <View style={styles.done}>
          <View style={styles.tick}>
            <Ionicons name="paper-plane" size={30} color={t.onBrand} />
          </View>
          <Text style={styles.heading}>Marked as sent</Text>
          <Text style={styles.sub}>
            They&apos;ll see it straight away and can confirm it landed. We never see
            this money, so only they can say it arrived.
          </Text>
          <Button label="Back to the money" variant="secondary"
                  onPress={() => router.replace(`/groups/${groupId}/money`)} />
        </View>
      </Screen>
    );
  }

  if (qr.loading) return <Screen><Loading /></Screen>;

  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.amount}>{money(amountCents)}</Text>

        {qr.data ? (
          <>
            <Text style={styles.payee}>to {qr.data.payee_display_name}</Text>
            {/* White quiet zone: a scanner needs the margin, and the app's own
                background is not guaranteed to be light. */}
            <View style={styles.qrWrap}>
              <QRCode value={qr.data.qr_payload} size={216} />
            </View>
            <Text style={styles.reference}>{qr.data.reference}</Text>
            <Text style={styles.note}>
              Scan this with your banking app. Check the name it shows matches
              before you send — the money goes straight to them, not through us.
            </Text>
          </>
        ) : (
          /* No shared PayNow number is not a failure — it is just a different
             way to settle. Saying so beats an error the group cannot act on. */
          <Card tone="amber" style={styles.fallback}>
            <Text style={styles.fallbackTitle}>No PayNow number</Text>
            <Text style={styles.fallbackBody}>
              {qr.error ?? "They haven't shared one."} Settle it between yourselves
              however you like, then mark it below.
            </Text>
          </Card>
        )}

        <SectionLabel>Once you&apos;ve paid</SectionLabel>
        <Button label={busy ? "Recording…" : "I've sent it"}
                onPress={() => markSent("paynow")} disabled={busy || amountCents <= 0} />
        <Button label="Paid in cash" variant="secondary"
                onPress={() => markSent("cash")} disabled={busy || amountCents <= 0} />
      </ScrollView>
    </Screen>
  );
}

const useStylesSheet = makeStyles((t) => ({
  content:       { padding: space.lg, gap: space.sm, alignItems: "center",
                   paddingBottom: space.xxl },
  amount:        { ...type.display, color: t.text, paddingTop: space.lg },
  payee:         { ...type.body, color: t.muted, marginBottom: space.md },
  qrWrap:        { backgroundColor: "#FFFFFF", padding: space.lg, borderRadius: radius.lg },
  reference:     { ...type.smallMed, color: t.muted, letterSpacing: 1,
                   paddingVertical: space.md },
  note:          { ...type.small, color: t.muted, textAlign: "center",
                   lineHeight: 19, paddingHorizontal: space.md, paddingBottom: space.md },
  fallback:      { gap: space.xs, width: "100%" },
  fallbackTitle: { ...type.bodyMed, color: t.text },
  fallbackBody:  { ...type.small, color: t.muted, lineHeight: 19 },
  done:          { flex: 1, alignItems: "center", justifyContent: "center",
                   gap: space.md, padding: space.xl },
  tick:          { width: 64, height: 64, borderRadius: 32, backgroundColor: t.brand,
                   alignItems: "center", justifyContent: "center" },
  heading:       { ...type.title, color: t.text },
  sub:           { ...type.body, color: t.muted, textAlign: "center", lineHeight: 22 },
}));
