import { useState } from "react";
import { Modal, ScrollView, Text, View, useWindowDimensions } from "react-native";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import type { SocialPerson, Story } from "@wibez/core";
import { Avatar, Button, Touchable } from "./ui";
import { makeStyles, radius, type, useTheme } from "./theme";
import { api } from "@/lib/session";

export function CreateMenu() {
  const [open, setOpen] = useState(false);
  const { t } = useTheme();
  const s = styles();
  return (
    <>
      <Touchable
        accessibilityLabel="Create an event"
        onPress={() => setOpen(true)}
        style={s.add}
      >
        <Ionicons name="add" size={26} color={t.onBrand} />
      </Touchable>
      <Modal
        visible={open}
        transparent
        animationType="slide"
        onRequestClose={() => setOpen(false)}
      >
        <View style={s.backdrop}>
          <View style={s.sheet}>
            <View style={s.row}>
              <Text style={s.title}>Make a little memory.</Text>
              <Touchable
                accessibilityLabel="Close add menu"
                onPress={() => setOpen(false)}
                style={s.icon}
              >
                <Ionicons name="close" size={24} color={t.text} />
              </Touchable>
            </View>
            {(
              [
                [
                  "calendar-outline",
                  "Open event",
                  "Get people together",
                  "/feed/new?kind=open_event",
                ],
              ] as const
            ).map(([icon, title, body, path]) => (
              <Touchable
                key={title}
                onPress={() => {
                  setOpen(false);
                  router.push(path);
                }}
                style={s.menuItem}
              >
                <Ionicons name={icon} size={25} color={t.violet} />
                <View style={{ flex: 1, gap: 4 }}>
                  <Text style={s.name}>{title}</Text>
                  <Text style={s.meta}>{body}</Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={t.muted} />
              </Touchable>
            ))}
          </View>
        </View>
      </Modal>
    </>
  );
}
export function StoryRail({ stories }: { stories: Story[] }) {
  const { t } = useTheme();
  const s = styles();
  const people = stories.filter(
    (story, index, list) =>
      list.findIndex((v) => v.author_id === story.author_id) === index,
  );
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ gap: 16, paddingVertical: 8 }}
    >
      <Touchable
        accessibilityLabel="Add your story"
        onPress={() => router.push("/stories/new")}
        style={s.storyItem}
      >
        <View style={[s.storyRing, { borderStyle: "dashed" }]}>
          <Ionicons name="add" size={28} color={t.violet} />
        </View>
        <Text style={s.meta}>Your story</Text>
      </Touchable>
      {people.map((story) => (
        <Touchable
          key={story.id}
          accessibilityLabel={`View ${story.display_name}'s stories`}
          onPress={() => router.push(`/stories/${story.id}`)}
          style={s.storyItem}
        >
          <View style={s.storyRing}>
            <Avatar
              name={story.display_name}
              url={story.avatar_url ?? story.image_url}
              size={58}
            />
          </View>
          <Text numberOfLines={1} style={s.meta}>
            {story.display_name.split(" ")[0]}
          </Text>
        </Touchable>
      ))}
    </ScrollView>
  );
}
export function PersonCard({
  person,
  onChange,
  layout = "card",
}: {
  person: SocialPerson;
  onChange: () => void;
  layout?: "card" | "row";
}) {
  const s = styles();
  const { t } = useTheme();
  const { fontScale } = useWindowDimensions();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function follow() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (person.following) await api.unfollow(person.id);
      else await api.follow(person.id);
      onChange();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update follow");
    } finally {
      setBusy(false);
    }
  }
  if (layout === "row") return (
    <View style={s.personListItem}>
      <View style={[s.personRow, fontScale >= 1.4 && { flexDirection: "column", alignItems: "stretch" }]}>
        <View style={{ flex: fontScale >= 1.4 ? undefined : 1, minWidth: 0 }}>
          <Touchable surfaceFeedback accessibilityLabel={`View ${person.display_name}'s profile`} onPress={() => router.push(`/users/${person.id}`)} style={s.personIdentity}>
            <Avatar name={person.display_name} url={person.avatar_url} size={48} />
            <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
              <Text numberOfLines={2} style={s.personName}>{person.display_name}</Text>
              <Text numberOfLines={2} style={s.meta}>{person.shared_groups ? `${person.shared_groups} shared group${person.shared_groups === 1 ? "" : "s"}` : (person.neighbourhood ?? "Wibez community")}</Text>
            </View>
          </Touchable>
        </View>
        <View style={{ minWidth: 104, maxWidth: fontScale >= 1.4 ? undefined : 150, alignSelf: fontScale >= 1.4 ? "flex-start" : "center" }}>
          <Button full={false} label={busy ? "Updating…" : person.following ? "Following" : person.follows_you ? "Follow back" : "Follow"} variant={person.following ? "secondary" : "primary"} disabled={busy} onPress={() => void follow()} />
        </View>
      </View>
      {!!error && <Text accessibilityRole="alert" style={{ color: t.red, fontSize: 13, lineHeight: 20 }}>{error}</Text>}
    </View>
  );
  return (
    <View style={s.person}>
      <Touchable
        accessibilityLabel={`View ${person.display_name}'s profile`}
        onPress={() => router.push(`/users/${person.id}`)}
        style={{ alignItems: "center", gap: 9 }}
      >
        <Avatar name={person.display_name} url={person.avatar_url} size={66} />
        <Text numberOfLines={1} style={s.name}>
          {person.display_name}
        </Text>
        <Text numberOfLines={1} style={s.meta}>
          {person.shared_groups
            ? `${person.shared_groups} shared groups`
            : (person.neighbourhood ?? "Wibez community")}
        </Text>
      </Touchable>
      <Button
        full
        label={
          busy
            ? "Updating…"
            : person.following
              ? "Following"
              : person.follows_you
                ? "Follow back"
                : "Follow"
        }
        variant={person.following ? "secondary" : "primary"}
        disabled={busy}
        onPress={() => void follow()}
      />
      {!!error && (
        <Text accessibilityRole="alert" style={{ ...type.micro, color: t.red }}>
          {error}
        </Text>
      )}
    </View>
  );
}
const styles = makeStyles((t) => ({
  add: {
    width: 48,
    height: 48,
    borderRadius: 12,
    backgroundColor: t.brand,
    alignItems: "center",
    justifyContent: "center",
  },
  icon: {
    height: 44,
    width: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  title: { ...type.title, color: t.text },
  name: { ...type.bodyMed, color: t.text },
  meta: { ...type.small, color: t.muted },
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.5)",
    justifyContent: "flex-end",
  },
  sheet: {
    borderTopLeftRadius: 32,
    borderTopRightRadius: 32,
    backgroundColor: t.surface,
    padding: 24,
    paddingBottom: 40,
    gap: 20,
  },
  menuItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    minHeight: 72,
  },
  storyItem: { width: 76, alignItems: "center", gap: 8 },
  storyRing: {
    width: 70,
    height: 70,
    borderRadius: 35,
    borderWidth: 2,
    borderColor: t.violet,
    alignItems: "center",
    justifyContent: "center",
  },
  person: {
    width: 160,
    padding: 16,
    borderRadius: 26,
    backgroundColor: t.surface,
    gap: 14,
  },
  personListItem: { paddingVertical: 16, gap: 8, borderBottomWidth: 1, borderColor: t.border },
  personRow: { flexDirection: "row", alignItems: "center", gap: 16 },
  personIdentity: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56 },
  personName: { ...type.bodyMed, color: t.text, lineHeight: 23 },
}));

