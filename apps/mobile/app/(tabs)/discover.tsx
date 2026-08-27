import { ScrollView, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import { Ionicons } from "@expo/vector-icons";
import { Button, Card, Screen, SectionLabel, Touchable } from "@/components/ui";
import { radius, space, t, type } from "@/components/theme";

/**
 * Two doors — PRODUCT §3.
 *
 * Only one of them is open. Matchmaking is v0.2 and sits behind the full safety
 * layer; saying so plainly beats a button that does nothing.
 */
function Door({
  icon, title, body, action, onPress, tone,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  title: string; body: string; action?: string; onPress?: () => void;
  tone: readonly [string, string];
}) {
  const card = (
    <Card style={{ gap: space.md, padding: space.lg }}>
      <LinearGradient
        colors={[...tone]}
        start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
        style={styles.icon}
      >
        <Ionicons name={icon} size={22} color={t.onBrand} />
      </LinearGradient>
      <Text style={styles.title}>{title}</Text>
      <Text style={styles.body}>{body}</Text>
      {action && onPress ? (
        <View style={{ marginTop: space.xs }}>
          <Button label={action} variant="secondary" onPress={onPress} />
        </View>
      ) : null}
    </Card>
  );

  return onPress && !action
    ? <Touchable onPress={onPress}>{card}</Touchable>
    : card;
}

export default function DiscoverScreen() {
  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.hello}>Find your people</Text>

        <Door
          icon="link"
          tone={[t.brand, t.brandDeep]}
          title="Bring your own"
          body="Start a group and send the link. They don't need an account to see what they're joining, and nobody has to wait for anything."
          action="Create a group"
          onPress={() => router.push("/groups/new")}
        />

        <Door
          icon="megaphone"
          tone={["#4CC2FF", "#1E6FB8"]}
          title="Join something open"
          body="People post events anyone can come to. When one fills, it turns into a group with its own chat."
          action="See open events"
          onPress={() => router.push("/(tabs)/feed")}
        />

        <View style={{ gap: space.sm, marginTop: space.sm }}>
          <SectionLabel>Coming later</SectionLabel>
          <Card style={styles.locked}>
            <View style={styles.lockedHead}>
              <View style={styles.lockIcon}>
                <Ionicons name="lock-closed" size={16} color={t.dim} />
              </View>
              <Text style={styles.lockedTitle}>Get matched with new people</Text>
            </View>
            <Text style={styles.body}>
              A short quiz, then we put you in a group of people you&apos;d probably get on
              with. Not open yet — strangers meeting strangers needs verification, reporting
              and blocking working properly first, and we&apos;d rather build those than
              apologise later.
            </Text>
          </Card>
        </View>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.lg, gap: space.lg },
  hello: { ...type.display, color: t.text },
  icon: { width: 44, height: 44, borderRadius: radius.md,
          alignItems: "center", justifyContent: "center" },
  title: { ...type.heading, color: t.text },
  body: { ...type.small, color: t.muted, lineHeight: 20 },
  locked: { gap: space.md, backgroundColor: t.surface, opacity: 0.75 },
  lockedHead: { flexDirection: "row", alignItems: "center", gap: space.md },
  lockIcon: { width: 30, height: 30, borderRadius: 15, backgroundColor: t.surfaceAlt,
              alignItems: "center", justifyContent: "center" },
  lockedTitle: { ...type.bodyMed, color: t.muted, flex: 1 },
});
