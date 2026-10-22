import { useEffect, useState } from "react";
import { Alert, Platform, Pressable, ScrollView, Share, Switch, Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { api , signOut } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { Button, Card, Loading, Screen } from "@/components/ui";
import { makeStyles, radius, space, type, useTheme, type ThemeMode } from "@/components/theme";
import { DevAccountSwitcher } from "@/components/dev-switcher";
import { notify } from "@/lib/dialog";

export default function SettingsScreen() {
  const { t, mode, scheme, setMode } = useTheme();
  const styles = useStylesSheet();
  const blocks = useApi(() => api.listBlocks());
  const proxy = useApi(() => api.payoutProxy.get(), []);

  const [payNow, setPayNow] = useState("");
  const [bankName, setBankName] = useState("");
  const [shared, setShared] = useState(false);
  const [savingProxy, setSavingProxy] = useState(false);
  const [payoutMessage, setPayoutMessage] = useState<string | null>(null);
  const [payoutError, setPayoutError] = useState<string | null>(null);

  useEffect(() => {
    if (!proxy.data) return;
    setPayNow(proxy.data.value);
    setBankName(proxy.data.display_name ?? "");
    setShared(proxy.data.shared_at !== null);
  }, [proxy.data]);

  async function savePayout() {
    setSavingProxy(true); setPayoutMessage(null); setPayoutError(null);
    try {
      await api.payoutProxy.set({
        kind: "mobile", value: payNow.trim(),
        display_name: bankName.trim() || undefined, shared,
      });
      await proxy.reload();
      setPayoutMessage(shared ? "PayNow details saved and shared with people you split with." : "PayNow details saved privately. Your personal QR is ready in Wallet.");
    } catch (e) {
      setPayoutError(e instanceof Error ? e.message : "Could not save your PayNow details.");
    } finally {
      setSavingProxy(false);
    }
  }

  /**
   * Hands over the whole export as a file (B21). On web that is a download; on
   * a phone it is the share sheet, where "Save to Files" or mail keeps it. The
   * share sheet carries the JSON as text: a real file attachment needs
   * expo-file-system and expo-sharing, which means a native rebuild.
   */
  async function exportData() {
    try {
      const data = await api.exportMyData();
      const json = JSON.stringify(data, null, 2);
      const name = `wibez-export-${new Date().toISOString().slice(0, 10)}.json`;
      if (Platform.OS === "web") {
        const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
        const link = document.createElement("a");
        link.href = url;
        link.download = name;
        link.click();
        URL.revokeObjectURL(url);
        return;
      }
      await Share.share({ title: name, message: json });
    } catch (e) {
      notify("Could not export", e instanceof Error ? e.message : "Try again");
    }
  }

  function confirmDelete() {
    Alert.alert(
      "Delete your account?",
      "Your profile and posts go. Records of activities you attended stay, because they " +
        "are part of other people's history too. This cannot be undone.",
      [
        { text: "Keep it", style: "cancel" },
        {
          text: "Delete", style: "destructive",
          onPress: async () => {
            try {
              await api.deleteMyAccount();
              Alert.alert("Account deleted", "Sorry to see you go.");
              router.replace("/(tabs)/groups");
            } catch (e) {
              Alert.alert("Could not delete", e instanceof Error ? e.message : "Try again");
            }
          },
        },
      ],
    );
  }

  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.heading}>Settings</Text>
        <Card style={{ gap: space.md }}>
          <Text style={styles.cardTitle}>Your assistant & reminders</Text>
          <Button label="Assistant, memory & main calendar" variant="secondary" onPress={() => router.push("/settings/assistant")} />
          <Button label="Notification settings & inbox" variant="secondary" onPress={() => router.push("/settings/notifications")} />
        </Card>

        {/* Deliberately separate from the number you sign in with. That one is
            never shown to anybody; this one is a payout instrument you enter on
            purpose and can withdraw at any time. */}
        {/* System first, because it is the default and the one that keeps
            working when the phone changes on its own at sunset. */}
        <Card style={{ gap: space.md }}>
          <Text style={styles.cardTitle}>Appearance</Text>
          <View style={styles.modeRow}>
            {([
              { id: "system", label: "System", icon: "phone-portrait-outline" },
              { id: "light",  label: "Light",  icon: "sunny-outline" },
              { id: "dark",   label: "Dark",   icon: "moon-outline" },
            ] as { id: ThemeMode; label: string; icon: keyof typeof Ionicons.glyphMap }[]).map((option) => {
              const active = mode === option.id;
              return (
                <Pressable
                  key={option.id}
                  accessibilityRole="radio" accessibilityLabel={`${option.label} appearance`} accessibilityState={{ checked: active }}
                  onPress={() => setMode(option.id)}
                  style={[styles.mode, active && styles.modeOn]}
                >
                  <Ionicons
                    name={option.icon} size={18}
                    color={active ? t.brand : t.muted}
                  />
                  <Text style={[styles.modeLabel, active && styles.modeLabelOn]}>
                    {option.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <Text style={styles.body}>
            {mode === "system"
              ? `Following your phone — currently ${scheme}.`
              : `Always ${mode}, whatever your phone is set to.`}
          </Text>
        </Card>

        <Card style={{ gap: space.md }}>
          <Text style={styles.cardTitle}>Account</Text>
          <Button label="Sign out" variant="secondary" onPress={async () => {
            await signOut();
            router.replace("/sign-in");
          }} />
        </Card>

        <Card style={{ gap: space.md }}>
          <Text style={styles.cardTitle}>Getting paid back</Text>
          <Text style={styles.body}>
            Add a PayNow number so people who owe you can pay you in one tap. We
            never touch this money — it goes straight from their bank to yours.
          </Text>
          <Text style={styles.switchLabel}>PayNow mobile number</Text>
          <TextInput accessibilityLabel="PayNow mobile number" style={styles.input} value={payNow} onChangeText={setPayNow}
                     placeholder="Mobile number" placeholderTextColor={t.dim}
                     keyboardType="phone-pad" />
          <Text style={styles.switchLabel}>Name shown by your bank (optional)</Text>
          <TextInput accessibilityLabel="PayNow bank display name" style={styles.input} value={bankName} onChangeText={setBankName}
                     placeholder="Name your bank shows (optional)" placeholderTextColor={t.dim} />
          <View style={styles.switchRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.switchLabel}>Share it with people you split with</Text>
              {/* Said plainly: the number is inside the QR in plaintext. There is
                  no version of this where they get the QR and not the number. */}
              <Text style={styles.switchHint}>
                They&apos;ll be able to see the number — it&apos;s part of the QR code.
              </Text>
            </View>
            <Switch value={shared} onValueChange={setShared} />
          </View>
          {payoutError && <Text accessibilityRole="alert" style={{ color: t.red }}>{payoutError}</Text>}
          {payoutMessage && <Text accessibilityLiveRegion="polite" style={{ color: t.green }}>{payoutMessage}</Text>}
          <Button label={savingProxy ? "Saving…" : "Save"} onPress={savePayout}
                  disabled={savingProxy || payNow.trim().length < 8} />
          {proxy.data ? (
            <Button label="Remove it" variant="secondary" onPress={async () => {
              await api.payoutProxy.remove();
              setPayNow(""); setBankName(""); setShared(false);
              await proxy.reload();
            }} />
          ) : null}
        </Card>

        <Card style={{ gap: space.md }}>
          <Text style={styles.cardTitle}>Blocked people</Text>
          {blocks.loading ? (
            <Loading />
          ) : (blocks.data ?? []).length === 0 ? (
            <Text style={styles.body}>Nobody. Blocking hides you from each other, both ways.</Text>
          ) : (
            (blocks.data ?? []).map((b) => (
              <View key={b.user_id} style={styles.row}>
                <Text style={styles.rowText}>{b.display_name}</Text>
                <Button
                  label="Unblock" variant="ghost"
                  onPress={async () => {
                    await api.unblock(b.user_id);
                    await blocks.reload();
                  }}
                />
              </View>
            ))
          )}
        </Card>

        <Card style={{ gap: space.md }}>
          <Text style={styles.cardTitle}>Your data</Text>
          <Text style={styles.body}>
            Everything we hold about you, in one file. No catch.
          </Text>
          <Button label="Export my data" variant="secondary" onPress={exportData} />
        </Card>

        <DevAccountSwitcher />

        <Card style={{ gap: space.md }}>
          <Text style={styles.cardTitle}>Delete account</Text>
          <Text style={styles.body}>
            Your profile and posts go. Attendance records stay — other people&apos;s meters
            are built partly from them, and quietly rewriting someone else&apos;s history
            is not ours to do.
          </Text>
          <Button label="Delete my account" variant="danger" onPress={confirmDelete} />
        </Card>

        <Text style={styles.legal}>
          WIBEZ · Singapore. Everything here is on Singapore time.
        </Text>
      </ScrollView>
    </Screen>
  );
}

const useStylesSheet = makeStyles((t) => ({
  modeRow:     { flexDirection: "row", gap: space.xs },
  mode:        { flex: 1, alignItems: "center", gap: 6, paddingVertical: space.md,
                 borderRadius: radius.md, borderWidth: 1, borderColor: t.border },
  modeOn:      { borderColor: t.brand, backgroundColor: t.brandSoft },
  modeLabel:   { ...type.smallMed, color: t.muted },
  modeLabelOn: { color: t.brandText },
  input:       { backgroundColor: t.surfaceAlt, borderRadius: radius.sm,
                 padding: space.md, color: t.text, ...type.body },
  switchRow:   { flexDirection: "row", alignItems: "center", gap: space.sm },
  switchLabel: { ...type.body, color: t.text },
  switchHint:  { ...type.micro, color: t.muted, marginTop: 2 },
  content: { padding: 24, gap: 24, maxWidth: 800, width: "100%", alignSelf: "center", paddingBottom: 48 },
  heading: { ...type.display, color: t.text },
  cardTitle: { ...type.heading, color: t.text },
  body: { ...type.small, color: t.muted, lineHeight: 20 },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  rowText: { ...type.small, color: t.text },
  legal: { ...type.micro, color: t.dim, letterSpacing: 0, textAlign: "center", marginTop: space.lg },
}));