/** `card` sits it inside a page among other cards; without it, it is a full-width strip. */
export function WibezMeter({ score, band, card = false }: { score: number; band: string; card?: boolean }) {
  const s = styles();
  const { t } = useTheme();
  return (
    <View
      accessibilityLabel={`Wibez meter ${score} out of 100, ${band}`}
      style={{
        paddingHorizontal: 20,
        paddingVertical: 12,
        backgroundColor: t.surface,
        borderColor: t.border,
        gap: 7,
        ...(card ? { borderWidth: 1, borderRadius: radius.md } : { borderBottomWidth: 1 }),
      }}
    >
      <View style={[s.row, { flexWrap: "wrap" }]}>
        <Text style={{ ...type.smallMed, color: t.text, flexShrink: 1 }}>
          Wibez meter <Text style={{ color: t.muted }}>· {band}</Text>
        </Text>
        <Text style={{ ...type.heading, color: t.violet, fontVariant: ["tabular-nums"] }}>
          {score}
          <Text style={{ ...type.micro, color: t.muted }}> / 100</Text>
        </Text>
      </View>
      <View
        style={{
          height: 5,
          backgroundColor: t.surfaceAlt,
          borderRadius: 3,
          overflow: "hidden",
        }}
      >
        <View
          style={{
            height: 5,
            width: `${Math.max(0, Math.min(100, score))}%`,
            backgroundColor: t.violet,
            borderRadius: 3,
          }}
        />
      </View>
    </View>
  );
}
