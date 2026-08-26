import { useState } from "react";
import {
  Alert, ScrollView, Share, StyleSheet, Text, TextInput, View,
} from "react-native";
import { router } from "expo-router";
import { api } from "@/lib/session";
import { Button, Card, Screen } from "@/components/ui";
import { radius, space, t } from "@/components/theme";

/**
 * Creating a group hands you the invite link immediately. The link is the whole
 * growth mechanic, so there is no separate "now share it" step to forget.
 */
export default function NewGroupScreen() {
  const [name, setName] = useState("");
  const [neighbourhood, setNeighbourhood] = useState("");
  const [busy, setBusy] = useState(false);

  async function create() {
    if (name.trim().length === 0) return;
    setBusy(true);
    try {
      const group = await api.createGroup({
        name: name.trim(),
        neighbourhood: neighbourhood.trim() || undefined,
      });
      const url = `https://wibez.app/join/${group.invite.token}`;
      router.replace(`/groups/${group.id}`);
      await Share.share({
        message: `Join ${group.name} on WIBEZ: ${url}`,
      }).catch(() => undefined);
    } catch (e) {
      Alert.alert("Could not create the group", e instanceof Error ? e.message : "Try again");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.heading}>Start a group</Text>
        <Text style={styles.sub}>
          Name it something your friends will recognise in a list.
        </Text>

        <Card style={{ gap: space.md, marginTop: space.xl }}>
          <View>
            <Text style={styles.label}>Group name</Text>
            <TextInput
              value={name}
              onChangeText={setName}
              placeholder="The Crew"
              placeholderTextColor={t.dim}
              style={styles.input}
              maxLength={100}
              autoFocus
            />
          </View>
          <View>
            <Text style={styles.label}>Neighbourhood (optional)</Text>
            <TextInput
              value={neighbourhood}
              onChangeText={setNeighbourhood}
              placeholder="Tampines"
              placeholderTextColor={t.dim}
              style={styles.input}
              maxLength={100}
            />
            <Text style={styles.hint}>
              Helps when we look for somewhere to book.
            </Text>
          </View>
        </Card>

        <View style={{ marginTop: space.xl, gap: space.sm }}>
          <Button
            label={busy ? "Creating…" : "Create and share the link"}
            onPress={create}
            disabled={busy || name.trim().length === 0}
          />
          <Button label="Cancel" variant="ghost" onPress={() => router.back()} />
        </View>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.lg },
  heading: { color: t.text, fontSize: 24, fontWeight: "700", marginTop: space.md },
  sub: { color: t.muted, fontSize: 14, marginTop: 6, lineHeight: 20 },
  label: { color: t.muted, fontSize: 13, marginBottom: 6 },
  input: {
    backgroundColor: "#0B0B0D", borderWidth: 1, borderColor: t.border,
    borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: 12,
    color: t.text, fontSize: 15,
  },
  hint: { color: t.dim, fontSize: 12, marginTop: 6 },
});
