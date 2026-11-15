import { useEffect, useState } from "react";
import { ScrollView, Switch, Text, TextInput, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { confirmAction, notify } from "@/lib/dialog";
import { api } from "@/lib/session";
import { planningLimitsEnabled } from "@/lib/planning-limits";
import { useApi } from "@/lib/use-api";
import { Button, Card, ErrorNotice, Loading, Screen } from "@/components/ui";
import { makeStyles, space, type, useTheme } from "@/components/theme";

export default function GroupSettingsScreen() {
  const { t } = useTheme();
  const styles = useStylesSheet();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data, error, loading, reload } = useApi(
    () => api.getGroup(id!),
    [id],
  );
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const [area, setArea] = useState("");
  const [avatar, setAvatar] = useState("");
  const [saved, setSaved] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  useEffect(() => {
    if (data) {
      setName(data.name);
      setArea(data.neighbourhood ?? "");
      setAvatar(data.avatar_url ?? "");
    }
  }, [data]);

  if (loading && !data)
    return (
      <Screen>
        <Loading />
      </Screen>
    );
  if (error)
    return (
      <Screen>
        <ErrorNotice message={error} onRetry={reload} />
      </Screen>
    );

  const g = data!;
  const canAdmin = g.my_role === "owner" || g.my_role === "admin";

  async function save() {
    if (!name.trim()) {
      setFormError("Give your group a name.");
      return;
    }
    if (avatar.trim() && !/^https:\/\//i.test(avatar.trim())) {
      setFormError("Use an HTTPS image URL.");
      return;
    }
    setBusy(true);
    setFormError(null);
    setSaved(false);
    try {
      await api.updateGroup(id!, {
        name: name.trim(),
        neighbourhood: area.trim() || null,
        avatar_url: avatar.trim() || null,
      });
      await reload();
      setSaved(true);
    } catch (e) {
      setFormError(
        e instanceof Error ? e.message : "Could not save group details.",
      );
    } finally {
      setBusy(false);
    }
  }
  function confirmLeave() {
    confirmAction(
      "Leave this group?",
      "You will stop receiving group updates. Owners must transfer ownership first when other members remain.",
      async () => {
        try {
          await api.leaveGroup(id!);
          router.replace("/(tabs)/groups");
        } catch (e) {
          notify(
            "Could not leave",
            e instanceof Error ? e.message : "Try again",
          );
        }
      },
      "Leave",
    );
  }
  function confirmArchive() {
    confirmAction(
      "Archive this group?",
      "Chat and plans become read-only. History and existing debts remain available under Archived groups.",
      async () => {
        try {
          await api.archiveGroup(id!);
          await reload();
        } catch (e) {
          notify(
            "Could not archive",
            e instanceof Error ? e.message : "Try again",
          );
        }
      },
      "Archive",
    );
  }

  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.heading}>{g.name}</Text>

        <Card style={{ gap: space.md }}>
          <Text style={styles.label}>Group details</Text>
          {!canAdmin && (
            <Text style={styles.hint}>
              Only the owner and group admins can edit these details.
            </Text>
          )}
          <Text style={styles.hint}>Group name</Text>
          <TextInput
            accessibilityLabel="Group name"
            style={styles.input}
            value={name}
            onChangeText={(value) => {
              setName(value);
              setSaved(false);
            }}
            maxLength={100}
            editable={canAdmin && !g.archived_at && !busy}
          />
          <Text style={styles.hint}>Neighbourhood (optional)</Text>
          <TextInput
            accessibilityLabel="Group neighbourhood"
            style={styles.input}
            value={area}
            onChangeText={(value) => {
              setArea(value);
              setSaved(false);
            }}
            maxLength={100}
            editable={canAdmin && !g.archived_at && !busy}
          />
          <Text style={styles.hint}>Group photo URL (optional)</Text>
          <TextInput
            accessibilityLabel="Group photo HTTPS URL"
            style={styles.input}
            value={avatar}
            onChangeText={(value) => {
              setAvatar(value);
              setSaved(false);
            }}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            editable={canAdmin && !g.archived_at && !busy}
          />
          {formError && (
            <Text accessibilityRole="alert" style={{ color: t.red }}>
              {formError}
            </Text>
          )}
          {saved && (
            <Text accessibilityLiveRegion="polite" style={{ color: t.green }}>
              Group details saved.
            </Text>
          )}
          {canAdmin && !g.archived_at && (
            <Button
              label={busy ? "Saving…" : "Save group details"}
              disabled={busy}
              onPress={save}
            />
          )}
        </Card>
        <Card style={{ gap: space.md }}>
          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <Text style={styles.label}>The group host</Text>
              <Text style={styles.hint}>
                AI planning is not available in this build. When enabled in a
                future release, it will read recent relevant chat only when
                requested.
              </Text>
            </View>
            <Switch
              accessibilityLabel="AI host, unavailable in this build"
              value={g.host_enabled}
              disabled={true}
              trackColor={{ true: t.brand, false: t.surfaceAlt }}
              thumbColor={t.surface}
            />
          </View>
        </Card>

        <Card style={{ gap: space.md }}>
          <Text style={styles.label}>Notifications</Text>
          <View style={styles.row}>
            <Text style={[styles.hint, { flex: 1 }]}>Mute this group</Text>
            <Switch
              accessibilityLabel="Mute group notifications"
              value={g.notifications_muted}
              disabled={busy}
              onValueChange={async (value) => {
                setBusy(true);
                try {
                  await api.muteGroup(id!, value);
                  await reload();
                } catch (e) {
                  notify(
                    "Could not update notifications",
                    e instanceof Error ? e.message : "Try again",
                  );
                } finally {
                  setBusy(false);
                }
              }}
            />
          </View>
        </Card>
        <View style={{ gap: space.sm }}>
          <Button
            label="Members"
            variant="secondary"
            onPress={() => router.push(`/groups/${id}/members`)}
          />
          {planningLimitsEnabled() && (
            <Button
              label="My private limits"
              variant="secondary"
              onPress={() => router.push(`/groups/${id}/limits`)}
            />
          )}
          <Button label="Leave group" variant="danger" onPress={confirmLeave} />
          {g.my_role === "owner" && !g.archived_at && (
            <Button
              label="Archive group"
              variant="danger"
              onPress={confirmArchive}
            />
          )}
        </View>
      </ScrollView>
    </Screen>
  );
}

const useStylesSheet = makeStyles((t) => ({
  content: { padding: space.lg, gap: space.lg },
  input: {
    ...type.body,
    color: t.text,
    minHeight: 50,
    backgroundColor: t.surfaceAlt,
    borderRadius: 14,
    padding: 14,
  },
  heading: { ...type.display, color: t.text },
  row: { flexDirection: "row", alignItems: "flex-start", gap: space.md },
  label: { ...type.bodyMed, color: t.text },
  hint: { ...type.small, color: t.muted, marginTop: 5, lineHeight: 19 },
}));
