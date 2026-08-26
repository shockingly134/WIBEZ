import { FlatList, StyleSheet, Text, View } from "react-native";
import { useLocalSearchParams } from "expo-router";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { Avatar, ErrorNotice, Loading, Pill, Screen } from "@/components/ui";
import { space, t } from "@/components/theme";

/** The meter is shown because it is a ranking input, not a secret score. */
function meterTone(score: number): "good" | "warn" | "bad" | "neutral" {
  if (score >= 85) return "good";
  if (score >= 60) return "neutral";
  if (score >= 40) return "warn";
  return "bad";
}

export default function MembersScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data, error, loading, reload } = useApi(() => api.listMembers(id!), [id]);

  if (loading && !data) return <Screen><Loading /></Screen>;
  if (error) return <Screen><ErrorNotice message={error} onRetry={reload} /></Screen>;

  return (
    <Screen>
      <FlatList
        data={data ?? []}
        keyExtractor={(m) => m.user_id}
        contentContainerStyle={{ padding: space.lg }}
        ItemSeparatorComponent={() => <View style={styles.sep} />}
        renderItem={({ item }) => (
          <View style={styles.row}>
            <Avatar name={item.display_name} />
            <View style={{ flex: 1 }}>
              <Text style={styles.name}>{item.display_name}</Text>
              {item.role !== "member" && <Text style={styles.role}>{item.role}</Text>}
            </View>
            <Pill label={`Wibez ${item.wibez_score}`} tone={meterTone(item.wibez_score)} />
          </View>
        )}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: space.md },
  sep: { height: 1, backgroundColor: t.border },
  name: { color: t.text, fontSize: 15 },
  role: { color: t.dim, fontSize: 12, marginTop: 2, textTransform: "capitalize" },
});
