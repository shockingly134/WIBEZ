import { useEffect, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { notify } from "@/lib/dialog";
import { router } from "expo-router";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { Avatar, Button, Card, Loading, Screen } from "@/components/ui";
import { makeStyles, radius, space, type, useTheme } from "@/components/theme";

/** The things a group actually uses to decide whether you'd get on. */
const INTERESTS = [
  "badminton", "bowling", "karaoke", "food", "bouldering", "futsal",
  "board games", "cycling", "kayaking", "films", "coffee", "hiking",
  "photography", "gaming", "music", "running",
];

const NEIGHBOURHOODS = [
  "Tampines", "Jurong East", "Bishan", "Serangoon", "Clementi", "Punggol",
  "Bedok", "Woodlands", "Queenstown", "Toa Payoh", "Ang Mo Kio", "Pasir Ris",
];

export default function EditProfileScreen() {
  const { t } = useTheme();
  const styles = useStylesSheet();
  const profile = useApi(() => api.myProfile());
  const [name, setName] = useState("");
  const [bio, setBio] = useState("");
  const [neighbourhood, setNeighbourhood] = useState<string | null>(null);
  const [interests, setInterests] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!profile.data) return;
    setName(profile.data.display_name);
    setBio(profile.data.bio ?? "");
    setNeighbourhood(profile.data.neighbourhood);
    setInterests(profile.data.interests ?? []);
  }, [profile.data]);

  if (profile.loading && !profile.data) return <Screen><Loading /></Screen>;

  const toggle = (i: string) =>
    setInterests((cur) =>
      cur.includes(i) ? cur.filter((x) => x !== i) : cur.length >= 8 ? cur : [...cur, i]);

  async function save() {
    if (name.trim().length === 0) return;
    setBusy(true);
    try {
      await api.updateProfile({
        display_name: name.trim(),
        bio: bio.trim() || null,
        neighbourhood,
        interests,
      });
      router.back();
    } catch (e) {
      notify("Couldn't save that", e instanceof Error ? e.message : "Try again");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        keyboardVerticalOffset={92}
      >
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          {/* The avatar previews live, so the name is a decision rather than a field. */}
          <View style={styles.preview}>
            <Avatar name={name.trim() || "You"} url={profile.data?.avatar_url} size={80} />
          </View>

          <Card style={{ gap: space.lg }}>
            <View>
              <Text style={styles.label}>Name</Text>
              <TextInput
                value={name} onChangeText={setName}
                placeholder="What your friends call you" placeholderTextColor={t.dim}
                style={styles.input} maxLength={60}
              />
            </View>

            <View>
              <Text style={styles.label}>About you</Text>
              <TextInput
                value={bio} onChangeText={setBio} multiline
                placeholder="Up for most things if the timing works."
                placeholderTextColor={t.dim}
                style={[styles.input, styles.multiline]} maxLength={500}
              />
              <Text style={styles.hint}>{bio.length}/500</Text>
            </View>
          </Card>

          <Card style={{ gap: space.md }}>
            <View>
              <Text style={styles.label}>Where you are</Text>
              <Text style={styles.hint}>Helps when we look for somewhere to book.</Text>
            </View>
            <View style={styles.chips}>
              {NEIGHBOURHOODS.map((n) => (
                <Pressable key={n} onPress={() => setNeighbourhood(neighbourhood === n ? null : n)}
                           style={[styles.chip, neighbourhood === n && styles.chipOn]}>
                  <Text style={[styles.chipText, neighbourhood === n && styles.chipTextOn]}>
                    {n}
                  </Text>
                </Pressable>
              ))}
            </View>
          </Card>

          <Card style={{ gap: space.md }}>
            <View>
              <Text style={styles.label}>What you&apos;re into</Text>
              <Text style={styles.hint}>
                Up to 8. This is what a group sees when deciding whether to invite you.
              </Text>
            </View>
            <View style={styles.chips}>
              {INTERESTS.map((i) => (
                <Pressable key={i} onPress={() => toggle(i)}
                           style={[styles.chip, interests.includes(i) && styles.chipOn]}>
                  <Text style={[styles.chipText, interests.includes(i) && styles.chipTextOn]}>
                    {i}
                  </Text>
                </Pressable>
              ))}
            </View>
          </Card>

          <View style={{ gap: space.sm }}>
            <Button
              label={busy ? "Saving…" : "Save"}
              onPress={save}
              disabled={busy || name.trim().length === 0}
            />
            <Button label="Cancel" variant="ghost" onPress={() => router.back()} />
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const useStylesSheet = makeStyles((t) => ({
  content: { padding: space.lg, gap: space.lg, paddingBottom: space.xxl },
  preview: { alignItems: "center" },
  label: { ...type.micro, color: t.dim, marginBottom: 8, textTransform: "uppercase" },
  hint: { ...type.micro, color: t.dim, letterSpacing: 0, marginTop: 6, lineHeight: 16 },
  input: {
    backgroundColor: t.surfaceAlt, borderRadius: radius.md,
    paddingHorizontal: space.md, paddingVertical: 13,
    ...type.body, color: t.text,
  },
  multiline: { minHeight: 84, textAlignVertical: "top" },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  chip: {
    paddingHorizontal: 13, paddingVertical: 8, borderRadius: radius.pill,
    backgroundColor: t.surfaceAlt,
  },
  chipOn: { backgroundColor: t.violet },
  chipText: { ...type.smallMed, color: t.muted },
  chipTextOn: { color: t.onViolet },
}));
