import { ScrollView, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { Button, Card, Screen } from "@/components/ui";
import { space, t } from "@/components/theme";

/**
 * Two doors — PRODUCT §3.
 *
 * Only one of them is open. Matchmaking is v0.2 and sits behind the full safety
 * layer; saying so plainly beats a button that does nothing.
 */
export default function DiscoverScreen() {
  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.heading}>Find your people</Text>

        <Card style={{ gap: space.md }}>
          <Text style={styles.cardTitle}>Bring your own</Text>
          <Text style={styles.body}>
            Start a group and send the link. They do not need an account to see what they
            are joining, and nobody has to wait for anything.
          </Text>
          <Button label="Create a group" onPress={() => router.push("/groups/new")} />
        </Card>

        <Card style={{ gap: space.md }}>
          <Text style={styles.cardTitle}>Join something open</Text>
          <Text style={styles.body}>
            People post events anyone can come to. When one fills, it turns into a group
            with its own chat.
          </Text>
          <Button label="See open events" variant="secondary"
                  onPress={() => router.push("/(tabs)/feed")} />
        </Card>

        <Card style={{ gap: space.sm, opacity: 0.6 }}>
          <Text style={styles.cardTitle}>Get matched with new people</Text>
          <Text style={styles.body}>
            A short quiz, then we put you in a group of people you would probably get on
            with. Not open yet — strangers meeting strangers needs verification, reporting
            and blocking working properly first, and we would rather build those than
            apologise later.
          </Text>
        </Card>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.lg, gap: space.lg },
  heading: { color: t.text, fontSize: 24, fontWeight: "700" },
  cardTitle: { color: t.text, fontSize: 16, fontWeight: "600" },
  body: { color: t.muted, fontSize: 14, lineHeight: 20 },
});
