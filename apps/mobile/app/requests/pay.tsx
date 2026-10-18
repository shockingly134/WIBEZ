import { useState } from "react";
import { RefreshControl, ScrollView, Text, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import QRCode from "react-native-qrcode-svg";
import { notify } from "@/lib/dialog";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { money, sgDate } from "@/lib/format";
import { Button, Card, ErrorNotice, Loading, Pill, Screen, SectionLabel } from "@/components/ui";
import { makeStyles, radius, space, type, useTheme } from "@/components/theme";

/**
 * Paying by PayNow.
 *
 * The QR is real: a bank app scans it and sends the exact amount to the right
 * account with a reference we can find. What is deliberately not claimed is
 * that scanning it means paid — PayNow is a push transfer and nothing tells
 * this app the money landed, so the screen says "we'll confirm it" rather than
 * showing a tick it has not earned.
 */
export default function PayScreen() {
  const { t } = useTheme();
  const styles = useStylesSheet();
  const { id } = useLocalSearchParams<{ id: string }>();
  const paynow = useApi(() => api.paynow(id!), [id]);
  const payments = useApi(() => api.paymentsFor(id!), [id]);
  // Money arriving is not a booking. The request is the only thing that knows
  // whether one exists, so the screen asks it rather than inferring.
  const plan = useApi(() => api.getRequest(id!), [id]);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  async function refresh() {
    setRefreshing(true);
    try { await Promise.all([paynow.reload(), payments.reload(), plan.reload()]); }
    finally { setRefreshing(false); }
  }

  if (paynow.loading && !paynow.data) return <Screen><Loading /></Screen>;
  if (paynow.error) {
    return <Screen><ErrorNotice message={paynow.error} onRetry={paynow.reload} /></Screen>;
  }

  const d = paynow.data!;
  const confirmed = (payments.data ?? []).some((p) => p.status === "captured");
  const booked = plan.data?.status === "booked";
  const claimed = (payments.data ?? []).some((p) => p.status === "authorized");

  async function markPaid() {
    setBusy(true);
    try {
      await api.markPaid(id!);
      await payments.reload();
    } catch (e) {
      notify("Couldn't record that", e instanceof Error ? e.message : "Try again");
    } finally {
      setBusy(false);
    }
  }

  if (confirmed) {
    return (
      <Screen>
        <View style={styles.done}>
          <View style={styles.tick}>
            <Ionicons name="checkmark" size={34} color={t.onBrand} />
          </View>
          <Text style={styles.heading}>Paid</Text>
          {/* Only the booking itself can say the booking is happening.
              A captured payment means the money arrived and nothing more —
              the request can still be declined after this — so until the
              status is actually `booked`, the screen says what it knows.
              CLAUDE.md rule 7: never promise a booking before there is one. */}
          <Text style={styles.sub}>
            {booked
              ? "We’ve matched it against the account, and the booking is confirmed."
              : "We’ve matched it against the account. We’ll confirm the booking here as soon as the venue does."}
          </Text>
          <Button label="Back to the plan" variant="secondary"
                  onPress={() => router.replace(`/requests/${id}`)} />
        </View>
      </Screen>
    );
  }

  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />}>
        <Button label={refreshing ? "Refreshing…" : "Refresh payment status"} variant="secondary" disabled={refreshing} onPress={() => void refresh()} />
        {(payments.error || plan.error) && <ErrorNotice message={payments.error ?? plan.error!} onRetry={() => void refresh()} />}
        <View style={styles.amountBlock}>
          <Text style={styles.amount}>{money(d.amount_cents)}</Text>
          <Text style={styles.sub}>{money(d.per_head_cents)} each · one person pays</Text>
        </View>

        <Card style={styles.qrCard}>
          <View style={styles.qrFrame}>
            {/* White quiet zone regardless of theme — scanners need the contrast. */}
            <QRCode value={d.qr_payload} size={216} backgroundColor="#FFFFFF" color="#000000" />
          </View>
          <Text style={styles.payee}>{d.payee}</Text>
          <View style={styles.refRow}>
            <Text style={styles.refLabel}>Reference</Text>
            <Text style={styles.ref}>{d.reference}</Text>
          </View>
          <Text style={styles.hint}>
            Scan it in your bank app. The amount and the reference are already filled in —
            leave them as they are or we won&apos;t find it.
          </Text>
        </Card>

        <View style={{ gap: space.sm }}>
          <SectionLabel>Where this stands</SectionLabel>
          <Card style={{ gap: space.sm }}>
            <View style={styles.step}>
              <Ionicons name="checkmark-circle" size={18} color={t.green} />
              <Text style={styles.stepText}>Quote accepted</Text>
            </View>
            <View style={styles.step}>
              <Ionicons
                name={claimed ? "checkmark-circle" : "ellipse-outline"}
                size={18} color={claimed ? t.green : t.dim}
              />
              <Text style={styles.stepText}>You&apos;ve sent it</Text>
            </View>
            <View style={styles.step}>
              <Ionicons name="ellipse-outline" size={18} color={t.dim} />
              <View style={{ flex: 1 }}>
                <Text style={styles.stepText}>We confirm it against the account</Text>
                <Text style={styles.stepHint}>
                  PayNow goes bank to bank, so this part is a person checking rather
                  than something automatic. Usually within a day.
                </Text>
              </View>
            </View>
          </Card>
        </View>

        {claimed ? (
          <View style={styles.claimed}>
            <Pill label="Waiting on us" tone="warn" />
            <Text style={styles.hint}>
              Thanks — we&apos;ll confirm it and book it in. Nothing else for you to do.
            </Text>
          </View>
        ) : (
          <Button
            label={busy ? "Noting it…" : "I've sent it"}
            onPress={markPaid}
            disabled={busy}
          />
        )}

        <Text style={styles.fine}>
          The QR holds until {sgDate(d.expires_at)}. After that the slot goes and we
          generate a new one.
        </Text>
      </ScrollView>
    </Screen>
  );
}

const useStylesSheet = makeStyles((t) => ({
  content: { padding: space.lg, gap: space.lg, paddingBottom: space.xxl },
  done: { flex: 1, alignItems: "center", justifyContent: "center", gap: space.md,
          padding: space.xl },
  tick: { width: 72, height: 72, borderRadius: 36, backgroundColor: t.green,
          alignItems: "center", justifyContent: "center" },

  amountBlock: { alignItems: "center", gap: 4 },
  amount: { fontSize: 44, fontWeight: "800", color: t.text, letterSpacing: -1.4 },
  heading: { ...type.display, color: t.text },
  sub: { ...type.small, color: t.muted, textAlign: "center", lineHeight: 20 },

  qrCard: { alignItems: "center", gap: space.md },
  qrFrame: { backgroundColor: "#FFFFFF", padding: space.md, borderRadius: radius.md },
  payee: { ...type.bodyMed, color: t.text },
  refRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
  refLabel: { ...type.micro, color: t.dim, letterSpacing: 0 },
  ref: { ...type.smallMed, color: t.text, fontVariant: ["tabular-nums"] },
  hint: { ...type.micro, color: t.dim, letterSpacing: 0, lineHeight: 16, textAlign: "center" },

  step: { flexDirection: "row", alignItems: "flex-start", gap: space.md },
  stepText: { ...type.small, color: t.text },
  stepHint: { ...type.micro, color: t.dim, letterSpacing: 0, lineHeight: 16, marginTop: 3 },

  claimed: { alignItems: "center", gap: space.sm },
  fine: { ...type.micro, color: t.dim, letterSpacing: 0, textAlign: "center", lineHeight: 16 },
}));
