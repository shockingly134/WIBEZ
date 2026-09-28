import { FlatList, Text, View } from "react-native";
import { useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { sgDate } from "@/lib/format";
import { Avatar, ErrorNotice, FadeIn, ListSkeleton, Pill, Screen } from "@/components/ui";
import { makeStyles, space, type, useTheme } from "@/components/theme";

/** The meter is shown because it is a ranking input, not a secret score. */
function meterTone(score: number): "good" | "warn" | "bad" | "neutral" {
  if (score >= 85) return "good";
  if (score >= 60) return "neutral";
  if (score >= 40) return "warn";
  return "bad";
}

export default function MembersScreen() {
  const { t } = useTheme();
  const styles = useStylesSheet();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data, error, loading, reload } = useApi(() => api.listMembers(id!), [id]);

  if (loading && !data) return <Screen><ListSkeleton rows={4} /></Screen>;
  if (error) return <Screen><ErrorNotice message={error} onRetry={reload} /></Screen>;

  return (
    <Screen>
      <FlatList
        data={data ?? []}
        keyExtractor={(m) => m.user_id}
        contentContainerStyle={{ padding: space.lg, gap: space.sm }}
        renderItem={({ item, index }) => (
          <FadeIn delay={Math.min(index, 8) * 35}>
            <View style={styles.row}>
              <Avatar name={item.display_name} url={item.avatar_url} size={44} />
              <View style={{ flex: 1 }}>
                <View style={styles.nameRow}>
                  <Text style={styles.name} numberOfLines={1}>{item.display_name}</Text>
                  {item.role === "owner" && (
                    <Ionicons name="star" size={12} color={t.amber} />
                  )}
                </View>
                <Text style={styles.meta}>
                  {item.role === "member" ? "Joined" : item.role} {sgDate(item.joined_at)}
                </Text>
              </View>
              <Pill label={String(item.wibez_score)} tone={meterTone(item.wibez_score)} />
            </View>
          </FadeIn>
        )}
      />
    </Screen>
  );
}

const useStylesSheet = makeStyles((t) => ({
  row: {
    flexDirection: "row", alignItems: "center", gap: space.md,
    backgroundColor: t.surface, borderRadius: 20, padding: space.md,
  },
  nameRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  name: { ...type.bodyMed, color: t.text, flexShrink: 1 },
  meta: { ...type.micro, color: t.dim, marginTop: 2, textTransform: "capitalize" },
}));
