import { useState } from "react";
import { Alert, ScrollView, Switch, Text, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { Button, Card, ErrorNotice, Loading, Screen } from "@/components/ui";
import { makeStyles, space, type, useTheme } from "@/components/theme";

export default function GroupSettingsScreen() {
  const { t } = useTheme();
  const styles = useStylesSheet();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data, error, loading, reload } = useApi(() => api.getGroup(id!), [id]);
  const [busy, setBusy] = useState(false);

  if (loading && !data) return <Screen><Loading /></Screen>;
  if (error) return <Screen><ErrorNotice message={error} onRetry={reload} /></Screen>;

  const g = data!;
  const canAdmin = g.my_role === "owner" || g.my_role === "admin";

  async function toggleHost(on: boolean) {
    setBusy(true);
    try {
      await api.updateGroup(id!, { host_enabled: on });
      await reload();
    } catch (e) {
      Alert.alert("Could not change that", e instanceof Error ? e.message : "Try again");
    } finally {
      setBusy(false);
    }
  }

  function confirmLeave() {
    Alert.alert("Leave this group?", "You will stop getting anything from it.", [
      { text: "Stay", style: "cancel" },
      {
        text: "Leave", style: "destructive",
        onPress: async () => {
          try {
            await api.leaveGroup(id!);
            router.replace("/(tabs)/groups");
          } catch (e) {
            Alert.alert("Could not leave", e instanceof Error ? e.message : "Try again");
          }
        },
      },
    ]);
  }

  function confirmArchive() {
    Alert.alert("Archive this group?", "It disappears for everyone. This cannot be undone.", [
      { text: "Keep it", style: "cancel" },
      {
        text: "Archive", style: "destructive",
        onPress: async () => {
          try {
            await api.archiveGroup(id!);
            router.replace("/(tabs)/groups");
          } catch (e) {
            Alert.alert("Could not archive", e instanceof Error ? e.message : "Try again");
          }
        },
      },
    ]);
  }

  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.heading}>{g.name}</Text>

        <Card style={{ gap: space.md }}>
          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <Text style={styles.label}>The group host</Text>
              <Text style={styles.hint}>
                Reads the chat, turns a plan into a request, and tells you where it stands.
                It never books anything on its own.
              </Text>
            </View>
            <Switch
              value={g.host_enabled} onValueChange={toggleHost}
              disabled={!canAdmin || busy}
              trackColor={{ true: t.brand, false: t.surfaceAlt }} thumbColor={t.surface}
            />
          </View>
        </Card>

        <View style={{ gap: space.sm }}>
          <Button label="Members" variant="secondary"
                  onPress={() => router.push(`/groups/${id}/members`)} />
          <Button label="Leave group" variant="danger" onPress={confirmLeave} />
          {g.my_role === "owner" && (
            <Button label="Archive group" variant="danger" onPress={confirmArchive} />
          )}
        </View>
      </ScrollView>
    </Screen>
  );
}

const useStylesSheet = makeStyles((t) => ({
  content: { padding: space.lg, gap: space.lg },
  heading: { ...type.display, color: t.text },
  row: { flexDirection: "row", alignItems: "flex-start", gap: space.md },
  label: { ...type.bodyMed, color: t.text },
  hint: { ...type.small, color: t.dim, marginTop: 5, lineHeight: 19 },
}));
