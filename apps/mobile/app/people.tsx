import { useEffect, useRef, useState } from "react";
import { ScrollView, Text, TextInput, View, useWindowDimensions } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams } from "expo-router";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import {
  Avatar,
  Button,
  ErrorNotice,
  Loading,
  Screen,
  Touchable,
} from "@/components/ui";
import { PersonCard } from "@/components/social";
import { makeStyles, type, useTheme } from "@/components/theme";
export default function PeopleScreen() {
  const { t } = useTheme();
  const s = styles();
  const { width, fontScale } = useWindowDimensions();
  const tabs = useRef<ScrollView>(null);
  const tabOffsets = useRef<Record<string, number>>({});
  const params = useLocalSearchParams<{ mode?: string }>();
  const [mode, setMode] = useState<
      "suggested" | "followers" | "following" | "requests"
    >(
      params.mode === "followers" ||
        params.mode === "following" ||
        params.mode === "requests"
        ? params.mode
        : "suggested",
    ),
    [query, setQuery] = useState(""),
    [search, setSearch] = useState(""),
    [busy, setBusy] = useState<string | null>(null),
    [error, setError] = useState("");
  useEffect(() => {
    tabs.current?.scrollTo({ x: Math.max(0, (tabOffsets.current[mode] ?? 0) - 8), animated: false });
  }, [mode, width]);
  useEffect(() => {
    const timer = setTimeout(() => setSearch(query.trim()), 250);
    return () => clearTimeout(timer);
  }, [query]);
  const people = useApi(
      () => api.people(mode === "requests" ? "suggested" : mode, search),
      [mode, search],
    ),
    connections = useApi(() => api.connections());
  const reload = () => {
    void people.reload();
    void connections.reload();
  };
  async function act(id: string, accept: boolean) {
    if (busy) return;
    setBusy(id);
    setError("");
    try {
      if (accept) await api.acceptConnection(id);
      else await api.removeConnection(id);
      reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update request");
    } finally {
      setBusy(null);
    }
  }
  const visibleConnections = (connections.data ?? []).filter(p => p.display_name.toLowerCase().includes(query.trim().toLowerCase()));
  const visiblePeople = (people.data ?? []).filter(p => p.display_name.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <Screen>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[s.content, { paddingHorizontal: width < 600 ? 20 : 32 }]}>
        <View style={s.intro}>
        <Text accessibilityRole="header" style={s.title}>Find your people.</Text>
        <Text style={s.body}>
          Follow their moments. Send a connection request to become friends.
        </Text>
        </View>
        <View style={s.controls}>
        <View style={s.search}>
        <Ionicons name="search-outline" size={20} color={t.muted} />
        <TextInput
          accessibilityLabel="Search people by name"
          value={query}
          onChangeText={setQuery}
          placeholder="Search people by name"
          placeholderTextColor={t.muted}
          style={s.input}
        />
        </View>
        <ScrollView ref={tabs} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.tabs}>
          {(["suggested", "followers", "following", "requests"] as const).map(
            (value) => (
              <View key={value} onLayout={event => {
                tabOffsets.current[value] = event.nativeEvent.layout.x;
                if (mode === value) tabs.current?.scrollTo({ x: Math.max(0, event.nativeEvent.layout.x - 8), animated: false });
              }}>
              <Touchable
                accessibilityRole="tab"
                selected={mode === value}
                onPress={() => setMode(value)}
                style={[
                  s.chip,
                  mode === value && { backgroundColor: t.violetSoft },
                ]}
              >
                <Text
                  style={[s.chipText, mode === value && { color: t.violet }]}
                >
                  {value === "requests"
                    ? "Requests & friends"
                    : value[0].toUpperCase() + value.slice(1)}
                </Text>
              </Touchable>
              </View>
            ),
          )}
        </ScrollView>
        </View>
        {!!error && (
          <Text accessibilityRole="alert" style={{ color: t.red }}>
            {error}
          </Text>
        )}
        {mode === "requests" ? (
          <>
            {connections.error && (
              <ErrorNotice
                message={connections.error}
                onRetry={connections.reload}
              />
            )}
            {connections.loading && !connections.data && <Loading />}
            {visibleConnections
              .map((person) => (
                <View key={person.id} style={s.request}>
                  <View style={s.row}>
                    <Avatar
                      name={person.display_name}
                      url={person.avatar_url}
                      size={44}
                    />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={s.name}>{person.display_name}</Text>
                      <Text style={s.body}>
                        {person.status === "accepted"
                          ? "Connected"
                          : person.incoming
                            ? "Wants to connect"
                            : "Request sent"}
                      </Text>
                    </View>
                  </View>
                  <View style={[s.row, fontScale >= 1.4 && { flexDirection: "column", alignItems: "stretch" }]}>
                    {person.status === "pending" && person.incoming && (
                      <Button
                        full={false}
                        label={busy === person.id ? "Updating…" : "Accept"}
                        disabled={busy !== null}
                        onPress={() => void act(person.id, true)}
                      />
                    )}
                    <Button
                      full={false}
                      label={
                        person.status === "accepted"
                          ? "Remove connection"
                          : person.incoming
                            ? "Decline"
                            : "Cancel request"
                      }
                      variant="secondary"
                      disabled={busy !== null}
                      onPress={() => void act(person.id, false)}
                    />
                  </View>
                </View>
              ))}
            {!connections.loading && !connections.error && !visibleConnections.length && (
              <Text style={s.body}>
                {query.trim() ? "No connections match your search." : "No connection requests yet. Find someone in Suggested to get started."}
              </Text>
            )}
          </>
        ) : (
          <>
            {people.error && (
              <ErrorNotice message={people.error} onRetry={people.reload} />
            )}
            {people.loading && !people.data && <Loading />}
            <View style={s.peopleList}>
              {visiblePeople
                .map((person) => (
                  <PersonCard
                    key={person.id}
                    person={person}
                    onChange={reload}
                    layout="row"
                  />
                ))}
            </View>
            {!people.loading && !people.error && !visiblePeople.length && (
              <Text style={s.body}>{query.trim() ? "No people match your search." : "No people here yet."}</Text>
            )}
          </>
        )}
      </ScrollView>
    </Screen>
  );
}
const styles = makeStyles((t) => ({
  content: {
    padding: 20,
    gap: 28,
    paddingBottom: 40,
    maxWidth: 880,
    width: "100%",
    alignSelf: "center",
  },
  intro: { gap: 8, maxWidth: 620 },
  controls: { gap: 16 },
  title: { ...type.display, fontSize: 32, lineHeight: 40, color: t.text },
  body: { ...type.small, color: t.muted, lineHeight: 21 },
  search: {
    flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16,
    borderRadius: 20,
    backgroundColor: t.surface,
    minHeight: 56,
  },
  input: {
    flex: 1, minWidth: 0, paddingVertical: 16,
    color: t.text,
    ...type.body,
  },
  tabs: { flexDirection: "row", gap: 8, padding: 8 },
  peopleList: { gap: 0 },
  chip: {
    paddingHorizontal: 16,
    minHeight: 44,
    borderRadius: 22,
    backgroundColor: t.surface,
    justifyContent: "center",
  },
  chipText: { ...type.smallMed, color: t.muted },
  row: {
    flexDirection: "row",
    gap: 12,
    alignItems: "center",
    flexWrap: "wrap",
  },
  name: { ...type.bodyMed, color: t.text },
  request: {
    padding: 18,
    borderRadius: 24,
    gap: 16,
    backgroundColor: t.surface,
  },
}));
