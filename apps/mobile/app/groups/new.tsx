import { useState } from "react";
import {
  Alert, ScrollView, Share, Text, TextInput, View,
} from "react-native";
import { router } from "expo-router";
import { notify } from "@/lib/dialog";
import { inviteLink } from "@/lib/invite-link";
import { api } from "@/lib/session";
import { Avatar, Button, Card, Screen } from "@/components/ui";
import { makeStyles, radius, space, type, useTheme } from "@/components/theme";

/**
 * Creating a group hands you the invite link immediately. The link is the whole
 * growth mechanic, so there is no separate "now share it" step to forget.
 */
export default function NewGroupScreen() {
  const { t } = useTheme();
  const styles = useStylesSheet();
  const [name, setName] = useState("");
  const [neighbourhood, setNeighbourhood] = useState("");
  const [busy, setBusy] = useState(false);

  async function create() {
    if (busy || name.trim().length === 0) return;
    setBusy(true);
    try {
      const group = await api.createGroup({
        name: name.trim(),
        neighbourhood: neighbourhood.trim() || undefined,
      });
      const url = inviteLink(group.invite.token);
      router.replace(`/groups/${group.id}`);
      await Share.share({ message: `Join ${group.name} on WIBEZ: ${url}` })
        .catch(() => undefined);
    } catch (e) {
      notify("Couldn't create the group", e instanceof Error ? e.message : "Try again");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.content}>
        {/* The avatar previews live, so the name choice feels like a decision
            rather than a form field. */}
        <View style={styles.preview}>
          <Avatar name={name.trim() || "New group"} size={76} />
        </View>

        <Text style={styles.heading}>Start a group</Text>
        <Text style={styles.sub}>Name it something your friends will spot in a list.</Text>

        <Card style={{ gap: space.lg, marginTop: space.xl }}>
          <View>
            <Text style={styles.label}>Group name</Text>
            <TextInput
              value={name} onChangeText={setName}
              placeholder="The Crew" placeholderTextColor={t.dim}
              style={styles.input} maxLength={100} autoFocus
            />
          </View>
          <View>
            <Text style={styles.label}>Neighbourhood</Text>
            <TextInput
              value={neighbourhood} onChangeText={setNeighbourhood}
              placeholder="Tampines" placeholderTextColor={t.dim}
              style={styles.input} maxLength={100}
            />
            <Text style={styles.hint}>Optional. Helps when we look for somewhere to book.</Text>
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

const useStylesSheet = makeStyles((t) => ({
  content: { padding: space.lg, paddingTop: space.xl },
  preview: { alignItems: "center", marginBottom: space.xl },
  heading: { ...type.display, color: t.text },
  sub: { ...type.small, color: t.muted, marginTop: 6, lineHeight: 20 },
  label: { ...type.micro, color: t.dim, marginBottom: 8, textTransform: "uppercase" },
  input: {
    backgroundColor: t.surfaceAlt, borderRadius: radius.md,
    paddingHorizontal: space.md, paddingVertical: 13,
    ...type.body, color: t.text,
  },
  hint: { ...type.micro, color: t.dim, marginTop: 7, letterSpacing: 0 },
}));
