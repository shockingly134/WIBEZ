import { useEffect, useState } from "react";
import {
  ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
} from "react-native";
import { router } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import { Ionicons } from "@expo/vector-icons";
import { api } from "@/lib/session";
import { relative, sgDate } from "@/lib/format";
import {
  Avatar, Button, Card, Empty, Pill, Screen, SectionLabel, Touchable,
} from "@/components/ui";
import { radius, space, t, type } from "@/components/theme";

type Results = Awaited<ReturnType<typeof api.search>>;

/**
 * Discover is two doors and a search box.
 *
 * One search across groups, people, plans and posts, because splitting them
 * would mean the app decides what kind of thing you meant before you have
 * finished typing.
 */
function Door({ icon, title, body, action, onPress, tone }: {
  icon: keyof typeof Ionicons.glyphMap;
  title: string; body: string; action: string; onPress: () => void;
  tone: readonly [string, string];
}) {
  return (
    <Card style={{ gap: space.md }}>
      <LinearGradient
        colors={[...tone]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
        style={styles.icon}
      >
        <Ionicons name={icon} size={22} color={t.onBrand} />
      </LinearGradient>
      <Text style={styles.title}>{title}</Text>
      <Text style={styles.body}>{body}</Text>
      <Button label={action} variant="secondary" onPress={onPress} />
    </Card>
  );
}

function Row({ children, onPress }: { children: React.ReactNode; onPress: () => void }) {
  return (
    <Touchable onPress={onPress}>
      <View style={styles.result}>{children}</View>
    </Touchable>
  );
}

export default function DiscoverScreen() {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Results | null>(null);
  const [busy, setBusy] = useState(false);

  /** Debounced, so typing does not fire a query per keystroke. */
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) { setResults(null); return; }
    setBusy(true);
    const timer = setTimeout(() => {
      api.search(q)
        .then(setResults)
        .catch(() => setResults(null))
        .finally(() => setBusy(false));
    }, 280);
    return () => { clearTimeout(timer); setBusy(false); };
  }, [query]);

  const empty = results
    && results.groups.length === 0 && results.people.length === 0
    && results.posts.length === 0 && results.requests.length === 0;

  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.hello}>Discover</Text>

        <View style={styles.searchBox}>
          <Ionicons name="search" size={17} color={t.dim} />
          <TextInput
            value={query} onChangeText={setQuery}
            placeholder="Groups, people, plans, posts"
            placeholderTextColor={t.dim}
            style={styles.searchInput} returnKeyType="search" autoCorrect={false}
          />
          {busy && <ActivityIndicator size="small" color={t.dim} />}
          {!busy && query.length > 0 && (
            <Pressable onPress={() => setQuery("")} hitSlop={8}>
              <Ionicons name="close-circle" size={17} color={t.dim} />
            </Pressable>
          )}
        </View>

        {results ? (
          empty ? (
            <View style={{ paddingVertical: space.xxl }}>
              <Empty
                emoji="🤷"
                title="Nothing matches"
                body={`Nothing called "${query.trim()}" in your groups, your plans, or the feed.`}
              />
            </View>
          ) : (
            <View style={{ gap: space.xl }}>
              {results.groups.length > 0 && (
                <View style={{ gap: space.sm }}>
                  <SectionLabel>Your groups</SectionLabel>
                  {results.groups.map((g) => (
                    <Row key={g.id} onPress={() => router.push(`/groups/${g.id}`)}>
                      <Avatar name={g.name} url={g.avatar_url} size={38} />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.resultTitle}>{g.name}</Text>
                        <Text style={styles.resultMeta}>
                          {g.member_count} members
                          {g.neighbourhood ? ` · ${g.neighbourhood}` : ""}
                        </Text>
                      </View>
                    </Row>
                  ))}
                </View>
              )}

              {results.requests.length > 0 && (
                <View style={{ gap: space.sm }}>
                  <SectionLabel>Plans</SectionLabel>
                  {results.requests.map((r) => (
                    <Row key={r.id} onPress={() => router.push(`/requests/${r.id}`)}>
                      <View style={styles.planIcon}>
                        <Ionicons name="sparkles" size={16} color={t.brand} />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.resultTitle} numberOfLines={1}>{r.title}</Text>
                        <Text style={styles.resultMeta}>{r.group_name}</Text>
                      </View>
                      <Pill label={r.status.replace(/_/g, " ")} />
                    </Row>
                  ))}
                </View>
              )}

              {results.people.length > 0 && (
                <View style={{ gap: space.sm }}>
                  <SectionLabel>People you know</SectionLabel>
                  {results.people.map((p) => (
                    <Row key={p.id} onPress={() => router.push(`/groups`)}>
                      <Avatar name={p.display_name} url={p.avatar_url} size={38} />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.resultTitle}>{p.display_name}</Text>
                      </View>
                      <Pill label={`Wibez ${p.wibez_score}`} />
                    </Row>
                  ))}
                </View>
              )}

              {results.posts.length > 0 && (
                <View style={{ gap: space.sm }}>
                  <SectionLabel>In the feed</SectionLabel>
                  {results.posts.map((p) => (
                    <Row key={p.id} onPress={() => router.push(`/feed/${p.id}`)}>
                      <View style={styles.planIcon}>
                        <Ionicons
                          name={p.kind === "open_event" ? "megaphone" : "images"}
                          size={16} color={t.blue}
                        />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.resultTitle} numberOfLines={1}>
                          {p.caption ?? p.activity_type ?? "Post"}
                        </Text>
                        <Text style={styles.resultMeta}>
                          {p.author_name}
                          {" · "}
                          {p.kind === "open_event" && p.event_at
                            ? sgDate(p.event_at)
                            : relative(p.created_at)}
                        </Text>
                      </View>
                    </Row>
                  ))}
                </View>
              )}
            </View>
          )
        ) : (
          <>
            <Door
              icon="link" tone={[t.brand, t.brandDeep]}
              title="Bring your own"
              body="Start a group and send the link. They don't need an account to see what they're joining, and nobody has to wait for anything."
              action="Create a group"
              onPress={() => router.push("/groups/new")}
            />
            <Door
              icon="megaphone" tone={["#4CC2FF", "#1E6FB8"]}
              title="Join something open"
              body="People post events anyone can come to. When one fills, it turns into a group with its own chat."
              action="See open events"
              onPress={() => router.push("/(tabs)/feed")}
            />

            <View style={{ gap: space.sm }}>
              <SectionLabel>Coming later</SectionLabel>
              <Card style={styles.locked}>
                <View style={styles.lockedHead}>
                  <View style={styles.lockIcon}>
                    <Ionicons name="lock-closed" size={15} color={t.dim} />
                  </View>
                  <Text style={styles.lockedTitle}>Get matched with new people</Text>
                </View>
                <Text style={styles.body}>
                  A short quiz, then we put you in a group of people you&apos;d probably get
                  on with. Not open yet — strangers meeting strangers needs verification,
                  reporting and blocking working properly first, and we&apos;d rather build
                  those than apologise later.
                </Text>
              </Card>
            </View>
          </>
        )}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.lg, gap: space.lg, paddingBottom: space.xxl },
  hello: { ...type.display, color: t.text },

  searchBox: {
    flexDirection: "row", alignItems: "center", gap: space.sm,
    backgroundColor: t.surfaceAlt, borderRadius: radius.md,
    paddingHorizontal: space.md, paddingVertical: 12,
  },
  searchInput: { flex: 1, ...type.body, color: t.text, padding: 0 },

  result: {
    flexDirection: "row", alignItems: "center", gap: space.md,
    backgroundColor: t.surface, borderRadius: radius.md, padding: space.md,
  },
  resultTitle: { ...type.bodyMed, color: t.text },
  resultMeta: { ...type.micro, color: t.dim, letterSpacing: 0, marginTop: 2 },
  planIcon: {
    width: 38, height: 38, borderRadius: 19, backgroundColor: t.surfaceAlt,
    alignItems: "center", justifyContent: "center",
  },

  icon: { width: 44, height: 44, borderRadius: radius.md,
          alignItems: "center", justifyContent: "center" },
  title: { ...type.heading, color: t.text },
  body: { ...type.small, color: t.muted, lineHeight: 20 },
  locked: { gap: space.md, opacity: 0.75 },
  lockedHead: { flexDirection: "row", alignItems: "center", gap: space.md },
  lockIcon: { width: 30, height: 30, borderRadius: 15, backgroundColor: t.surfaceAlt,
              alignItems: "center", justifyContent: "center" },
  lockedTitle: { ...type.bodyMed, color: t.muted, flex: 1 },
});
