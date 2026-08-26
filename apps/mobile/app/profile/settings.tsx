import { Alert, ScrollView, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { Button, Card, Loading, Screen } from "@/components/ui";
import { space, t } from "@/components/theme";
import { DevAccountSwitcher } from "@/components/dev-switcher";

export default function SettingsScreen() {
  const blocks = useApi(() => api.listBlocks());

  async function exportData() {
    try {
      const data = await api.exportMyData();
      Alert.alert(
        "Your data",
        `${Object.keys(data).length} sections ready. Emailing the file lands with the mail ` +
          `provider in Sprint 6; for now it is fetched and ready to hand over.`,
      );
    } catch (e) {
      Alert.alert("Could not export", e instanceof Error ? e.message : "Try again");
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
          <Button label="Delete my account" variant="ghost" onPress={confirmDelete} />
        </Card>

        <Text style={styles.legal}>
          WIBEZ · 18+ · Singapore. Everything here is on Singapore time.
        </Text>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.lg, gap: space.lg },
  heading: { color: t.text, fontSize: 24, fontWeight: "700" },
  cardTitle: { color: t.text, fontSize: 15, fontWeight: "600" },
  body: { color: t.muted, fontSize: 14, lineHeight: 20 },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  rowText: { color: t.text, fontSize: 14 },
  legal: { color: t.dim, fontSize: 12, textAlign: "center", marginTop: space.lg },
});
